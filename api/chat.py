"""Conversations du patient et du médecin avec l'assistant. Le serveur comprend la demande et choisit QUOI montrer (examen, comparaison, résumé, fiche sourcée) ;
l'interface dessine la réponse à partir du dossier. Les messages gardent seulement les numéros d'examen : un résultat corrigé ou archivé
reste donc à jour dans les anciennes conversations. Le patient voit le résultat de l'IA pour ses propres images, celui du médecin pour les autres. Chacun ne lit que ses conversations."""
import json
import re
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from api.clinic import AUTHOR, CHAT, FILES, current_doctor, db, log, now, schema
from api.language import ARABIC, detect, wanted
from api.portal import VISIBLE, ready_patient
from api.smalltalk import BRIEF, SHORT, bare, limit, norm, polite
from api.smart import RECORDS, URGENT, fold, search, sources_for

router = APIRouter(prefix="/api")

schema("""
    CREATE TABLE IF NOT EXISTS chats(id INTEGER PRIMARY KEY, patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
      title TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS chat_messages(id INTEGER PRIMARY KEY, chat_id INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
      me INTEGER NOT NULL, text TEXT NOT NULL DEFAULT '', kind TEXT, data TEXT, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS doctor_chats(id INTEGER PRIMARY KEY, doctor_id INTEGER NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
      title TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS doctor_chat_messages(id INTEGER PRIMARY KEY, chat_id INTEGER NOT NULL REFERENCES doctor_chats(id) ON DELETE CASCADE,
      me INTEGER NOT NULL, text TEXT NOT NULL DEFAULT '', kind TEXT, data TEXT, created_at TEXT NOT NULL);
    """, (("chats", "pinned", "INTEGER NOT NULL DEFAULT 0"), ("doctor_chats", "pinned", "INTEGER NOT NULL DEFAULT 0"),
            ("chat_messages", "vote", "INTEGER NOT NULL DEFAULT 0"), ("doctor_chat_messages", "vote", "INTEGER NOT NULL DEFAULT 0")))      # 1 : aimée, -1 : pas aimée
# une seule fois par base : auteur des lignes du journal écrites avant l'historique par personne
schema(f"""UPDATE journal SET {AUTHOR} WHERE role IS NULL AND NOT EXISTS (SELECT 1 FROM settings WHERE key = 'journal_author');
INSERT OR IGNORE INTO settings VALUES ('journal_author', 'true');""")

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
TALK = ("hello", "how", "good", "bad", "thanks", "bye", "who", "ai", "ok", "ask", "nobrief", "off", "unknown", "languages")      # réponses sans contenu à résumer
SELF = re.compile(r"\b(mon|ma|mes|my)\b|ي\b|ديالي|dyali")
SUMUP = re.compile(fold(r"resum|summar|لخص"))
RECORD = re.compile(fold(r"dossier|record|\bfile\b|ملف|دوسي"))


def intent(q):
    t = norm(q)
    if URGENT.search(t) or URGENT.search(q):
        return "urgent"
    small = polite(q)
    if small:
        return small
    if BRIEF.search(t):
        return "brief"
    mine = bool(re.search(fold(MY), t))
    for kind, rx, need in INTENTS:
        if kind == "summary" and not SELF.search(t):
            if RECORD.search(t) and SUMUP.search(t):
                return kind
            continue                                 # « résume-moi la maladie » : une question, pas le dossier
        if rx.search(t) and (mine or not need):
            return kind
    return "answer"


def brief(c, messages, cid):
    """« Résume-moi ça » : la dernière vraie réponse, en deux phrases, puis en une si on le redemande. L'interface la raccourcit."""
    last = c.execute(f"SELECT kind, data FROM {messages} WHERE chat_id = ? AND me = 0 AND kind NOT IN ({','.join('?' * len(TALK))}) ORDER BY id DESC LIMIT 1", (cid, *TALK)).fetchone() if cid else None
    if last is None:
        return "nobrief", {}
    data = json.loads(last["data"] or "{}")
    if last["kind"] == "brief":
        return "brief", dict(data, n=1)
    return "brief", dict(data, of=last["kind"], n=1 if data.get("short") else 2)


def relocate(role, data, lang):
    """Les mêmes fiches, relues dans une autre langue."""
    if not data.get("parts") or data.get("lang") == lang:
        return data
    return dict(data, parts=[p for old in data["parts"] for p in sources_for(role, "", lang, only=old["id"])[0]], text=None)


def speak(c, role, messages, cid, text, body, answer):
    """Réponse dans la langue du message. « Réponds en anglais » redonne la dernière réponse dans cette langue."""
    ask = wanted(text)
    lang = ask or (body.lang if body.voice else detect(text, body.lang))      # question dictée : la langue a été choisie au micro
    if lang == "other":
        return "languages", {}
    if ask:
        last = c.execute(f"SELECT kind, data FROM {messages} WHERE chat_id = ? AND me = 0 AND kind != 'languages' ORDER BY id DESC LIMIT 1", (cid,)).fetchone() if cid else None
        kind, data = (last["kind"], relocate(role, json.loads(last["data"] or "{}"), lang)) if last else ("hello", {})
    else:
        kind, data = answer(lang)
        if kind == "brief":
            data = relocate(role, data, lang)
    return kind, dict(data, lang=lang)


def look(role, q, lang):
    """Fiches trouvées, ou la raison de ne pas répondre : hors du domaine, ou information absente."""
    stop = limit(q, role)
    if stop:
        return stop, {}
    if lang in ("ar", "ma") and not ARABIC.search(q):      # darija en lettres latines : cherchée avec les mots français, lue en arabe
        found = dict(parts=sources_for(role, bare(q), "fr")[0], lang="fr")
        parts, text = relocate(role, found, lang)["parts"], None
    else:
        parts, text = sources_for(role, bare(q), lang)
    return ("answer", dict(parts=parts, text=text, short=bool(SHORT.search(fold(q))))) if parts else ("unknown", {})


def _known(c, pid):
    """Examens dont le patient connaît le résultat, le plus récent d'abord."""
    return [dict(r) for r in c.execute(f"SELECT id, eye FROM live_exams WHERE patient_id = ? AND {VISIBLE} ORDER BY exam_date DESC, id DESC", (pid,))]


def reply(c, pid, q, lang, cid=None):
    """Type de réponse et numéros utiles à l'interface. Aucun diagnostic n'est calculé ici."""
    kind = intent(q)
    if kind in TALK:
        return kind, {}
    if kind == "brief":
        return brief(c, "chat_messages", cid)
    if kind in ("result", "report"):
        done = _known(c, pid)
        return ("result", dict(exam=done[0]["id"])) if done else ("noresult", {})
    if kind == "compare":
        pairs, done = [], _known(c, pid)
        for eye in dict.fromkeys(e["eye"] for e in done):      # jamais un œil avec l'autre
            same = [e["id"] for e in done if e["eye"] == eye][:2]
            if len(same) == 2:
                pairs.append([same[1], same[0]])
        return ("compare", dict(pairs=pairs)) if pairs else ("nocompare", dict(n=len(done)))
    if kind == "evolution":
        return ("evolution", {}) if _known(c, pid) else ("noresult", {})
    if kind == "next":
        parts, _ = sources_for("patient", "fréquence contrôle dépistage", lang, only="screening")
        return "next", dict(parts=parts)
    if kind in ("summary", "send"):
        return kind, {}
    if kind == "urgent":
        return kind, dict(parts=sources_for("patient", q, lang, only="urgent")[0], text=None)
    return look("patient", q, lang)


def reply_doctor(c, q, lang, doc, cid=None):
    """Recherche dans les dossiers, ou passages des sources cliniques."""
    t = norm(q)
    small = polite(q)
    if small:
        return small, {}
    if BRIEF.search(t):
        return brief(c, "doctor_chat_messages", cid)
    if RECORDS.search(t) and search(q, doc):
        return "records", dict(q=q)                  # la recherche est refaite à chaque lecture : la liste reste à jour
    return look("doctor", q, lang)


class ChatIn(BaseModel):
    title: Optional[str] = Field(default=None, max_length=80)
    pinned: Optional[bool] = None


class VoteIn(BaseModel):
    vote: Literal[-1, 0, 1]                          # 0 : avis retiré


class MessageIn(BaseModel):
    chat: Optional[int] = None                       # absent : nouvelle conversation
    text: str = Field(default="", max_length=500)
    exam: Optional[int] = None                       # image qui vient d'être envoyée ou analysée
    lang: Literal["fr", "en", "ar", "ma"] = "fr"       # langue de la conversation, utilisée si celle du message n'est pas reconnue
    voice: bool = False                              # question dictée dans la langue « lang »


class Space:
    """Mêmes conversations dans les deux espaces ; seuls changent les tables, le propriétaire et les réponses."""
    def __init__(self, table, messages, owner):
        self.table, self.messages, self.owner = table, messages, owner

    def one(self, c, cid, who):
        r = c.execute(f"SELECT id, title, pinned, created_at, updated_at FROM {self.table} WHERE id = ? AND {self.owner} = ?", (cid, who)).fetchone()
        if r is None:
            raise HTTPException(404, "Conversation introuvable.")
        return dict(r, pinned=bool(r["pinned"]))

    def message(self, r, who):
        data = json.loads(r["data"]) if r["data"] else {}
        if r["kind"] == "records" or data.get("of") == "records":
            data = dict(data, **(search(data["q"], dict(id=who, is_admin=0)) or dict(filters=[], rows=[])))
        return dict(id=r["id"], me=bool(r["me"]), text=r["text"], kind=r["kind"], data=data, vote=r["vote"], created_at=r["created_at"])

    def list(self, who):
        with db() as c:
            return [dict(r, pinned=bool(r["pinned"])) for r in c.execute(
                f"SELECT id, title, pinned, created_at, updated_at FROM {self.table} WHERE {self.owner} = ? ORDER BY pinned DESC, updated_at DESC, id DESC", (who,))]

    def read(self, cid, who):
        with db() as c:
            chat = self.one(c, cid, who)
            rows = c.execute(f"SELECT * FROM {self.messages} WHERE chat_id = ? ORDER BY id", (cid,)).fetchall()
        return dict(chat, messages=[self.message(r, who) for r in rows])

    def change(self, cid, who, body):
        title = " ".join(body.title.split()) if body.title is not None else None
        if title == "":
            raise HTTPException(422, "Indiquez un nom.")
        with db() as c:
            self.one(c, cid, who)
            if title:
                c.execute(f"UPDATE {self.table} SET title = ? WHERE id = ?", (title, cid))
            if body.pinned is not None:
                c.execute(f"UPDATE {self.table} SET pinned = ? WHERE id = ?", (int(body.pinned), cid))
            return self.one(c, cid, who)

    def vote(self, mid, who, name, vote):
        """Avis sur une réponse de l'assistant. L'administrateur voit le nombre d'avis, jamais le texte."""
        with db() as c:
            r = c.execute(f"SELECT vote FROM {self.messages} WHERE id = ? AND me = 0 AND chat_id IN (SELECT id FROM {self.table} WHERE {self.owner} = ?)", (mid, who)).fetchone()
            if r is None:
                raise HTTPException(404, "Réponse introuvable.")
            if r["vote"] != vote:
                c.execute(f"UPDATE {self.messages} SET vote = ? WHERE id = ?", (vote, mid))
                if vote:
                    log(c, name, CHAT[2] if vote > 0 else CHAT[3])
        return dict(vote=vote)

    def delete(self, cid, who, name):
        """Efface la conversation seulement : les examens et les dossiers ne changent pas."""
        with db() as c:
            self.one(c, cid, who)
            c.execute(f"DELETE FROM {self.table} WHERE id = ?", (cid,))
            log(c, name, CHAT[1])
        return dict(ok=True)

    def add(self, cid, who, name, text, sent, kind, data):
        """Enregistre la question (sent : pièce jointe éventuelle) et la réponse."""
        with db() as c:
            if cid is None:
                cid = c.execute(f"INSERT INTO {self.table}({self.owner}, title, created_at, updated_at) VALUES (?,?,?,?)", (who, (text or (sent or {}).get("title", ""))[:60], now(), now())).lastrowid
                log(c, name, CHAT[0])
            else:
                self.one(c, cid, who)
                c.execute(f"UPDATE {self.table} SET updated_at = ? WHERE id = ?", (now(), cid))
            put = f"INSERT INTO {self.messages}(chat_id, me, text, kind, data, created_at) VALUES (?,?,?,?,?,?)"
            mine = ("file" if "title" in sent else "image", json.dumps(sent, ensure_ascii=False)) if sent else (None, None)
            ids = [c.execute(put, (cid, 1, text, *mine, now())).lastrowid, c.execute(put, (cid, 0, "", kind, json.dumps(data, ensure_ascii=False), now())).lastrowid]
            chat, rows = self.one(c, cid, who), [c.execute(f"SELECT * FROM {self.messages} WHERE id = ?", (i,)).fetchone() for i in ids]
        return dict(chat=chat, messages=[self.message(r, who) for r in rows])


PATIENT = Space("chats", "chat_messages", "patient_id")
DOCTOR = Space("doctor_chats", "doctor_chat_messages", "doctor_id")


def _question(body, attached):
    text = " ".join(body.text.split())
    if len(text) < 2 and not attached:
        raise HTTPException(422, "Écrivez une question.")
    return text


# ------------------------------------------------------------------ patient
@router.get("/portal/chats")
def my_chats(a=Depends(ready_patient)):
    return PATIENT.list(a["patient_id"])


@router.get("/portal/chats/{cid}")
def my_chat(cid: int, a=Depends(ready_patient)):
    return PATIENT.read(cid, a["patient_id"])


@router.patch("/portal/chats/{cid}")
def change_my_chat(cid: int, body: ChatIn, a=Depends(ready_patient)):
    return PATIENT.change(cid, a["patient_id"], body)


@router.delete("/portal/chats/{cid}")
def delete_my_chat(cid: int, a=Depends(ready_patient)):
    return PATIENT.delete(cid, a["patient_id"], a["username"])


@router.put("/portal/chats/messages/{mid}/vote")
def vote_my_answer(mid: int, body: VoteIn, a=Depends(ready_patient)):
    return PATIENT.vote(mid, a["patient_id"], a["username"], body.vote)


@router.post("/portal/chats")
def patient_message(body: MessageIn, a=Depends(ready_patient)):
    pid, text = a["patient_id"], _question(body, body.exam is not None)
    with db() as c:
        if body.chat is not None:
            PATIENT.one(c, body.chat, pid)
        if body.exam is not None:
            if not c.execute("SELECT 1 FROM live_exams WHERE id = ? AND patient_id = ?", (body.exam, pid)).fetchone():
                raise HTTPException(404, "Examen introuvable.")
            kind, data = "sent", dict(exam=body.exam, lang=body.lang)
        else:
            kind, data = speak(c, "patient", "chat_messages", body.chat, text, body, lambda lang: reply(c, pid, text, lang, body.chat))
    return PATIENT.add(body.chat, pid, a["username"], text, dict(exam=body.exam) if body.exam is not None else None, kind, data)


# ------------------------------------------------------------------ médecin
@router.get("/chats")
def doctor_chats(doc=Depends(current_doctor)):
    return DOCTOR.list(doc["id"])


@router.get("/chats/{cid}")
def doctor_chat(cid: int, doc=Depends(current_doctor)):
    return DOCTOR.read(cid, doc["id"])


@router.patch("/chats/{cid}")
def change_doctor_chat(cid: int, body: ChatIn, doc=Depends(current_doctor)):
    return DOCTOR.change(cid, doc["id"], body)


@router.delete("/chats/{cid}")
def delete_doctor_chat(cid: int, doc=Depends(current_doctor)):
    return DOCTOR.delete(cid, doc["id"], doc["name"])


@router.put("/chats/messages/{mid}/vote")
def vote_doctor_answer(mid: int, body: VoteIn, doc=Depends(current_doctor)):
    return DOCTOR.vote(mid, doc["id"], doc["name"], body.vote)


@router.post("/chats")
def doctor_message(body: MessageIn, doc=Depends(current_doctor)):
    text, sent = _question(body, body.exam is not None), None
    with db(doc) as c:
        if body.chat is not None:
            DOCTOR.one(c, body.chat, doc["id"])
        if body.exam is not None:
            if not c.execute("SELECT 1 FROM live_exams WHERE id = ?", (body.exam,)).fetchone():
                raise HTTPException(404, "Examen introuvable.")
            sent = dict(exam=body.exam)
        kind, data = ("exam", dict(sent, lang=body.lang)) if sent else speak(c, "doctor", "doctor_chat_messages", body.chat, text, body, lambda lang: reply_doctor(c, text, lang, doc, body.chat))
    return DOCTOR.add(body.chat, doc["id"], doc["name"], text, sent, kind, data)


@router.get("/portal/exams/{eid}/gradcam")
def gradcam(eid: int, a=Depends(ready_patient)):
    """Zones qui ont influencé le modèle, pour un examen dont le patient connaît le résultat."""
    with db() as c:
        ok = c.execute(f"SELECT 1 FROM live_exams WHERE id = ? AND patient_id = ? AND {VISIBLE}", (eid, a["patient_id"])).fetchone()
    found = list((FILES / str(eid)).glob("gradcam.*")) if ok else []
    if not found:
        raise HTTPException(404, "Image introuvable.")
    return FileResponse(found[0], headers={"Cache-Control": "no-store"})
