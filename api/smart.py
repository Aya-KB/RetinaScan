"""Assistant (deux modes), recherche dans les dossiers, alertes, données cliniques, notifications, bibliothèque, export des corrections.

RAG : les passages les plus proches de la question sont retrouvés (TF-IDF, sur cet ordinateur) et affichés avec leur source.
Sans modèle de langage, la réponse EST le passage retrouvé. Si l'administrateur indique un modèle Ollama installé sur ce PC, il
reformule ces passages et rien d'autre. Aucune question ni donnée de patient ne sort de l'ordinateur."""
import csv
import datetime as dt
import io
import json
import os
import re
import threading
import unicodedata
import urllib.request
import zipfile
from typing import Optional

from fastapi import APIRouter, Depends, File, HTTPException, Request, Response, UploadFile
from pydantic import BaseModel, Field, model_validator

from api import insight
from api.clinic import FILES, current_doctor, db, log, now, schema, settings
from api.corpus import FICHES
from api.followup import _state, patient_followup
from api.appointments import next_visit
from api.portal import current_patient, ready_patient

router = APIRouter(prefix="/api")
schema("""
CREATE TABLE IF NOT EXISTS library(id INTEGER PRIMARY KEY, title TEXT NOT NULL, added_by TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS library_parts(id INTEGER PRIMARY KEY, doc_id INTEGER NOT NULL REFERENCES library(id) ON DELETE CASCADE,
  page INTEGER NOT NULL, text TEXT NOT NULL);
""")


def fold(s):
    s = unicodedata.normalize("NFKD", s.lower().replace("œ", "oe").replace("’", "'"))
    return "".join(ch for ch in s if not unicodedata.combining(ch))


# ------------------------------------------------------------------ données cliniques
class MeasureIn(BaseModel):
    day: dt.date
    hba1c: Optional[float] = Field(default=None, ge=3, le=20)
    glycemia: Optional[float] = Field(default=None, ge=0.2, le=10)      # g/L
    systolic: Optional[int] = Field(default=None, ge=60, le=260)
    diastolic: Optional[int] = Field(default=None, ge=30, le=160)

    @model_validator(mode="after")
    def check(self):
        if (self.systolic is None) != (self.diastolic is None):
            raise ValueError("Indiquez les deux valeurs de la tension.")
        if self.systolic is not None and self.systolic <= self.diastolic:
            raise ValueError("La première valeur de la tension doit être la plus grande.")
        if self.hba1c is None and self.glycemia is None and self.systolic is None:
            raise ValueError("Indiquez au moins une valeur.")
        if self.day > dt.date.today():
            raise ValueError("La date ne peut pas être dans le futur.")
        return self


def _measures(c, pid):
    return [dict(r) for r in c.execute("SELECT id, day, hba1c, glycemia, systolic, diastolic, by_patient FROM measures WHERE patient_id = ? ORDER BY day, id", (pid,))]


def _add_measure(c, pid, m, by_patient):
    c.execute("INSERT INTO measures(patient_id, day, hba1c, glycemia, systolic, diastolic, by_patient, created_at) VALUES (?,?,?,?,?,?,?,?)",
              (pid, m.day.isoformat(), m.hba1c, m.glycemia, m.systolic, m.diastolic, int(by_patient), now()))


def _patient(c, pid):
    p = c.execute("SELECT * FROM live_patients WHERE id = ?", (pid,)).fetchone()
    if p is None:
        raise HTTPException(404, "Patient introuvable.")
    return p


def _exams(c, pid):
    return c.execute("SELECT * FROM live_exams WHERE patient_id = ? ORDER BY exam_date, id", (pid,)).fetchall()


@router.get("/patients/{pid}/clinical")
def clinical(pid: int, doc=Depends(current_doctor)):
    with db(doc) as c:
        p, m, e = _patient(c, pid), _measures(c, pid), _exams(c, pid)
    return dict(diabetes_since=p["diabetes_since"], measures=m, factors=insight.factors(p, m, e), progression=insight.progression(e))


class SinceIn(BaseModel):
    diabetes_since: Optional[int] = Field(default=None, ge=1920)


@router.put("/patients/{pid}/clinical")
def set_since(pid: int, body: SinceIn, doc=Depends(current_doctor)):
    if body.diabetes_since and body.diabetes_since > dt.date.today().year:
        raise HTTPException(400, "L'année ne peut pas être dans le futur.")
    with db(doc) as c:
        _patient(c, pid)
        c.execute("UPDATE patients SET diabetes_since = ? WHERE id = ?", (body.diabetes_since, pid))
    return clinical(pid, doc)


@router.post("/patients/{pid}/measures")
def add_measure(pid: int, body: MeasureIn, doc=Depends(current_doctor)):
    with db(doc) as c:
        _patient(c, pid)
        _add_measure(c, pid, body, False)
    return clinical(pid, doc)


@router.delete("/patients/{pid}/measures/{mid}")
def delete_measure(pid: int, mid: int, doc=Depends(current_doctor)):
    with db(doc) as c:
        _patient(c, pid)
        c.execute("DELETE FROM measures WHERE id = ? AND patient_id = ?", (mid, pid))
    return clinical(pid, doc)


# ------------------------------------------------------------------ télésurveillance : alertes calculées à chaque lecture
def _snapshot(c):
    """État de chaque patient, base commune des alertes et de la recherche."""
    out = []
    for p in c.execute("SELECT * FROM live_patients ORDER BY code").fetchall():
        exams, measures = _exams(c, p["id"]), _measures(c, p["id"])
        f = c.execute("SELECT * FROM followups WHERE patient_id = ?", (p["id"],)).fetchone()
        h = [m for m in measures if m["hba1c"] is not None]
        t = [m for m in measures if m["systolic"] is not None]
        out.append(dict(p=p, exams=exams, prog=insight.progression(exams), due=f and f["due_date"], state=_state(c, p["id"], f), visit=next_visit(c, p["id"]), hba1c=h, pressure=t[-1] if t else None,
                        grade=max((insight.grade_of(e) for e in {e["eye"]: e for e in exams if insight.grade_of(e) is not None}.values()), default=None)))
    return out


def _alerts(c):
    out = []
    for s in _snapshot(c):
        def add(key, level, title, detail, exam=None):
            out.append(dict(key=key, level=level, title=title, detail=detail, exam_id=exam, patient_id=s["p"]["id"], code=s["p"]["code"], name=s["p"]["name"]))
        for g in s["prog"]:
            if g["change"] > 0:
                add(f"worse:{g['new_id']}", 3, "Aggravation possible", f"{g['eye']} : degré {g['old_grade']} puis {g['new_grade']} en {g['days']} jour(s)"
                    + ("" if g["reviewed"] else ", dont un résultat d'IA non validé"), g["new_id"])
        for e in s["exams"]:
            if e["status"] != "pending":
                continue
            if (e["ai_grade"] or 0) >= 3:
                add(f"severe:{e['id']}", 3, "Degré élevé, vérification non demandée" if e["ai_only"] else "Degré élevé à valider", f"{e['eye']} : degré {e['ai_grade']} estimé par l'IA", e["id"])
            m = insight.macula(json.loads(e["lesions_json"] or "null"))
            if m and m["suspected"]:
                add(f"macula:{e['id']}", 2, "Doute sur la macula", f"{e['eye']} : {m['count']} taches claires proches (règle expérimentale)", e["id"])
        if s["hba1c"]:
            last, prev = s["hba1c"][-1], s["hba1c"][-2] if len(s["hba1c"]) > 1 else None
            if prev and last["hba1c"] - prev["hba1c"] >= 1:
                add(f"hba1c:{last['id']}", 2, "HbA1c en forte hausse", f"De {prev['hba1c']:g} % à {last['hba1c']:g} %".replace(".", ","))
            elif last["hba1c"] >= 9:
                add(f"hba1c:{last['id']}", 1, "HbA1c élevée", f"{last['hba1c']:g} %".replace(".", ","))
    done = {r["key"] for r in c.execute("SELECT key FROM alert_acks")}
    return sorted((a for a in out if a["key"] not in done), key=lambda a: -a["level"])


@router.get("/alerts")
def alerts(doc=Depends(current_doctor)):
    with db(doc) as c:
        return _alerts(c)


class AckIn(BaseModel):
    key: str = Field(max_length=80)


@router.post("/alerts/ack")
def ack(body: AckIn, doc=Depends(current_doctor)):
    with db(doc) as c:
        if body.key not in {a["key"] for a in _alerts(c)}:
            raise HTTPException(404, "Alerte introuvable ou déjà traitée.")
        c.execute("INSERT OR REPLACE INTO alert_acks VALUES (?,?,?)", (body.key, doc["name"], now()))
        log(c, doc["name"], "Alerte traitée", body.key.split(":")[0])
        return _alerts(c)


# ------------------------------------------------------------------ recherche en langage naturel dans les dossiers
def _num(s):
    return float(s.replace(",", "."))


# Mots anglais et arabes ramenés au français, dans cet ordre : une seule série de règles sert aux trois langues
TERMS = [(re.compile(fold(a)), b) for a, b in [
    (r"\bno retinopathy|بدون اعتلال(?: الشبكية)?|بلا اعتلال(?: الشبكية)?", " sans retinopathie "), (r"\bretinopathy\b|اعتلال(?: الشبكية)?", " retinopathie "),
    (r"\b(?:not validated|awaiting validation|awaiting review|to validate|pending)\b|(?:في )?انتظار(?: المصادقة)?|غير مصادق(?: عليها?)?|للمصادقة", " en attente "),
    (r"\b(?:worsen\w*|worse|deteriorat\w*)\b|تفاقم|تدهور", " aggravation "), (r"\bimprove\w*|تحسن", " amelioration "), (r"\b(?:overdue|late|missed)\b|متاخر\w*", " en retard "),
    (r"\b(?:without|with no|and no|no)\b|بدون|بلا|ليس لديهم", " sans "), (r"\bwith\b", " avec "), (r"\b(?:appointments?|check-?ups?|follow-?ups?)\b|موعد|مواعيد", " rendez-vous "),
    (r"\b(?:examinations?|exams?)\b|فحوص|فحص", " examen "), (r"\bor (?:more|above|higher)\b|او اكثر|فما فوق", " ou plus "), (r"\bat least\b|على الاقل", " au moins "),
    (r"\b(?:above|over|more than|greater than|higher than)\b|(?:اعلى|اكثر|اكبر) من|يفوق", " plus de "), (r"\b(?:below|under|less than|lower than)\b|(?:اقل|ادنى) من", " moins de "),
    (r"\b(?:blood )?pressure\b|ضغط(?: الدم)?|الضغط", " tension "), (r"\bdiabet(?:es|ic)\b|السكري|سكري", " diabete "), (r"\bfor\b|منذ", " "), (r"\byears?\b|سنوات|سنة|عاما", " ans "),
    (r"النوع", " type "), (r"الدرجة|درجة", " degre "), (r"السكر التراكمي|الهيموغلوبين", " hba1c "),
    (r"\bmild\b|خفيف\w*", " legere "), (r"\bmoderate\b|متوسط\w*", " moderee "), (r"\bsevere\b|شديد\w*", " severe "), (r"\bproliferative\b|تكاثري\w*", " proliferante ")]]


def parse_query(q):
    """Traduit la question en filtres simples. Retourne [(phrase affichée, test)] ; vide si rien n'est compris."""
    t, out = fold(q), []
    for word, french in TERMS:
        t = word.sub(french, t)
    t = " ".join(t.split())
    if re.search(r"aggrav|empir|degrad|progress|evolu", t):
        out.append(("aggravation depuis l'examen précédent", lambda s: any(g["change"] > 0 for g in s["prog"])))
    elif re.search(r"amelior", t):
        out.append(("amélioration depuis l'examen précédent", lambda s: any(g["change"] < 0 for g in s["prog"])))
    if re.search(r"retard|manqu|rate|oubli", t):
        out.append(("contrôle en retard", lambda s: s["state"] == "overdue"))
    elif re.search(r"(sans|pas de|aucun) (prochain )?(controle|rendez|suivi)", t):
        out.append(("aucun contrôle programmé", lambda s: s["state"] == "none" and not s["visit"]))
    if re.search(r"attente|a valider|non valide|pas (encore )?valide", t):
        out.append(("examen en attente de validation", lambda s: any(e["status"] == "pending" and not e["ai_only"] for e in s["exams"])))
    if re.search(r"(sans|aucun|pas d') ?(examen|image)", t):
        out.append(("aucun examen", lambda s: not s["exams"]))
    ops = {"min": (r"(?:>=?|plus de|superieure? a|au[- ]dessus de|depasse|depuis plus de)", lambda a, b: a > b, "supérieure à"),
           "max": (r"(?:<=?|moins de|inferieure? a|en dessous de|sous)", lambda a, b: a < b, "inférieure à")}
    for word, name, unit, get in (("hba1c|hemoglobine", "HbA1c", " %", lambda s: s["hba1c"][-1]["hba1c"] if s["hba1c"] else None),
                                  ("tension|pression|systolique", "tension systolique", "", lambda s: s["pressure"] and s["pressure"]["systolic"])):
        for op, test, label in ops.values():
            m = re.search(rf"(?:{word})[^0-9<>]*?{op}\s*(\d+(?:[.,]\d+)?)", t)
            if m:
                n = _num(m[1])
                out.append((f"{name} {label} {m[1]}{unit}", lambda s, n=n, test=test, get=get: get(s) is not None and test(get(s), n)))
    m = re.search(r"diabet\w*[^0-9]*?(?:plus de|depuis|>)\s*(\d+)\s*ans", t)
    if m:
        n = int(m[1])
        out.append((f"diabète depuis plus de {n} ans", lambda s: s["p"]["diabetes_since"] and dt.date.today().year - s["p"]["diabetes_since"] > n))
    m = re.search(r"type\s*([12])\b", t)
    if m:
        out.append((f"diabète de type {m[1]}", lambda s, kind=f"Type {m[1]}": s["p"]["diabetes"] == kind))
    names = dict(legere=1, moderee=2, severe=3, proliferante=4)
    m = re.search(r"(?:degre|stade|grade)\s*(>=?|superieur a|au moins|minimum)?\s*([0-4])(\s*(?:ou plus|et plus))?", t)
    g, more = (int(m[2]), bool(m[1] or m[3])) if m else (next((v for k, v in names.items() if k[:-1] in t), None), "ou plus" in t)
    if m and m[1] in (">", "superieur a"):
        g += 1
    if g is not None:
        out.append((f"degré {g}{' ou plus' if more and g < 4 else ''}", lambda s: s["grade"] is not None and (s["grade"] >= g if more else s["grade"] == g)))
    m = re.search(r"(sans|pas de|avec|ont une|presentent une) retinopathie", t)
    if m and g is None:
        sick = m[1] not in ("sans", "pas de")
        out.append(("avec rétinopathie" if sick else "sans rétinopathie", lambda s: s["grade"] is not None and (s["grade"] > 0) == sick))
    return out


def search(q, doc):
    """Recherche dans les dossiers du médecin seulement."""
    rules = parse_query(q)
    if not rules:
        return None
    with db(doc) as c:
        found = [s for s in _snapshot(c) if all(test(s) for _, test in rules)]
    rows = []
    for s in found:
        g = max(s["prog"], key=lambda x: x["change"], default=None)
        rows.append(dict(patient_id=s["p"]["id"], code=s["p"]["code"], name=s["p"]["name"], grade=s["grade"], state=s["state"], due=s["due"],
                         hba1c=s["hba1c"][-1]["hba1c"] if s["hba1c"] else None, change=g and g["change"], unreviewed=any(e["status"] == "pending" and not e["ai_only"] for e in s["exams"])))
    return dict(filters=[label for label, _ in rules], rows=rows)


@router.get("/search")
def search_route(q: str, doc=Depends(current_doctor)):
    r = search(q[:300], doc)
    if r is None:
        raise HTTPException(422, "Demande non comprise. Exemple : « patients de type 2 avec HbA1c supérieure à 8 et un contrôle en retard ».")
    return r


# ------------------------------------------------------------------ assistant : retrouver les passages
class Index:
    def __init__(self, items):
        from sklearn.feature_extraction.text import TfidfVectorizer
        self.items = items
        self.vec = TfidfVectorizer(analyzer="char_wb", ngram_range=(3, 5), sublinear_tf=True, preprocessor=fold)
        self.mat = self.vec.fit_transform([i["index"] for i in items])

    def find(self, q, n):
        s = (self.mat @ self.vec.transform([q]).T).toarray().ravel()
        return [(float(s[k]), self.items[k]) for k in s.argsort()[::-1][:n]]


LOCK, CACHE = threading.Lock(), {}
STOP = re.compile(r"\b(quels?|quelles?|est|sont|ce|que|qu|qui|les?|la|l|des?|du|d|une?|un|et|a|au|aux|en|je|mon|ma|mes|il|elle|on|pour|par|sur|dans|faut|comment|quand|"
                  r"pourquoi|the|is|are|what|how|do|does|i|my|of|to|a|an|in|and|when|why|should)\b")
clean = lambda q: " ".join(STOP.sub(" ", fold(q)).replace("'", " ").replace("?", " ").split())


def _index(role, lang):
    with db() as c:
        stamp = c.execute("SELECT COUNT(*), COALESCE(MAX(id), 0) FROM library").fetchone()[:] if role == "doctor" else (0, 0)
        key = (role, lang)
        with LOCK:
            if key in CACHE and CACHE[key][0] == tuple(stamp):
                return CACHE[key][1]
        items = []
        for f in FICHES:
            if role == "doctor" or f.get("on") != "doctor":
                title, text = f.get(lang) or f["fr"]
                items.append(dict(id=f["id"], title=title, text=text, check=bool(f.get("check")), sources=[dict(name=n, url=u) for n, u in f["sources"]],
                                  index=" ".join([clean(title)] * 2 + [clean(f["q"])] * 2 + [clean(text)])))
        if role == "doctor":
            for r in c.execute("SELECT p.id, p.page, p.text, l.title FROM library_parts p JOIN library l ON l.id = p.doc_id").fetchall():
                items.append(dict(id=f"doc{r['id']}", title=r["title"], text=r["text"], check=False, sources=[dict(name=f"{r['title']}, page {r['page']}", url=None)], index=clean(r["text"])))
    ix = Index(items)
    with LOCK:
        CACHE[key] = (tuple(stamp), ix)
    return ix


MIN_SCORE = 0.13
OLLAMA = os.getenv("PFA_OLLAMA_URL", "http://127.0.0.1:11434")
LANGS = dict(fr="français", en="anglais", ar="arabe", ma="darija marocaine, écrite en arabe,")


def rewrite(question, parts, role, lang):
    """Reformulation par un modèle local (Ollama), à partir des seuls passages. None si absent ou en échec : on montre alors les passages."""
    model = settings()["llm_model"]
    if not model:
        return None
    ctx = "\n".join(f"[{i + 1}] {p['title']} : {p['text']}" for i, p in enumerate(parts))
    who = "un médecin, avec un vocabulaire précis" if role == "doctor" else "un patient, avec des mots simples et sans poser de diagnostic"
    prompt = (f"Réponds en {LANGS[lang]} pour {who}, en 5 phrases maximum. Utilise UNIQUEMENT les passages ci-dessous et cite leur numéro entre crochets. "
              f"Si la réponse n'y est pas, dis-le.\n\n{ctx}\n\nQuestion : {question}")
    try:
        req = urllib.request.Request(f"{OLLAMA}/api/generate", json.dumps(dict(model=model, prompt=prompt, stream=False, options=dict(temperature=0))).encode(),
                                     {"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=90) as r:
            text = json.loads(r.read())["response"].strip()
    except Exception as e:
        print("[assistant] modèle local indisponible :", e)
        return None
    return text if text and re.search(r"\[\d\]", text) else None        # pas de citation : on ne l'affiche pas


def sources_for(role, q, lang, only=None):
    """Passages trouvés pour une question (ou une fiche précise) et reformulation éventuelle. Les fiches en darija n'existent pas : on lit l'arabe."""
    ix = _index(role, "ar" if lang == "ma" else lang)
    if only:
        found = [(1.0, next(i for i in ix.items if i["id"] == only))]
    else:
        found = ix.find(clean(q), 4 if role == "doctor" else 2)
    parts = [i for s, i in found if s >= MIN_SCORE and s >= 0.6 * found[0][0]]
    text = rewrite(q, parts, role, lang) if parts and not only else None
    return [{k: p[k] for k in ("id", "title", "text", "check", "sources")} for p in parts], text


class AskIn(BaseModel):
    question: str = Field(min_length=2, max_length=500)
    mode: str = Field(pattern="^(patient|doctor)$")
    lang: str = Field(default="fr", pattern="^(fr|en|ar)$")


URGENT = re.compile(r"brusque|soudain|tout a coup|d'un coup|eclairs|voile noir|rideau|perdu la vue|ne vois plus|sudden|flashes|curtain|can't see|cannot see|فجاه|فجأة|ومضات|لا ارى|لا أرى|ما ?بقيتش كنشوف|ما كنشوفش|على غفلة")
RECORDS = re.compile(r"\bpatients\b|\bdossiers\b|\bqui a\b|\blesquels\b|\brecords\b|\bwho has\b|مرضى|المرضى|ملفات")
MINE = re.compile(r"mon resultat|mes resultats|mon degre|mon dernier|mon examen|my result|my grade|my last|my exam|نتيجتي|نتائجي|فحصي|درجتي")


@router.post("/assistant")
def assistant(body: AskIn, request: Request):
    """Mode médecin : session médecin obligatoire. Mode patient : ouvert à tous, mais le résultat personnel demande la session du patient."""
    role, q = body.mode, body.question.strip()
    if role == "doctor":
        doc = current_doctor(request)
        if RECORDS.search(fold(q)):
            r = search(q, doc)
            if r:
                return dict(kind="records", **r)
    out = dict(kind="answer", urgent=role == "patient" and bool(URGENT.search(fold(q)) or URGENT.search(q)), result=None)
    if role == "patient" and (MINE.search(fold(q)) or MINE.search(q)):
        try:
            a = ready_patient(current_patient(request))
        except HTTPException:
            a = None
        if a:
            with db() as c:
                e = c.execute("SELECT * FROM live_exams WHERE patient_id = ? AND status != 'pending' ORDER BY exam_date DESC, id DESC LIMIT 1", (a["patient_id"],)).fetchone()
                waiting = c.execute("SELECT COUNT(*) FROM live_exams WHERE patient_id = ? AND status = 'pending'", (a["patient_id"],)).fetchone()[0]
            out["result"] = dict(grade=insight.grade_of(e), detected=bool(e["final_detected"]), day=e["exam_date"], eye=e["eye"]) if e else dict(none=True, waiting=waiting)
    parts, text = sources_for(role, q, body.lang, "urgent" if out["urgent"] else "stages" if out["result"] and "grade" in out["result"] else None)
    return dict(out, kind="answer" if parts or out["result"] else "unknown", parts=parts, text=text)


# ------------------------------------------------------------------ bibliothèque de documents (médecins)
@router.get("/library")
def library(doc=Depends(current_doctor)):
    with db(doc) as c:
        return [dict(r) for r in c.execute("SELECT l.*, COUNT(p.id) AS parts, MAX(p.page) AS pages FROM library l LEFT JOIN library_parts p ON p.doc_id = l.id GROUP BY l.id ORDER BY l.title")]


def _split(text, size=700):
    """Morceaux d'environ `size` caractères, coupés en fin de phrase."""
    out, cur = [], ""
    for s in re.split(r"(?<=[.!?;:])\s+", " ".join(text.split())):
        while len(s) > 2 * size:
            out.append(s[:size])
            s = s[size:]
        if cur and len(cur) + len(s) > size:
            out.append(cur)
            cur = ""
        cur = f"{cur} {s}".strip()
    return [x for x in out + [cur] if len(x) >= 40]


@router.post("/library")
def add_document(file: UploadFile = File(...), doc=Depends(current_doctor)):
    raw, name = file.file.read(30 * 2 ** 20 + 1), (file.filename or "document")[:120]
    if len(raw) > 30 * 2 ** 20:
        raise HTTPException(413, "Fichier trop volumineux (30 Mo maximum).")
    try:
        if raw[:5] == b"%PDF-":
            from pypdf import PdfReader
            pages = [p.extract_text() or "" for p in PdfReader(io.BytesIO(raw)).pages[:600]]
        elif name.lower().endswith((".txt", ".md")):
            pages = [raw.decode("utf-8")]
        else:
            raise HTTPException(400, "Formats acceptés : PDF, TXT ou MD.")
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(400, "Document illisible ou protégé.")
    parts = [(n, s) for n, p in enumerate(pages, 1) for s in _split(p)]
    if not parts:
        raise HTTPException(400, "Aucun texte trouvé : ce PDF est sans doute une image scannée.")
    with db(doc) as c:
        did = c.execute("INSERT INTO library(title, added_by, created_at) VALUES (?,?,?)", (re.sub(r"\.(pdf|txt|md)$", "", name, flags=re.I), doc["name"], now())).lastrowid
        c.executemany("INSERT INTO library_parts(doc_id, page, text) VALUES (?,?,?)", [(did, n, s) for n, s in parts])
        log(c, doc["name"], "Document ajouté à la bibliothèque", name)
    return library(doc)


@router.delete("/library/{did}")
def remove_document(did: int, doc=Depends(current_doctor)):
    with db(doc) as c:
        c.execute("DELETE FROM library WHERE id = ?", (did,))
    CACHE.clear()
    return library(doc)


# ------------------------------------------------------------------ apprentissage à partir des corrections
def _learnable(c):
    return c.execute("SELECT * FROM live_exams WHERE status != 'pending' AND (final_grade IS NOT NULL OR final_detected = 0) ORDER BY id").fetchall()


@router.get("/learning")
def learning(doc=Depends(current_doctor)):
    with db(doc) as c:
        rows = _learnable(c)
    grades = [insight.grade_of(r) for r in rows]
    return dict(total=len(rows), corrected=sum(r["status"] == "corrected" for r in rows), grades=[grades.count(i) for i in range(5)])


@router.get("/learning/export.zip")
def export_learning(doc=Depends(current_doctor)):
    """Images et degrés décidés par les médecins, SANS identité ni date : entrée de `python -m src.feedback`."""
    buf, table = io.BytesIO(), io.StringIO()
    w = csv.writer(table)
    w.writerow(("id_code", "diagnosis", "corrected"))
    with db(doc) as c, zipfile.ZipFile(buf, "w") as z:
        for r in _learnable(c):
            p = next((FILES / str(r["id"])).glob("raw.*"), None)
            if p:
                z.write(p, f"images/fb{r['id']:06d}{p.suffix}")
                w.writerow((f"fb{r['id']:06d}", insight.grade_of(r), int(r["status"] == "corrected")))
        z.writestr("corrections.csv", table.getvalue())
        log(c, doc["name"], "Corrections exportées pour l'apprentissage")
    return Response(buf.getvalue(), media_type="application/zip", headers={"Content-Disposition": 'attachment; filename="corrections.zip"', "Cache-Control": "no-store"})


# ------------------------------------------------------------------ espace patient : mesures, notifications, rappel
@router.get("/portal/measures")
def my_measures(a=Depends(ready_patient)):
    with db() as c:
        return _measures(c, a["patient_id"])


@router.post("/portal/measures")
def add_my_measure(body: MeasureIn, a=Depends(ready_patient)):
    with db() as c:
        _add_measure(c, a["patient_id"], body, True)
        return _measures(c, a["patient_id"])


@router.delete("/portal/measures/{mid}")
def delete_my_measure(mid: int, a=Depends(ready_patient)):
    with db() as c:
        c.execute("DELETE FROM measures WHERE id = ? AND patient_id = ? AND by_patient = 1", (mid, a["patient_id"]))
        return _measures(c, a["patient_id"])


@router.get("/portal/notifications")
def notifications(a=Depends(ready_patient)):
    f = patient_followup(a["patient_id"])
    with db() as c:
        rows = [dict(r) for r in c.execute("SELECT id, kind, detail, created_at, read_at FROM notifications WHERE patient_id = ? ORDER BY id DESC LIMIT 50", (a["patient_id"],))]
    reminder = None
    if f and not f["visit"]:      # un rendez-vous confirmé remplace le rappel
        left = (dt.date.fromisoformat(f["due_date"]) - dt.date.today()).days
        if left <= 30:
            reminder = dict(kind="late" if left < 0 else "today" if left == 0 else "week" if left <= 7 else "month", days=abs(left), detail=f["due_date"])
    return dict(reminder=reminder, items=rows, unread=sum(r["read_at"] is None for r in rows))


@router.post("/portal/notifications/read")
def read_notifications(a=Depends(ready_patient)):
    with db() as c:
        c.execute("UPDATE notifications SET read_at = ? WHERE patient_id = ? AND read_at IS NULL", (now(), a["patient_id"]))
    return dict(ok=True)


@router.get("/portal/followup.ics")
def calendar(a=Depends(ready_patient)):
    """Rendez-vous à ajouter à l'agenda du téléphone, avec des rappels 7 jours et 1 jour avant."""
    f = patient_followup(a["patient_id"])
    if not f:
        raise HTTPException(404, "Aucun contrôle programmé.")
    d = dt.date.fromisoformat(f["due_date"])
    alarm = lambda n: ["BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:Contrôle des yeux", f"TRIGGER:-P{n}D", "END:VALARM"]
    lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//RetinaScan//FR", "BEGIN:VEVENT", f"UID:retinascan-{a['patient_id']}-{d:%Y%m%d}@localhost",
             f"DTSTAMP:{dt.datetime.now(dt.timezone.utc):%Y%m%dT%H%M%SZ}", f"DTSTART;VALUE=DATE:{d:%Y%m%d}", f"DTEND;VALUE=DATE:{d + dt.timedelta(1):%Y%m%d}",
             "SUMMARY:Contrôle des yeux", *alarm(7), *alarm(1), "END:VEVENT", "END:VCALENDAR", ""]
    return Response("\r\n".join(lines), media_type="text/calendar; charset=utf-8", headers={"Content-Disposition": 'attachment; filename="controle.ics"', "Cache-Control": "no-store"})
