"""Espace patient : chaque patient a son compte et sa session, et ne voit que SON dossier.
L'accès est créé par le médecin. Seuls les examens validés ou corrigés par un médecin sont visibles : tant
qu'un examen est en attente, aucun résultat de l'IA ne lui est envoyé, seulement la date, l'œil et l'état de la demande."""
import hashlib
import hmac
import secrets
import sqlite3
import time

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, Response, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from api.followup import patient_followup
from api.clinic import FAILS, FILES, _hash, create_exam, current_doctor, db, log, now, schema, settings

router = APIRouter(prefix="/api")
COOKIE = "pfa_patient"

schema("""
    CREATE TABLE IF NOT EXISTS patient_accounts(patient_id INTEGER PRIMARY KEY REFERENCES patients(id) ON DELETE CASCADE,
      username TEXT UNIQUE NOT NULL COLLATE NOCASE, salt BLOB NOT NULL, pw_hash TEXT NOT NULL, must_change INTEGER NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS patient_sessions(token_hash TEXT PRIMARY KEY,
      patient_id INTEGER NOT NULL REFERENCES patient_accounts(patient_id) ON DELETE CASCADE, expires_at REAL NOT NULL);
    """, (("patient_accounts", "active", "INTEGER NOT NULL DEFAULT 1"),))


def _digest(token):
    return hashlib.sha256(token.encode()).hexdigest()


def _open(response, c, pid):
    token, hours = secrets.token_urlsafe(32), settings()["session_hours"]
    c.execute("DELETE FROM patient_sessions WHERE expires_at < ?", (time.time(),))
    c.execute("INSERT INTO patient_sessions VALUES (?,?,?)", (_digest(token), pid, time.time() + hours * 3600))
    response.set_cookie(COOKIE, token, max_age=hours * 3600, httponly=True, samesite="lax", path="/")


def current_patient(request: Request):
    token = request.cookies.get(COOKIE)
    row = None
    if token:
        with db() as c:
            row = c.execute("SELECT a.* FROM patient_sessions s JOIN patient_accounts a ON a.patient_id = s.patient_id "
                            "JOIN live_patients p ON p.id = a.patient_id WHERE s.token_hash = ? AND s.expires_at > ? AND a.active = 1", (_digest(token), time.time())).fetchone()
    if row is None:
        raise HTTPException(401, "Connexion requise.")
    return row


def ready_patient(account=Depends(current_patient)):
    if account["must_change"]:
        raise HTTPException(403, "Changez d'abord votre mot de passe provisoire.")
    return account


# ------------------------------------------------------------------ côté médecin : créer / réinitialiser / retirer l'accès
@router.get("/patients/{pid}/access")
def access_status(pid: int, doc=Depends(current_doctor)):
    with db() as c:
        row = c.execute("SELECT username FROM patient_accounts WHERE patient_id = ?", (pid,)).fetchone()
    return dict(username=row["username"] if row else None)


@router.post("/patients/{pid}/access")
def create_access(pid: int, doc=Depends(current_doctor)):
    """Crée ou réinitialise l'accès. Le mot de passe provisoire n'est renvoyé qu'une fois."""
    password, salt = secrets.token_urlsafe(8), secrets.token_bytes(16)
    with db() as c:
        p = c.execute("SELECT code FROM live_patients WHERE id = ?", (pid,)).fetchone()
        if p is None:
            raise HTTPException(404, "Patient introuvable.")
        c.execute("DELETE FROM patient_accounts WHERE patient_id = ?", (pid,))      # ferme aussi ses sessions
        try:
            c.execute("INSERT INTO patient_accounts(patient_id, username, salt, pw_hash, must_change, created_at) VALUES (?,?,?,?,1,?)", (pid, p["code"], salt, _hash(password, salt), now()))
        except sqlite3.IntegrityError:
            raise HTTPException(409, "Un autre patient utilise déjà cet identifiant (majuscules ignorées).")
        log(c, doc["name"], "Accès patient créé ou réinitialisé", p["code"])
    return dict(username=p["code"], password=password)


@router.delete("/patients/{pid}/access")
def remove_access(pid: int, doc=Depends(current_doctor)):
    with db() as c:
        a = c.execute("SELECT username FROM patient_accounts WHERE patient_id = ?", (pid,)).fetchone()
        if a:
            c.execute("DELETE FROM patient_accounts WHERE patient_id = ?", (pid,))
            log(c, doc["name"], "Accès patient retiré", a["username"])
    return dict(ok=True)


# ------------------------------------------------------------------ côté patient
class Login(BaseModel):
    username: str = Field(max_length=40)
    password: str = Field(max_length=128)


class Change(BaseModel):
    current: str = Field(max_length=128)
    new: str = Field(min_length=8, max_length=128)


class Register(BaseModel):
    name: str = Field(min_length=2, max_length=80)
    username: str = Field(min_length=3, max_length=40, pattern=r"^[A-Za-z0-9_.-]+$")
    password: str = Field(min_length=8, max_length=128)


@router.post("/portal/register")
def register(body: Register, response: Response):
    """Nouvel utilisateur : crée toujours un NOUVEAU dossier (impossible de s'approprier un dossier existant)."""
    if not settings()["allow_register"]:
        raise HTTPException(403, "La création de compte est fermée : demandez un accès à votre médecin.")
    salt = secrets.token_bytes(16)
    with db() as c:
        c.execute("BEGIN IMMEDIATE")
        if c.execute("SELECT 1 FROM patients WHERE code = ? COLLATE NOCASE", (body.username,)).fetchone():
            raise HTTPException(409, "Cet identifiant est déjà utilisé.")
        pid = c.execute("INSERT INTO patients(code, name, created_at) VALUES (?,?,?)", (body.username, body.name.strip(), now())).lastrowid
        c.execute("INSERT INTO patient_accounts(patient_id, username, salt, pw_hash, must_change, created_at) VALUES (?,?,?,?,0,?)", (pid, body.username, salt, _hash(body.password, salt), now()))
        _open(response, c, pid)
    return dict(ok=True)


@router.post("/portal/login")
def login(body: Login, response: Response):
    name = body.username.strip()
    key = "patient:" + name.lower()
    count, until = FAILS.get(key, (0, 0))
    if until > time.time():
        raise HTTPException(429, "Trop de tentatives : réessayez dans une minute.")
    with db() as c:
        a = c.execute("SELECT * FROM patient_accounts WHERE username = ?", (name,)).fetchone()
        if a is None or not hmac.compare_digest(_hash(body.password, a["salt"]), a["pw_hash"]):
            FAILS[key] = (count + 1, time.time() + 60 if count + 1 >= 5 else 0)
            if count + 1 == 5:
                log(c, "Inconnu", "Connexion bloquée après 5 échecs", name, alert=True)
                c.commit()                     # l'erreur levée ci-dessous annulerait l'écriture
            raise HTTPException(401, "Identifiant ou mot de passe incorrect.")
        FAILS.pop(key, None)
        if not a["active"]:
            raise HTTPException(403, "Ce compte est désactivé. Contactez votre médecin.")
        if c.execute("SELECT 1 FROM live_patients WHERE id = ?", (a["patient_id"],)).fetchone() is None:
            raise HTTPException(403, "Votre dossier est archivé. Contactez votre médecin.")
        log(c, a["username"], "Connexion patient")
        _open(response, c, a["patient_id"])
    return dict(ok=True)


@router.post("/portal/logout")
def logout(request: Request, response: Response):
    token = request.cookies.get(COOKIE)
    if token:
        with db() as c:
            c.execute("DELETE FROM patient_sessions WHERE token_hash = ?", (_digest(token),))
    response.delete_cookie(COOKIE, path="/")
    return dict(ok=True)


@router.get("/portal/status")
def status(request: Request):
    try:
        a = current_patient(request)
    except HTTPException:
        return dict(user=None, register=settings()["allow_register"])
    with db() as c:
        name = c.execute("SELECT name FROM live_patients WHERE id = ?", (a["patient_id"],)).fetchone()["name"]
    return dict(user=dict(username=a["username"], name=name or a["username"], created_at=a["created_at"], must_change=bool(a["must_change"])))


@router.post("/portal/password")
def change_password(body: Change, response: Response, a=Depends(current_patient)):
    if not hmac.compare_digest(_hash(body.current, a["salt"]), a["pw_hash"]):
        raise HTTPException(400, "Mot de passe actuel incorrect.")
    if body.new == body.current:
        raise HTTPException(400, "Choisissez un mot de passe différent.")
    salt = secrets.token_bytes(16)
    with db() as c:
        c.execute("UPDATE patient_accounts SET salt=?, pw_hash=?, must_change=0 WHERE patient_id=?",
                  (salt, _hash(body.new, salt), a["patient_id"]))
        c.execute("DELETE FROM patient_sessions WHERE patient_id = ?", (a["patient_id"],))
        _open(response, c, a["patient_id"])
    return dict(ok=True)


@router.get("/portal/record")
def record(a=Depends(ready_patient)):
    with db() as c:
        p = c.execute("SELECT code, name, birth_year, diabetes, diabetes_since FROM live_patients WHERE id = ?", (a["patient_id"],)).fetchone()
        exams = c.execute("SELECT e.id, e.exam_date, e.eye, e.status, e.final_detected, e.final_grade, e.reviewed_at, d.name AS reviewed_by "
                          "FROM live_exams e LEFT JOIN doctors d ON d.id = e.reviewed_by WHERE e.patient_id = ? "
                          "ORDER BY e.exam_date DESC, e.id DESC", (a["patient_id"],)).fetchall()
    with db() as c:      # messages du médecin : commentaire de validation et commentaires de l'examen
        notes = c.execute("SELECT m.exam_id, m.text, m.created_at, d.name AS doctor FROM ("
                          "SELECT exam_id, doctor_id, comment AS text, created_at FROM reviews WHERE comment != '' "
                          "UNION ALL SELECT exam_id, doctor_id, text, created_at FROM comments) m "
                          "JOIN doctors d ON d.id = m.doctor_id JOIN live_exams e ON e.id = m.exam_id "
                          "WHERE e.patient_id = ? AND e.status != 'pending' ORDER BY m.created_at", (a["patient_id"],)).fetchall()
    exams = [dict(e, messages=[dict(n) for n in notes if n["exam_id"] == e["id"]]) for e in exams]
    return dict(patient=dict(p), clinic=settings()["clinic_name"], followup=patient_followup(a["patient_id"]), waiting=sum(e["status"] == "pending" for e in exams),
                exams=[dict(e, final_detected=bool(e["final_detected"])) for e in exams if e["status"] != "pending"])


@router.get("/portal/exams/{eid}/image")
def image(eid: int, a=Depends(ready_patient)):
    with db() as c:
        ok = c.execute("SELECT 1 FROM live_exams WHERE id = ? AND patient_id = ? AND status != 'pending'", (eid, a["patient_id"])).fetchone()
    found = list((FILES / str(eid)).glob("original.*")) if ok else []
    if not found:
        raise HTTPException(404, "Image introuvable.")
    return FileResponse(found[0], headers={"Cache-Control": "no-store"})


# ------------------------------------------------------------------ demandes du patient : envoyer une image, suivre son état, la retirer
@router.get("/portal/timeline")
def timeline(a=Depends(ready_patient)):
    with db() as c:
        rows = c.execute("SELECT * FROM live_exams WHERE patient_id = ? ORDER BY exam_date, id", (a["patient_id"],)).fetchall()
    out = []
    for r in rows:
        done = r["status"] != "pending"            # avant l'avis du médecin : aucun résultat, même estimé
        out.append(dict(id=r["id"], eye=r["eye"], exam_date=r["exam_date"], status=r["status"], mine=r["created_by"] is None,
                        final_detected=bool(r["final_detected"]) if done else None, final_grade=r["final_grade"] if done else None))
    return out


@router.post("/portal/timeline")
async def add_exam(file: UploadFile = File(...), eye: str = Form("Non précisé"), exam_date: str = Form(""), a=Depends(ready_patient)):
    exam = await create_exam(a["patient_id"], file, eye, exam_date, {"id": None})     # même analyse que côté médecin
    return dict(id=exam["id"])


@router.get("/portal/timeline/{eid}/image")
def timeline_image(eid: int, a=Depends(ready_patient)):
    with db() as c:
        ok = c.execute("SELECT 1 FROM live_exams WHERE id = ? AND patient_id = ?", (eid, a["patient_id"])).fetchone()
    found = list((FILES / str(eid)).glob("original.*")) if ok else []
    if not found:
        raise HTTPException(404, "Image introuvable.")
    return FileResponse(found[0], headers={"Cache-Control": "no-store"})


@router.post("/portal/timeline/{eid}/withdraw")
def withdraw_exam(eid: int, a=Depends(ready_patient)):
    """Le patient retire une image qu'il a envoyée, tant que le médecin n'a pas répondu. Elle est archivée, pas supprimée."""
    with db() as c:
        done = c.execute("UPDATE exams SET archived_at = ?, archived_by = 'Patient' WHERE id = ? AND patient_id = ? AND created_by IS NULL "
                         "AND status = 'pending' AND archived_at IS NULL", (now(), eid, a["patient_id"])).rowcount
    if not done:
        raise HTTPException(404, "Examen introuvable ou déjà validé.")
    return dict(ok=True)
