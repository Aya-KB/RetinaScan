"""Conversations du patient avec l'assistant. Le serveur comprend la demande et choisit QUOI montrer (examen, comparaison, résumé, fiche sourcée) ;
l'interface dessine la réponse à partir du dossier. Les messages gardent seulement les numéros d'examen : un résultat corrigé ou archivé
reste donc à jour dans les anciennes conversations, et rien n'est montré avant la validation du médecin."""
import json
import re
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from api.clinic import FILES, db, now, schema
from api.portal import ready_patient
from api.smart import URGENT, fold, sources_for

router = APIRouter(prefix="/api/portal")

schema("""
    CREATE TABLE IF NOT EXISTS chats(id INTEGER PRIMARY KEY, patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
      title TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS chat_messages(id INTEGER PRIMARY KEY, chat_id INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
      me INTEGER NOT NULL, text TEXT NOT NULL DEFAULT '', kind TEXT, data TEXT, created_at TEXT NOT NULL);
    """)

# Demandes reconnues, dans l'ordre. Français, anglais, arabe et darija (écrite en arabe ou en lettres latines).
MY = r"\b(mon|ma|mes|my|me|moi|dyali|dyal[iy])\b|\b(m'|j')|ي\b|ديالي|عندي"
INTENTS = [(kind, re.compile(fold(rx)), mine) for kind, rx, mine in [
    ("compare", r"compar|difference entre|precedent|previous|قارن|مقارنة|السابق|اللي قبل|قارني", True),
    ("compare", r"aggrav|empir|amelior|s'est degrad|worse|better|wors|improv|تفاقم|ساءت|تدهور|تحسن|تزاد|كفس|tzad|kfes", True),
    ("evolution", r"evolution|evolu|graphi|courbe|over time|progress|chart|تطور|منحنى", True),
    ("summary", r"resum|synthese|dossier|summar|record|\bfile\b|ملخص|لخص|ملف|دوسي", True),
    ("next", r"quels? examens?.*(dois|faire|effectuer|passer)|prochain|rendez-vous|rappel|next (exam|check|visit|appointment)|which (exam|test)|what (exam|test)|appointment|reminder"
             r"|موعد|الفحوص.*(يجب|علي)|تذكير|رونديفو|شنو.*(فحوصات|تحاليل)", False),
    ("report", r"rapport|compte rendu|compte-rendu|\bpdf\b|report|imprim|telecharg|download|print|تقرير|تحميل|طباعة", False),
    ("send", r"(analys|examin|envo|import|regard|verifi|check|send|upload|look at)\w*.*(image|photo|retin|oeil|yeux|fond|eye|picture|scan)|حلل|تحليل صورة|صيفط|شوف.*(تصويرة|صورة)|ارسل.*صورة", False),
    ("result", r"resultat|degre|dernier examen|grad-?cam|\bresult|\bgrade\b|last exam|نتيج|نتائج|درجت|فحصي|natija", True),
]]
HELLO = re.compile(fold(r"^(bonjour|salut|bonsoir|hello|hi|hey|salam|slm|merci|thanks|thank you|السلام|سلام|مرحبا|شكرا)\b"))


def intent(q):
    t = fold(q)
    if URGENT.search(t) or URGENT.search(q):
        return "urgent"
    mine = bool(re.search(fold(MY), t))
    for kind, rx, need in INTENTS:
        if rx.search(t) and (mine or not need):
            return kind
    return "hello" if len(t.split()) <= 4 and HELLO.search(t) else "answer"


def _validated(c, pid):
    return [dict(r) for r in c.execute("SELECT id, eye, final_grade FROM live_exams WHERE patient_id = ? AND status != 'pending' ORDER BY exam_date DESC, id DESC", (pid,))]


def reply(c, pid, q, lang):
    """Type de réponse et numéros utiles à l'interface. Aucun diagnostic n'est calculé ici."""
    kind = intent(q)
    if kind in ("result", "report"):
        done = _validated(c, pid)
        return ("result", dict(exam=done[0]["id"])) if done else ("noresult", {})
    if kind == "compare":
        pairs, done = [], _validated(c, pid)
        for eye in dict.fromkeys(e["eye"] for e in done):      # jamais un œil avec l'autre
            same = [e["id"] for e in done if e["eye"] == eye][:2]
            if len(same) == 2:
                pairs.append([same[1], same[0]])
        return ("compare", dict(pairs=pairs)) if pairs else ("nocompare", dict(n=len(done)))
    if kind == "evolution":
        return ("evolution", {}) if _validated(c, pid) else ("noresult", {})
    if kind == "next":
        parts, _ = sources_for("patient", "fréquence contrôle dépistage", lang, only="screening")
        return "next", dict(parts=parts)
    if kind in ("summary", "send", "hello"):
        return kind, {}
    parts, text = sources_for("patient", q, lang, only="urgent" if kind == "urgent" else None)
    return (kind, dict(parts=parts, text=text)) if parts else ("unknown", {})


def _chat(c, cid, pid):
    r = c.execute("SELECT id, title, created_at, updated_at FROM chats WHERE id = ? AND patient_id = ?", (cid, pid)).fetchone()
    if r is None:
        raise HTTPException(404, "Conversation introuvable.")
    return dict(r)


def _message(r):
    return dict(id=r["id"], me=bool(r["me"]), text=r["text"], kind=r["kind"], data=json.loads(r["data"]) if r["data"] else {}, created_at=r["created_at"])


@router.get("/chats")
def list_chats(a=Depends(ready_patient)):
    with db() as c:
        return [dict(r) for r in c.execute("SELECT id, title, created_at, updated_at FROM chats WHERE patient_id = ? ORDER BY updated_at DESC, id DESC", (a["patient_id"],))]


@router.get("/chats/{cid}")
def read_chat(cid: int, a=Depends(ready_patient)):
    with db() as c:
        chat = _chat(c, cid, a["patient_id"])
        return dict(chat, messages=[_message(r) for r in c.execute("SELECT * FROM chat_messages WHERE chat_id = ? ORDER BY id", (cid,))])


class TitleIn(BaseModel):
    title: str = Field(min_length=1, max_length=80)


@router.patch("/chats/{cid}")
def rename_chat(cid: int, body: TitleIn, a=Depends(ready_patient)):
    title = " ".join(body.title.split())
    if not title:
        raise HTTPException(422, "Indiquez un nom.")
    with db() as c:
        _chat(c, cid, a["patient_id"])
        c.execute("UPDATE chats SET title = ? WHERE id = ?", (title, cid))
        return _chat(c, cid, a["patient_id"])


@router.delete("/chats/{cid}")
def delete_chat(cid: int, a=Depends(ready_patient)):
    """Efface la conversation seulement : les examens et le dossier ne changent pas."""
    with db() as c:
        _chat(c, cid, a["patient_id"])
        c.execute("DELETE FROM chats WHERE id = ?", (cid,))
    return dict(ok=True)


class MessageIn(BaseModel):
    chat: Optional[int] = None                       # absent : nouvelle conversation
    text: str = Field(default="", max_length=500)
    exam: Optional[int] = None                       # image que le patient vient d'envoyer
    lang: Literal["fr", "en", "ar", "ma"] = "fr"


@router.post("/chats")
def send(body: MessageIn, a=Depends(ready_patient)):
    pid, text = a["patient_id"], " ".join(body.text.split())
    if len(text) < 2 and body.exam is None:
        raise HTTPException(422, "Écrivez une question.")
    with db() as c:
        if body.chat is not None:
            _chat(c, body.chat, pid)
        if body.exam is not None and not c.execute("SELECT 1 FROM live_exams WHERE id = ? AND patient_id = ?", (body.exam, pid)).fetchone():
            raise HTTPException(404, "Examen introuvable.")
        kind, data = ("sent", dict(exam=body.exam)) if body.exam is not None else (None, None)
    if kind is None:                                 # hors transaction d'écriture : un modèle local peut prendre du temps
        with db() as c:
            kind, data = reply(c, pid, text, body.lang)
    with db() as c:
        cid = body.chat
        if cid is None:
            cid = c.execute("INSERT INTO chats(patient_id, title, created_at, updated_at) VALUES (?,?,?,?)", (pid, text[:60], now(), now())).lastrowid
        else:
            _chat(c, cid, pid)
            c.execute("UPDATE chats SET updated_at = ? WHERE id = ?", (now(), cid))
        put = "INSERT INTO chat_messages(chat_id, me, text, kind, data, created_at) VALUES (?,?,?,?,?,?)"
        ids = [c.execute(put, (cid, 1, text, "image" if body.exam else None, json.dumps(dict(exam=body.exam)) if body.exam else None, now())).lastrowid,
               c.execute(put, (cid, 0, "", kind, json.dumps(data, ensure_ascii=False), now())).lastrowid]
        return dict(chat=_chat(c, cid, pid), messages=[_message(c.execute("SELECT * FROM chat_messages WHERE id = ?", (i,)).fetchone()) for i in ids])


@router.get("/exams/{eid}/gradcam")
def gradcam(eid: int, a=Depends(ready_patient)):
    """Zones qui ont influencé le modèle, seulement après l'avis du médecin."""
    with db() as c:
        ok = c.execute("SELECT 1 FROM live_exams WHERE id = ? AND patient_id = ? AND status != 'pending'", (eid, a["patient_id"])).fetchone()
    found = list((FILES / str(eid)).glob("gradcam.*")) if ok else []
    if not found:
        raise HTTPException(404, "Image introuvable.")
    return FileResponse(found[0], headers={"Cache-Control": "no-store"})
