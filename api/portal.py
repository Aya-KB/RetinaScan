"""Espace patient : chaque patient a son compte et sa session, et ne voit que SON dossier.
L'accès est créé par le médecin. Il reçoit tout de suite le résultat de l'IA pour les images
qu'il envoie, puis demande s'il le veut la vérification du médecin. Un examen ajouté par le médecin reste masqué jusqu'à sa validation."""
import hashlib
import hmac
import json
import re
import secrets
import sqlite3
import time
from typing import Literal, Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, Response, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from api import insight
from api.followup import patient_followup
from api.clinic import FAILS, FILES, ONLINE, VIEWED, _hash, create_exam, current_doctor, db, log, next_code, now, schema, settings, signed

router = APIRouter(prefix="/api")
GMAIL = re.compile(r"[a-z0-9](\.?[a-z0-9_+-])*@gmail\.com")      # forme de l'identifiant choisi par un patient ; l'adresse elle-même n'est pas vérifiée
COOKIE = "pfa_patient"
VISIBLE = "(status != 'pending' OR created_by IS NULL)"      # résultat connu du patient : avis du médecin, ou image envoyée par le patient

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
    response.set_cookie(COOKIE, token, max_age=hours * 3600, httponly=True, secure=ONLINE, samesite="lax", path="/")


def current_patient(request: Request):
    token = request.cookies.get(COOKIE)
    row = None
    if token:
        with db() as c:
            row = c.execute("SELECT a.*, p.consent_at, p.doctor_id FROM patient_sessions s JOIN patient_accounts a ON a.patient_id = s.patient_id "
                            "JOIN live_patients p ON p.id = a.patient_id WHERE s.token_hash = ? AND s.expires_at > ? AND a.active = 1", (_digest(token), time.time())).fetchone()
    if row is None:
        raise HTTPException(401, "Connexion requise.")
    return row


def ready_patient(account=Depends(current_patient)):
    if account["must_change"]:
        raise HTTPException(403, "Changez d'abord votre mot de passe provisoire.")
    if not account["consent_at"]:
        raise HTTPException(403, "Donnez d'abord votre accord pour l'utilisation de vos données.")
    return account


# ------------------------------------------------------------------ côté médecin : créer / réinitialiser / retirer l'accès
@router.get("/patients/{pid}/access")
def access_status(pid: int, doc=Depends(current_doctor)):
    with db(doc) as c:
        row = c.execute("SELECT username FROM patient_accounts WHERE patient_id = ? AND patient_id IN (SELECT id FROM live_patients)", (pid,)).fetchone()
    return dict(username=row["username"] if row else None)


@router.post("/patients/{pid}/access")
def create_access(pid: int, doc=Depends(current_doctor)):
    """Crée ou réinitialise l'accès. Le mot de passe provisoire n'est renvoyé qu'une fois."""
    password, salt = secrets.token_urlsafe(8), secrets.token_bytes(16)
    with db(doc) as c:
        p = c.execute("SELECT code FROM live_patients WHERE id = ?", (pid,)).fetchone()
        if p is None:
            raise HTTPException(404, "Patient introuvable.")
        old = c.execute("SELECT username FROM patient_accounts WHERE patient_id = ?", (pid,)).fetchone()
        username = old["username"] if old and "@" in old["username"] else p["code"]      # le patient garde l'adresse qu'il a choisie
        c.execute("DELETE FROM patient_accounts WHERE patient_id = ?", (pid,))      # ferme aussi ses sessions
        try:
            c.execute("INSERT INTO patient_accounts(patient_id, username, salt, pw_hash, must_change, created_at) VALUES (?,?,?,?,1,?)", (pid, username, salt, _hash(password, salt), now()))
        except sqlite3.IntegrityError:
            raise HTTPException(409, "Un autre patient utilise déjà cet identifiant (majuscules ignorées).")
        log(c, doc["name"], "Accès patient créé ou réinitialisé", p["code"])
    return dict(username=username, password=password)


@router.delete("/patients/{pid}/access")
def remove_access(pid: int, doc=Depends(current_doctor)):
    with db(doc) as c:
        a = c.execute("SELECT username FROM patient_accounts WHERE patient_id = ? AND patient_id IN (SELECT id FROM live_patients)", (pid,)).fetchone()
        if a:
            c.execute("DELETE FROM patient_accounts WHERE patient_id = ?", (pid,))
            log(c, doc["name"], "Accès patient retiré", a["username"])
    return dict(ok=True)


# ------------------------------------------------------------------ côté patient
class Login(BaseModel):
    username: str = Field(max_length=80)
    password: str = Field(max_length=128)


class Change(BaseModel):
    current: str = Field(max_length=128)
    new: str = Field(min_length=8, max_length=128)


class Health(BaseModel):
    """Déclaré par le patient, à l'inscription ou dans son profil."""
    birth_year: Optional[int] = Field(default=None, ge=1900, le=2100)
    diabetes: Optional[Literal["Type 1", "Type 2", "Gestationnel", "Autre"]] = None
    diabetes_since: Optional[int] = Field(default=None, ge=1920, le=2100)


def check_health(birth, since):
    if max(birth or 0, since or 0) > int(now()[:4]):
        raise HTTPException(400, "L'année ne peut pas être dans le futur.")
    if birth and since and since < birth:
        raise HTTPException(400, "L'année du diabète ne peut pas être avant l'année de naissance.")


class Register(Health):
    name: str = Field(min_length=2, max_length=80)
    username: str = Field(max_length=80)
    password: str = Field(min_length=8, max_length=128)


@router.post("/portal/register")
def register(body: Register, response: Response):
    """Nouvel utilisateur : crée toujours un NOUVEAU dossier (impossible de s'approprier un dossier existant)."""
    if not settings()["allow_register"]:
        raise HTTPException(403, "La création de compte est fermée : demandez un accès à votre médecin.")
    salt, email = secrets.token_bytes(16), body.username.strip().lower()
    if not GMAIL.fullmatch(email):
        raise HTTPException(400, "L'identifiant doit être une adresse Gmail, par exemple nom@gmail.com.")
    check_health(body.birth_year, body.diabetes_since)
    with db() as c:
        c.execute("BEGIN IMMEDIATE")
        if c.execute("SELECT 1 FROM patient_accounts WHERE username = ?", (email,)).fetchone():
            raise HTTPException(409, "Cet identifiant est déjà utilisé.")
        code = next_code(c)      # numéro de dossier : l'adresse e-mail n'apparaît pas sur les comptes rendus
        pid = c.execute("INSERT INTO patients(code, name, birth_year, diabetes, diabetes_since, created_at) VALUES (?,?,?,?,?,?)",
                        (code, body.name.strip(), body.birth_year, body.diabetes, body.diabetes_since, now())).lastrowid
        c.execute("INSERT INTO patient_accounts(patient_id, username, salt, pw_hash, must_change, created_at) VALUES (?,?,?,?,0,?)", (pid, email, salt, _hash(body.password, salt), now()))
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
        name, mine = c.execute("SELECT name FROM live_patients WHERE id = ?", (a["patient_id"],)).fetchone()["name"], _my_doctor(c, a["doctor_id"])
        choice = bool(c.execute(f"SELECT 1 FROM doctors WHERE {OPEN}").fetchone())
    return dict(user=dict(consent_at=a["consent_at"], doctor=mine, choose=mine is None and choice, username=a["username"], name=name or a["username"], created_at=a["created_at"], must_change=bool(a["must_change"])))


# ------------------------------------------------------------------ accord du patient, choix du médecin, consultations du dossier
OPEN = "active = 1 AND pending = 0 AND is_admin = 0"      # médecins qui peuvent suivre un patient


def _my_doctor(c, did):
    """Médecin du patient ; None s'il n'en a pas, ou si le compte de ce médecin est fermé."""
    r = c.execute(f"SELECT id, name, specialty, workplace, city FROM doctors WHERE id = ? AND {OPEN}", (did,)).fetchone()
    return dict(r) if r else None


def set_doctor(c, pid, did, actor):
    """Le nouveau médecin voit le dossier, l'ancien ne le voit plus."""
    new = _my_doctor(c, did)
    if new is None:
        raise HTTPException(400, "Choisissez un médecin de la liste.")
    p = c.execute("SELECT code, doctor_id FROM live_patients WHERE id = ?", (pid,)).fetchone()
    if p is None:
        raise HTTPException(404, "Patient introuvable.")
    if p["doctor_id"] != did:
        c.execute("UPDATE patients SET doctor_id = ? WHERE id = ?", (did, pid))
        c.execute("UPDATE appointments SET state = 'cancelled', answer = 'Changement de médecin', answered_at = ? WHERE patient_id = ? AND state IN ('asked', 'confirmed') AND at > ?",
                  (now(), pid, now()))      # rendez-vous pris avec l'ancien médecin
        log(c, actor, "Médecin du patient choisi", f"{p['code']} : {new['name']}")
    return new


@router.get("/portal/doctors")
def doctors(a=Depends(current_patient)):
    with db() as c:
        return [dict(r) for r in c.execute(f"SELECT id, name, specialty, workplace, city FROM doctors WHERE {OPEN} ORDER BY name")]


class Consent(BaseModel):
    accept: bool
    doctor_id: Optional[int] = None


@router.post("/portal/consent")
def consent(body: Consent, a=Depends(current_patient)):
    """Accord du patient, demandé avant toute analyse. Il peut le retirer : plus rien n'est ajouté, le dossier médical reste conservé."""
    with db() as c:
        if body.accept:
            if body.doctor_id is not None:
                set_doctor(c, a["patient_id"], body.doctor_id, a["username"])
            elif _my_doctor(c, a["doctor_id"]) is None and c.execute(f"SELECT 1 FROM doctors WHERE {OPEN}").fetchone():
                raise HTTPException(400, "Choisissez votre médecin.")
        if body.accept != bool(a["consent_at"]):
            c.execute("UPDATE patients SET consent_at = ? WHERE id = ?", (now() if body.accept else None, a["patient_id"]))
            log(c, a["username"], "Accord du patient donné" if body.accept else "Accord du patient retiré", a["username"])
    return dict(ok=True)


class DoctorChoice(BaseModel):
    doctor_id: int


@router.post("/portal/doctor")
def choose_doctor(body: DoctorChoice, a=Depends(ready_patient)):
    with db() as c:
        return set_doctor(c, a["patient_id"], body.doctor_id, a["username"])


@router.get("/portal/views")
def views(a=Depends(ready_patient)):
    """Qui a ouvert le dossier, et quand."""
    with db() as c:
        return [dict(r) for r in c.execute("SELECT actor AS doctor, at FROM journal WHERE action = ? AND patient_id = ? ORDER BY id DESC LIMIT 20", (VIEWED, a["patient_id"]))]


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
    with db() as c:
        from api.appointments import next_visit      # import tardif : ce module dépend du nôtre
        visit = next_visit(c, a["patient_id"])
    return dict(patient=dict(p), visit=visit, clinic=settings()["clinic_name"], followup=patient_followup(a["patient_id"]), waiting=sum(e["status"] == "pending" for e in exams),
                exams=[dict(e, final_detected=bool(e["final_detected"])) for e in exams if e["status"] != "pending"])


@router.get("/portal/exams/{eid}/image")
def image(eid: int, a=Depends(ready_patient)):
    with db() as c:
        ok = c.execute("SELECT 1 FROM live_exams WHERE id = ? AND patient_id = ? AND status != 'pending'", (eid, a["patient_id"])).fetchone()
    found = list((FILES / str(eid)).glob("original.*")) if ok else []
    if not found:
        raise HTTPException(404, "Image introuvable.")
    return FileResponse(found[0], headers={"Cache-Control": "no-store"})


# ------------------------------------------------------------------ images du patient : résultat de l'IA, vérification par le médecin, retrait
@router.get("/portal/timeline")
def timeline(a=Depends(ready_patient)):
    with db() as c:
        rows = c.execute("SELECT * FROM live_exams WHERE patient_id = ? ORDER BY exam_date, id", (a["patient_id"],)).fetchall()
    out = []
    for r in rows:
        done, mine = r["status"] != "pending", r["created_by"] is None
        x = dict(id=r["id"], eye=r["eye"], exam_date=r["exam_date"], status=r["status"], mine=mine, asked=not done and not r["ai_only"],
                 final_detected=bool(r["final_detected"]) if done else None, final_grade=r["final_grade"] if done else None)
        if mine and not done:                      # résultat de l'IA, présenté comme non vérifié
            ai = json.loads(r["ai_json"])
            x.update(ai_detected=bool(r["ai_detected"]), ai_grade=r["ai_grade"], ai_discordant=bool(r["ai_discordant"]),
                     unsure=insight.uncertainty(ai)["level"] == "élevée", bad_photo=bool((ai.get("quality") or {}).get("warnings")))
        out.append(x)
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


@router.get("/portal/exams/{eid}/report")
def report_data(eid: int, a=Depends(ready_patient)):
    """Fiabilité de l'analyse pour le compte rendu, si le patient connaît le résultat. Les scores restent côté médecin."""
    with db() as c:
        r = c.execute(f"SELECT ai_json, status, signature_id, stamp_id FROM live_exams WHERE id = ? AND patient_id = ? AND {VISIBLE}", (eid, a["patient_id"])).fetchone()
        if r is None:
            raise HTTPException(404, "Examen introuvable.")
        marks = signed(c, r)
    ai = json.loads(r["ai_json"])
    return dict(ai=dict(quality=ai.get("quality")), uncertainty=dict(level=insight.uncertainty(ai)["level"]), **marks)


class Ask(BaseModel):
    on: bool = True


@router.post("/portal/timeline/{eid}/ask")
def ask_doctor(eid: int, body: Ask, a=Depends(ready_patient)):
    """Le patient demande la vérification du médecin, ou annule sa demande tant que le médecin n'a pas répondu."""
    with db() as c:
        if body.on and _my_doctor(c, a["doctor_id"]) is None:
            raise HTTPException(409, "Choisissez d'abord votre médecin.")
        done = c.execute("UPDATE exams SET ai_only = ?, asked_at = ? WHERE id = ? AND patient_id = ? AND created_by IS NULL AND status = 'pending' AND archived_at IS NULL AND ai_only != ?",
                         (int(not body.on), now() if body.on else None, eid, a["patient_id"], int(not body.on))).rowcount
        if not done:
            raise HTTPException(409, "Cet examen est déjà vérifié, ou la demande est déjà enregistrée.")
        log(c, a["username"], "Vérification demandée au médecin" if body.on else "Demande de vérification annulée", f"Examen n° {eid}")
    return dict(ok=True)


@router.post("/portal/timeline/{eid}/withdraw")
def withdraw_exam(eid: int, a=Depends(ready_patient)):
    """Le patient retire une image qu'il a envoyée, tant que le médecin n'a pas répondu. Elle est archivée, pas supprimée."""
    with db() as c:
        done = c.execute("UPDATE exams SET archived_at = ?, archived_by = 'Patient' WHERE id = ? AND patient_id = ? AND created_by IS NULL "
                         "AND status = 'pending' AND archived_at IS NULL", (now(), eid, a["patient_id"])).rowcount
    if not done:
        raise HTTPException(404, "Examen introuvable ou déjà validé.")
    return dict(ok=True)
