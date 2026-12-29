"""Espace médecin : comptes, patients, examens, validation/correction des résultats IA, commentaires,
historique par patient et localisation de zones. Données stockées LOCALEMENT (SQLite + fichiers) dans
outputs/clinic (variable PFA_CLINIC_DIR pour changer de dossier). Prototype : à ne pas exposer sur un réseau."""
import base64
import datetime as dt
import hashlib
import hmac
import json
import os
import re
import secrets
import shutil
import sqlite3
import time
import unicodedata
from contextlib import contextmanager
from pathlib import Path
from typing import Literal, Optional

import cv2
import numpy as np
from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, Response, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from api import insight
from api import lesions as L
from api.images import read_image
from api.proof import check_order, clean, read_proof

ONLINE = os.getenv("PFA_ONLINE") == "1"      # application ouverte sur Internet (mettre_en_ligne.ps1) : cookies réservés au HTTPS
BASE = Path(os.getenv("PFA_CLINIC_DIR", Path(__file__).resolve().parents[1] / "outputs" / "clinic"))
FILES, DB = BASE / "files", BASE / "clinic.db"
PROOFS = FILES / "proofs"      # justificatifs des médecins, lus par l'administrateur seulement
COOKIES, SESSION_HOURS = dict(doctor="pfa_session", admin="pfa_admin"), 8      # deux sessions indépendantes
EYES = ("Non précisé", "Œil droit", "Œil gauche")
router = APIRouter(prefix="/api")

SCHEMA = """
CREATE TABLE IF NOT EXISTS doctors(id INTEGER PRIMARY KEY, username TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
  salt BLOB NOT NULL, pw_hash TEXT NOT NULL, is_admin INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS account_requests(token_hash TEXT PRIMARY KEY, doctor_id INTEGER NOT NULL, name TEXT NOT NULL, is_admin INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending', created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY, doctor_id INTEGER NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
  expires_at REAL NOT NULL);
CREATE TABLE IF NOT EXISTS patients(id INTEGER PRIMARY KEY, code TEXT UNIQUE NOT NULL, name TEXT, birth_year INTEGER, diabetes TEXT,
  created_by INTEGER REFERENCES doctors(id), created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS exams(id INTEGER PRIMARY KEY, patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  eye TEXT NOT NULL, exam_date TEXT NOT NULL, created_at TEXT NOT NULL, created_by INTEGER REFERENCES doctors(id),
  ai_detected INTEGER NOT NULL, ai_probability REAL NOT NULL, ai_grade INTEGER, ai_discordant INTEGER NOT NULL DEFAULT 0,
  ai_json TEXT NOT NULL, lesions_json TEXT, status TEXT NOT NULL DEFAULT 'pending',
  final_detected INTEGER, final_grade INTEGER, reviewed_by INTEGER REFERENCES doctors(id), reviewed_at TEXT);
CREATE TABLE IF NOT EXISTS reviews(id INTEGER PRIMARY KEY, exam_id INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  doctor_id INTEGER NOT NULL REFERENCES doctors(id), action TEXT NOT NULL, final_detected INTEGER NOT NULL, final_grade INTEGER,
  comment TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS comments(id INTEGER PRIMARY KEY, exam_id INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  doctor_id INTEGER NOT NULL REFERENCES doctors(id), text TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS journal(id INTEGER PRIMARY KEY, at TEXT NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, detail TEXT);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS measures(id INTEGER PRIMARY KEY, patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  day TEXT NOT NULL, hba1c REAL, glycemia REAL, systolic INTEGER, diastolic INTEGER, by_patient INTEGER NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS notifications(id INTEGER PRIMARY KEY, patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, detail TEXT, created_at TEXT NOT NULL, read_at TEXT);
CREATE TABLE IF NOT EXISTS signatures(id INTEGER PRIMARY KEY, doctor_id INTEGER NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, png BLOB NOT NULL, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS alert_acks(key TEXT PRIMARY KEY, doctor TEXT NOT NULL, at TEXT NOT NULL);
-- un dossier n'est jamais supprimé, il est archivé : toute l'application lit ces vues, sauf l'écran des archives
CREATE VIEW IF NOT EXISTS live_patients AS SELECT * FROM patients WHERE archived_at IS NULL;
CREATE VIEW IF NOT EXISTS live_exams AS SELECT * FROM exams WHERE archived_at IS NULL AND patient_id IN (SELECT id FROM live_patients);
"""


@contextmanager
def db(doc=None):
    """doc : médecin connecté. Les vues live_patients et live_exams ne contiennent alors que SES patients, dans toutes les requêtes."""
    BASE.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(DB, timeout=10)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys = ON")
    if doc is not None and doc["id"] is not None and not doc["is_admin"]:      # une vue temporaire passe avant celle du même nom
        con.execute(f"CREATE TEMP VIEW live_patients AS SELECT * FROM main.patients WHERE archived_at IS NULL AND doctor_id = {int(doc['id'])}")
        con.execute("CREATE TEMP VIEW live_exams AS SELECT * FROM main.exams WHERE archived_at IS NULL AND patient_id IN (SELECT id FROM temp.live_patients)")
    try:
        yield con
        con.commit()
    finally:
        con.close()


SCHEMAS = []


def schema(sql, columns=()):
    """Déclare des tables et des colonnes ajoutées après coup ; rejoué après une restauration d'une ancienne sauvegarde."""
    SCHEMAS.append((sql, columns))
    apply_schemas([(sql, columns)])


def apply_schemas(items=None):
    with db() as c:
        for sql, columns in items or SCHEMAS:
            c.executescript(sql)
            for table, name, kind in columns:
                if name not in {r["name"] for r in c.execute(f"PRAGMA table_info({table})")}:
                    c.execute(f"ALTER TABLE {table} ADD COLUMN {name} {kind}")


schema(SCHEMA, (("doctors", "active", "INTEGER NOT NULL DEFAULT 1"), ("doctors", "must_change", "INTEGER NOT NULL DEFAULT 0"),
                ("doctors", "last_login", "TEXT"), ("doctors", "pending", "INTEGER NOT NULL DEFAULT 0"), ("patients", "diabetes_since", "INTEGER"),
                ("patients", "archived_at", "TEXT"), ("patients", "archived_by", "TEXT"), ("exams", "archived_at", "TEXT"), ("exams", "archived_by", "TEXT"),
                ("exams", "ai_only", "INTEGER NOT NULL DEFAULT 0"), ("exams", "asked_at", "TEXT"),      # image du patient : 1 tant qu'il ne demande pas la vérification du médecin
                *[("doctors", k, "TEXT") for k in ("specialty", "order_number", "workplace", "city", "contact", "proof", "verified_at", "verified_by")],
                ("account_requests", "reason", "TEXT"), ("journal", "alert", "INTEGER NOT NULL DEFAULT 0"), ("journal", "patient_id", "INTEGER"),
                ("journal", "role", "TEXT"), ("journal", "person", "INTEGER"),      # auteur : patient, doctor ou admin, et son numéro
               
                ("patients", "doctor_id", "INTEGER REFERENCES doctors(id)"),      # médecin qui suit le patient : le seul à voir son dossier
                ("doctors", "closed_at", "TEXT"),      # compte supprimé dont le nom reste sur des comptes rendus signés
                ("exams", "signature_id", "INTEGER"), ("exams", "stamp_id", "INTEGER"),      # images présentes au moment de la signature
                ("patients", "consent_at", "TEXT")))
# dossiers créés avant ce lien : au médecin qui les a créés, sinon au dernier qui a relu un examen ; les autres attendent le choix du patient
# une seule fois par base : ensuite, un patient sans médecin (compte du médecin supprimé) choisit lui-même le suivant
schema("""UPDATE patients SET doctor_id = COALESCE((SELECT id FROM doctors WHERE id = patients.created_by AND is_admin = 0),
  (SELECT reviewed_by FROM exams WHERE patient_id = patients.id AND reviewed_by IS NOT NULL ORDER BY reviewed_at DESC LIMIT 1))
  WHERE doctor_id IS NULL AND NOT EXISTS (SELECT 1 FROM settings WHERE key = 'doctor_link');
INSERT OR IGNORE INTO settings VALUES ('doctor_link', 'true');""")
# comptes créés quand le nom servait d'identifiant : une adresse écrite à la place du nom devient l'identifiant, et le nom en est tiré (« Salma »)
schema("""UPDATE doctors SET username = lower(name), name = upper(substr(name, 1, 1)) || substr(name, 2, instr(name, '@') - 2)
  WHERE closed_at IS NULL AND name LIKE '__%@gmail.com' AND NOT EXISTS (SELECT 1 FROM doctors o WHERE o.closed_at IS NULL AND lower(o.name) = lower(substr(doctors.name, 1, instr(doctors.name, '@') - 1)));""")


def now():
    return dt.datetime.now().isoformat(timespec="seconds")


def log(c, actor, action, detail=None, alert=False):
    """Journal d'activité lu par l'administrateur (alert : à signaler). Ne jamais y écrire de résultat médical ni de mot de passe."""
    c.execute("INSERT INTO journal(at, actor, action, detail, alert) VALUES (?,?,?,?,?)", (now(), actor, action, detail, int(alert)))
    c.execute(f"UPDATE journal SET {AUTHOR} WHERE id = last_insert_rowid()")


# L'auteur est retrouvé par son nom (médecin, admin), son identifiant ou son numéro de dossier (patient) ; rien pour « Système » et « Inconnu »
AUTHOR = """(role, person) = (SELECT role, id FROM (
  SELECT CASE WHEN is_admin = 1 THEN 'admin' ELSE 'doctor' END AS role, id, closed_at IS NOT NULL AS old FROM doctors WHERE name = journal.actor
  UNION ALL SELECT 'patient', patient_id, 0 FROM patient_accounts WHERE username = journal.actor
  UNION ALL SELECT 'patient', id, 1 FROM patients WHERE code = journal.actor) ORDER BY old LIMIT 1)"""
VIEWED = "Dossier consulté"
CHAT = ("Conversation commencée", "Conversation supprimée", "Réponse de l'assistant aimée", "Réponse de l'assistant pas aimée")


def log_view(c, doc, pid):
    """Note qui ouvre un dossier, une fois par heure au plus pour un même médecin et un même patient. Le patient peut lire ces lignes."""
    since = (dt.datetime.now() - dt.timedelta(hours=1)).isoformat(timespec="seconds")
    if not c.execute("SELECT 1 FROM journal WHERE action = ? AND patient_id = ? AND actor = ? AND at > ?", (VIEWED, pid, doc["name"], since)).fetchone():
        c.execute("INSERT INTO journal(at, actor, action, detail, patient_id, role, person) SELECT ?, ?, ?, code, id, ?, ? FROM patients WHERE id = ?",
                  (now(), doc["name"], VIEWED, "admin" if doc["is_admin"] else "doctor", doc["id"], pid))


SETTINGS = dict(clinic_name="", session_hours=SESSION_HOURS, allow_register=True, llm_model="")


def settings():
    with db() as c:
        saved = {r["key"]: json.loads(r["value"]) for r in c.execute("SELECT * FROM settings")}
    return {k: saved.get(k, v) for k, v in SETTINGS.items()}


def notify(c, pid, kind, detail=None):
    """Notification dans l'espace patient. Le texte est écrit par l'interface, dans la langue du patient."""
    c.execute("INSERT INTO notifications(patient_id, kind, detail, created_at) VALUES (?,?,?,?)", (pid, kind, detail, now()))


# ----------------------------------------------------------------------------- authentification
def _hash(password, salt):
    return hashlib.pbkdf2_hmac("sha256", password.encode(), salt, 200_000).hex()


GMAIL = re.compile(r"[a-z0-9](\.?[a-z0-9_+-])*@gmail\.com")      # forme de l'identifiant choisi à l'inscription ; l'adresse elle-même n'est pas vérifiée


def login_of(row):
    """Identifiant d'un médecin ou de l'administrateur ; None pour un ancien compte, qui se connecte avec son nom."""
    return row["username"] if "@" in row["username"] else None


def _public(row):
    return dict(id=row["id"], name=row["name"], username=login_of(row), is_admin=bool(row["is_admin"]), must_change=bool(row["must_change"]), created_at=row["created_at"],
                specialty=row["specialty"], order_number=row["order_number"], workplace=row["workplace"], city=row["city"],
                contact=row["contact"], verified=bool(row["verified_at"]))


Space = Literal["doctor", "admin"]      # un compte appartient à UN seul espace : médecin (is_admin = 0) ou admin (is_admin = 1)


def session_user(request: Request, space: Space = "doctor"):
    token = request.cookies.get(COOKIES[space])
    if not token:
        raise HTTPException(401, "Connexion requise.")
    with db() as c:
        row = c.execute("SELECT d.* FROM sessions s JOIN doctors d ON d.id = s.doctor_id WHERE s.token_hash = ? AND s.expires_at > ? AND d.active = 1 AND d.is_admin = ?",
                        (hashlib.sha256(token.encode()).hexdigest(), time.time(), int(space == "admin"))).fetchone()
    if row is None:
        raise HTTPException(401, "Session expirée : reconnectez-vous.")
    return row


def _ready(row):
    if row["must_change"]:
        raise HTTPException(403, "Changez d'abord votre mot de passe provisoire.")
    return row


def current_doctor(request: Request):
    return _ready(session_user(request, "doctor"))


def current_admin(request: Request):
    return _ready(session_user(request, "admin"))


def _open_session(response: Response, row):
    token, hours = secrets.token_urlsafe(32), settings()["session_hours"]
    with db() as c:
        c.execute("DELETE FROM sessions WHERE expires_at < ?", (time.time(),))
        c.execute("UPDATE doctors SET last_login = ? WHERE id = ?", (now(), row["id"]))
        c.execute("INSERT INTO sessions VALUES (?, ?, ?)", (hashlib.sha256(token.encode()).hexdigest(), row["id"], time.time() + hours * 3600))
    response.set_cookie(COOKIES["admin" if row["is_admin"] else "doctor"], token, max_age=hours * 3600, httponly=True, secure=ONLINE, samesite="lax", path="/")


class SetupIn(BaseModel):
    name: str = Field(min_length=2, max_length=80)
    username: str = Field(default="", max_length=80)
    password: str = Field(min_length=8, max_length=128)


class LoginIn(BaseModel):
    name: str = Field(max_length=80)      # identifiant, ou nom
    password: str = Field(max_length=128)


class PasswordIn(BaseModel):
    current: str = Field(max_length=128)
    new: str = Field(min_length=8, max_length=128)


FAILS = {}      # nom -> (échecs consécutifs, verrouillé jusqu'à)


def name_key(name):
    """Nom comparable : sans « Dr », majuscules, accents ni espaces en trop. « Dr. Émilie Roy » et « emilie roy » se valent."""
    s = "".join(ch for ch in unicodedata.normalize("NFKD", name) if not unicodedata.combining(ch))
    return re.sub(r"^dr(\.\s*|\s+)", "", " ".join(s.casefold().split()))


def _by_name(c, name):
    """Comptes qui ont ce nom ou cet identifiant. La création interdit les doublons."""
    k = name_key(name)
    return [r for r in c.execute("SELECT * FROM doctors WHERE closed_at IS NULL ORDER BY id").fetchall() if k in (name_key(r["name"]), name_key(r["username"]))]


def check_name(name):
    if len(name_key(name)) < 2 or "@" in name:
        raise HTTPException(400, "Indiquez un nom complet.")


def new_username(c, username, did=None):
    """Identifiant contrôlé : une adresse Gmail, libre."""
    new = username.strip().lower()
    if not GMAIL.fullmatch(new):
        raise HTTPException(400, "L'identifiant doit être une adresse Gmail, par exemple nom@gmail.com.")
    if any(r["id"] != did for r in _by_name(c, new)):
        raise HTTPException(409, "Cet identifiant est déjà utilisé.")
    return new


def _create_doctor(c, body: SetupIn, admin: bool):
    salt, name = secrets.token_bytes(16), " ".join(body.name.split())
    check_name(name)
    username = new_username(c, body.username)
    if _by_name(c, name):
        raise HTTPException(409, "Un compte porte déjà ce nom : ajoutez le prénom.")
    try:
        cur = c.execute("INSERT INTO doctors(username, name, salt, pw_hash, is_admin, created_at) VALUES (?,?,?,?,?,?)",
                        (username, name, salt, _hash(body.password, salt), int(admin), now()))
    except sqlite3.IntegrityError:
        raise HTTPException(409, "Cet identifiant est déjà utilisé.")
    return c.execute("SELECT * FROM doctors WHERE id = ?", (cur.lastrowid,)).fetchone()


def save_pro(c, did, pro):
    c.execute("UPDATE doctors SET specialty = :specialty, order_number = :order_number, workplace = :workplace, city = :city, contact = :contact WHERE id = :id", dict(pro, id=did))


REQUEST_COOKIES, REQUEST_DAYS = dict(doctor="pfa_request", admin="pfa_request_admin"), 30


def _request_key(request: Request, space):
    return hashlib.sha256(request.cookies.get(REQUEST_COOKIES[space], "").encode()).hexdigest()


def close_request(c, did, state, reason=None):
    """Réponse de l'administrateur, lue par le navigateur qui a fait la demande."""
    c.execute("UPDATE account_requests SET state = ?, reason = ? WHERE doctor_id = ? AND state = 'pending'", (state, reason, did))


@router.get("/auth/status")
def auth_status(request: Request, space: Space = "doctor"):
    """first : aucun compte, il faut créer l'administrateur. has_accounts : il existe un compte pour cet espace.
    request : suite donnée à la demande de compte faite depuis ce navigateur (pending, accepted, refused)."""
    with db() as c:
        n = dict(c.execute("SELECT is_admin, COUNT(*) FROM doctors WHERE closed_at IS NULL GROUP BY is_admin").fetchall())
        req = c.execute("SELECT name, state, reason FROM account_requests WHERE token_hash = ? AND is_admin = ?", (_request_key(request, space), int(space == "admin"))).fetchone()
    try:
        user = _public(session_user(request, space))
    except HTTPException:
        user = None
    return dict(first=not n, has_accounts=int(space == "admin") in n, user=user, request=dict(req) if req else None)


@router.post("/auth/setup")
def auth_setup(body: SetupIn, response: Response):
    """Création du seul compte administrateur, au premier lancement. Refusée dès qu'un compte existe."""
    with db() as c:
        c.execute("BEGIN IMMEDIATE")      # deux créations simultanées ne donnent pas deux administrateurs
        if c.execute("SELECT COUNT(*) FROM doctors").fetchone()[0] > 0:
            raise HTTPException(403, "Un compte existe déjà : connectez-vous.")
        row = _create_doctor(c, body, True)
        log(c, row["name"], "Compte administrateur créé", row["name"])
    _open_session(response, row)
    return _public(row)


@router.post("/auth/register")
def auth_register(response: Response, space: Space = "doctor", name: str = Form(..., min_length=2, max_length=80), username: str = Form("", max_length=80), password: str = Form(..., min_length=8, max_length=128),
                  specialty: str = Form(""), order_number: str = Form(""), workplace: str = Form(""), city: str = Form(""), contact: str = Form(""),
                  proof: Optional[UploadFile] = File(None)):
    """Demande de compte depuis l'écran de connexion. Le compte reste fermé tant qu'un administrateur ne l'a pas accepté.
    Un médecin doit prouver sa qualité : informations professionnelles et justificatif obligatoires."""
    pro, stored = None, None
    if space == "doctor":
        pro = clean(specialty, order_number, workplace, city, contact)
        if proof is None:
            raise HTTPException(400, "Ajoutez un justificatif : carte professionnelle, diplôme ou attestation de l'Ordre.")
        stored = read_proof(proof)
    with db() as c:
        if c.execute("SELECT COUNT(*) FROM doctors").fetchone()[0] == 0:
            raise HTTPException(403, "Créez d'abord le compte administrateur dans l'espace admin.")
        if space == "admin":
            raise HTTPException(403, "L'application a déjà son administrateur : il ne peut y en avoir qu'un seul.")
        if c.execute("SELECT COUNT(*) FROM doctors WHERE pending = 1").fetchone()[0] >= 20:
            raise HTTPException(429, "Trop de demandes en attente : contactez l'administrateur.")
        check_order(c, pro["order_number"])
        row = _create_doctor(c, SetupIn(name=name, username=username, password=password), False)
        c.execute("UPDATE doctors SET active = 0, pending = 1 WHERE id = ?", (row["id"],))
        save_pro(c, row["id"], pro)
        PROOFS.mkdir(parents=True, exist_ok=True)
        (PROOFS / stored[0]).write_bytes(stored[1])
        c.execute("UPDATE doctors SET proof = ? WHERE id = ?", (stored[0], row["id"]))
        log(c, row["name"], "Demande de compte médecin", row["name"], alert=True)
        token = secrets.token_urlsafe(32)      # seul ce navigateur peut lire la réponse : elle n'est pas consultable par nom
        c.execute("DELETE FROM account_requests WHERE created_at < ?", ((dt.datetime.now() - dt.timedelta(days=REQUEST_DAYS)).isoformat(),))
        c.execute("INSERT INTO account_requests(token_hash, doctor_id, name, is_admin, created_at) VALUES (?,?,?,?,?)",
                  (hashlib.sha256(token.encode()).hexdigest(), row["id"], row["name"], row["is_admin"], now()))
    response.set_cookie(REQUEST_COOKIES[space], token, max_age=REQUEST_DAYS * 86400, httponly=True, secure=ONLINE, samesite="lax", path="/")
    return dict(pending=True)


@router.delete("/auth/request")
def forget_request(request: Request, response: Response, space: Space = "doctor"):
    """Efface le message de suivi une fois la réponse lue. Une demande en attente reste chez l'administrateur."""
    with db() as c:
        c.execute("DELETE FROM account_requests WHERE token_hash = ? AND state != 'pending'", (_request_key(request, space),))
    response.delete_cookie(REQUEST_COOKIES[space], path="/")
    return dict(ok=True)


@router.post("/auth/login")
def auth_login(body: LoginIn, request: Request, response: Response, space: Space = "doctor"):
    key = name_key(body.name)
    count, until = FAILS.get(key, (0, 0))
    if until > time.time():
        raise HTTPException(429, "Trop de tentatives : réessayez dans une minute.")
    with db() as c:
        rows = _by_name(c, body.name)
    row = next((r for r in rows if hmac.compare_digest(_hash(body.password, r["salt"]), r["pw_hash"])), None)
    if row is None:
        count += 1
        FAILS[key] = (count, time.time() + 60 if count >= 5 else 0)
        if count == 5:
            with db() as c:
                log(c, "Inconnu", "Connexion bloquée après 5 échecs", body.name, alert=True)
        raise HTTPException(401, "Identifiant ou mot de passe incorrect.")
    FAILS.pop(key, None)
    if row["pending"]:
        raise HTTPException(403, "Votre compte attend l'accord d'un administrateur.")
    if not row["active"]:
        raise HTTPException(403, "Ce compte est désactivé. Contactez l'administrateur.")
    if bool(row["is_admin"]) != (space == "admin"):       # dit seulement à qui connaît le mot de passe
        raise HTTPException(403, "Ce compte est un compte administrateur : utilisez l'espace admin." if row["is_admin"] else "Ce compte est un compte médecin : utilisez l'espace médecin.")
    _open_session(response, row)
    with db() as c:
        # Suivi terminé : pour ce compte, et pour toute réponse déjà affichée dans ce navigateur, même si un autre compte s'y connecte
        c.execute("DELETE FROM account_requests WHERE (doctor_id = ? AND state = 'accepted') OR (token_hash = ? AND state != 'pending')", (row["id"], _request_key(request, space)))
        log(c, row["name"], "Connexion", "Espace admin" if row["is_admin"] else "Espace médecin")
    return _public(row)


@router.post("/auth/logout")
def auth_logout(request: Request, response: Response, space: Space = "doctor"):
    token = request.cookies.get(COOKIES[space])
    if token:
        with db() as c:
            c.execute("DELETE FROM sessions WHERE token_hash = ?", (hashlib.sha256(token.encode()).hexdigest(),))
    response.delete_cookie(COOKIES[space], path="/")
    return dict(ok=True)


@router.post("/auth/password")
def auth_password(body: PasswordIn, response: Response, doc=Depends(session_user)):
    """Changement de mot de passe (obligatoire après un mot de passe provisoire). Ferme les autres sessions."""
    if not hmac.compare_digest(_hash(body.current, doc["salt"]), doc["pw_hash"]):
        raise HTTPException(400, "Mot de passe actuel incorrect.")
    if body.new == body.current:
        raise HTTPException(400, "Choisissez un mot de passe différent.")
    salt = secrets.token_bytes(16)
    with db() as c:
        c.execute("UPDATE doctors SET salt = ?, pw_hash = ?, must_change = 0 WHERE id = ?", (salt, _hash(body.new, salt), doc["id"]))
        c.execute("DELETE FROM sessions WHERE doctor_id = ?", (doc["id"],))
        log(c, doc["name"], "Mot de passe modifié")
    _open_session(response, doc)
    return dict(ok=True)


# ----------------------------------------------------------------------------- patients
class PatientIn(BaseModel):
    code: Optional[str] = Field(default=None, min_length=1, max_length=40, pattern=r"^[A-Za-z0-9_.\- ]+$")
    name: Optional[str] = Field(default=None, max_length=80)
    birth_year: Optional[int] = Field(default=None, ge=1900, le=2100)
    diabetes: Optional[str] = Field(default=None, max_length=40)
    diabetes_since: Optional[int] = Field(default=None, ge=1920, le=2100)


def not_asked(r):
    """Image envoyée par le patient, analysée par l'IA, sans demande de vérification : elle reste dans le dossier mais pas dans la file du médecin."""
    return r["status"] == "pending" and bool(r["ai_only"])


def _exam_brief(r):
    return dict(id=r["id"], patient_id=r["patient_id"], eye=r["eye"], exam_date=r["exam_date"], status=r["status"], ai_only=not_asked(r),
                ai_detected=bool(r["ai_detected"]), ai_probability=r["ai_probability"], ai_grade=r["ai_grade"],
                ai_discordant=bool(r["ai_discordant"]),
                final_detected=None if r["final_detected"] is None else bool(r["final_detected"]), final_grade=r["final_grade"])


@router.get("/patients")
def list_patients(doc=Depends(current_doctor)):
    with db(doc) as c:
        rows = c.execute("""SELECT p.*, COUNT(e.id) AS exams_count, COALESCE(SUM(e.status = 'pending' AND e.ai_only = 0), 0) AS pending
                            FROM live_patients p LEFT JOIN live_exams e ON e.patient_id = p.id GROUP BY p.id ORDER BY p.code""").fetchall()
        out = []
        for r in rows:
            d = dict(r)
            last = c.execute("SELECT * FROM live_exams WHERE patient_id = ? ORDER BY exam_date DESC, id DESC LIMIT 1", (r["id"],)).fetchone()
            d["last"] = _exam_brief(last) if last else None
            out.append(d)
    return out


def next_code(c):
    """Numéro de dossier attribué par l'application : P-0001, P-0002… À appeler après BEGIN IMMEDIATE, pour que deux créations simultanées n'aient pas le même."""
    taken = c.execute("SELECT code FROM patients UNION SELECT username FROM patient_accounts").fetchall()
    return f"P-{max((int(m[1]) for (x,) in taken if (m := re.fullmatch(r'P-([0-9]{1,9})', x, re.I))), default=0) + 1:04d}"


@router.post("/patients")
def create_patient(body: PatientIn, doc=Depends(current_doctor)):
    """Sans numéro dans la demande (cas de l'interface), l'application l'attribue."""
    with db(doc) as c:
        c.execute("BEGIN IMMEDIATE")
        try:
            cur = c.execute("INSERT INTO patients(code, name, birth_year, diabetes, diabetes_since, created_by, created_at, doctor_id) VALUES (?,?,?,?,?,?,?,?)",
                            ((body.code or "").strip() or next_code(c), body.name or None, body.birth_year, body.diabetes or None, body.diabetes_since, doc["id"], now(), None if doc["is_admin"] else doc["id"]))
        except sqlite3.IntegrityError:
            raise HTTPException(409, "Un patient porte déjà cet identifiant (vérifiez aussi les archives).")
        return dict(c.execute("SELECT * FROM live_patients WHERE id = ?", (cur.lastrowid,)).fetchone())


class PatientEdit(BaseModel):
    name: Optional[str] = Field(default=None, max_length=80)
    birth_year: Optional[int] = Field(default=None, ge=1900, le=2100)
    diabetes: Optional[str] = Field(default=None, max_length=40)
    diabetes_since: Optional[int] = Field(default=None, ge=1920, le=2100)


@router.put("/patients/{pid}")
def edit_patient(pid: int, body: PatientEdit, doc=Depends(current_doctor)):
    """Le médecin corrige les informations de son patient ; le numéro de dossier ne change pas."""
    with db(doc) as c:
        p = c.execute("SELECT code FROM live_patients WHERE id = ?", (pid,)).fetchone()
        if p is None:
            raise HTTPException(404, "Patient introuvable.")
        c.execute("UPDATE patients SET name = ?, birth_year = ?, diabetes = ?, diabetes_since = ? WHERE id = ?",
                  (" ".join((body.name or "").split()) or None, body.birth_year, body.diabetes or None, body.diabetes_since, pid))
        log(c, doc["name"], "Patient modifié", p["code"])
    return dict(ok=True)


@router.get("/patients/{pid}")
def get_patient(pid: int, doc=Depends(current_doctor)):
    with db(doc) as c:
        p = c.execute("SELECT * FROM live_patients WHERE id = ?", (pid,)).fetchone()
        if p is None:
            raise HTTPException(404, "Patient introuvable.")
        exams = c.execute("SELECT * FROM live_exams WHERE patient_id = ? ORDER BY exam_date, id", (pid,)).fetchall()
        log_view(c, doc, pid)
    return dict(patient=dict(p), exams=[_exam_brief(e) for e in exams])


# ----------------------------------------------------------------------------- archives : rien n'est supprimé
@router.get("/archives")
def archives(doc=Depends(current_doctor)):
    with db(doc) as c:
        p = c.execute("SELECT p.id, p.code, p.name, p.archived_at, p.archived_by, (SELECT COUNT(*) FROM exams e WHERE e.patient_id = p.id) AS exams_count "
                      "FROM patients p WHERE p.archived_at IS NOT NULL AND p.doctor_id = ? ORDER BY p.archived_at DESC, p.id DESC", (doc["id"],)).fetchall()
        e = c.execute("SELECT e.id, e.exam_date, e.eye, e.archived_at, e.archived_by, p.code, p.name FROM exams e JOIN live_patients p ON p.id = e.patient_id "
                      "WHERE e.archived_at IS NOT NULL ORDER BY e.archived_at DESC, e.id DESC").fetchall()
    return dict(patients=[dict(x) for x in p], exams=[dict(x) for x in e])


@router.post("/patients/{pid}/archive")
def archive_patient(pid: int, doc=Depends(current_doctor)):
    """Le dossier quitte les listes et l'accès du patient est suspendu ; données et images sont conservées."""
    with db(doc) as c:
        p = c.execute("SELECT code FROM live_patients WHERE id = ?", (pid,)).fetchone()
        if p is None:
            raise HTTPException(404, "Patient introuvable.")
        c.execute("UPDATE patients SET archived_at = ?, archived_by = ? WHERE id = ?", (now(), doc["name"], pid))
        c.execute("DELETE FROM patient_sessions WHERE patient_id = ?", (pid,))
        log(c, doc["name"], "Dossier archivé", p["code"])
    return dict(ok=True)


@router.post("/patients/{pid}/restore")
def restore_patient(pid: int, doc=Depends(current_doctor)):
    with db(doc) as c:
        p = c.execute("SELECT code FROM patients WHERE id = ? AND archived_at IS NOT NULL AND doctor_id = ?", (pid, doc["id"])).fetchone()
        if p is None:
            raise HTTPException(404, "Dossier archivé introuvable.")
        c.execute("UPDATE patients SET archived_at = NULL, archived_by = NULL WHERE id = ?", (pid,))
        log(c, doc["name"], "Dossier restauré", p["code"])
    return dict(ok=True)


@router.post("/exams/{eid}/archive")
def archive_exam(eid: int, doc=Depends(current_doctor)):
    with db(doc) as c:
        if c.execute("SELECT 1 FROM live_exams WHERE id = ?", (eid,)).fetchone() is None:
            raise HTTPException(404, "Examen introuvable.")
        c.execute("UPDATE exams SET archived_at = ?, archived_by = ? WHERE id = ?", (now(), doc["name"], eid))
        log(c, doc["name"], "Examen archivé", f"Examen n° {eid}")
    return dict(ok=True)


@router.post("/exams/{eid}/restore")
def restore_exam(eid: int, doc=Depends(current_doctor)):
    with db(doc) as c:
        if c.execute("UPDATE exams SET archived_at = NULL, archived_by = NULL WHERE id = ? AND archived_at IS NOT NULL AND patient_id IN (SELECT id FROM live_patients)", (eid,)).rowcount == 0:
            raise HTTPException(404, "Examen archivé introuvable.")
        log(c, doc["name"], "Examen restauré", f"Examen n° {eid}")
    return dict(ok=True)


# ----------------------------------------------------------------------------- examens
def _valid_date(s: str):
    if not s:
        return dt.date.today().isoformat()
    try:
        d = dt.date.fromisoformat(s)
    except ValueError:
        raise HTTPException(400, "Date d'examen invalide (format AAAA-MM-JJ).")
    if d > dt.date.today():
        raise HTTPException(400, "La date d'examen ne peut pas être dans le futur.")
    return d.isoformat()


def compute_lesions(img_rgb):
    """Zones d'attention (Grad-CAM du modèle binaire) + candidats expérimentaux. Ne fait jamais échouer l'appelant."""
    cam, base = None, None
    try:
        from api import main as M
        from src.dataset import enhance, resize_crop, to_tensor
        from src.explain import GradCAM
        from src.model import target_layer
        b = M.MODELS["binary"]
        size = b["cfg"]["size"]
        base = resize_crop(img_rgb, size)
        x = to_tensor(enhance(base, size, b["cfg"]["preprocess"]))[None].to(M.device)
        with M.LOCK:
            gc = GradCAM(b["model"], target_layer(b["model"], b["cfg"]["arch"]))
            try:
                cam = gc(x, 1)
            finally:
                gc.remove()
    except Exception as e:       # le reste de l'analyse ne doit pas dépendre de cette fonction
        print("[zones] Grad-CAM indisponible :", e)
    if base is None:
        base = cv2.resize(img_rgb, (384, 384))
    _, info = L.summarize(base, cam)
    return info


def exam_insight(c, e):
    """Incertitude, priorité, évolution et macula d'un examen."""
    ai, info = json.loads(e["ai_json"]), json.loads(e["lesions_json"] or "null")
    rows = c.execute("SELECT * FROM live_exams WHERE patient_id = ? AND eye = ? AND (exam_date < ? OR (exam_date = ? AND id <= ?)) ORDER BY exam_date, id",
                     (e["patient_id"], e["eye"], e["exam_date"], e["exam_date"], e["id"])).fetchall()
    prog = next((p for p in insight.progression(rows) if p["new_id"] == e["id"]), None)
    h = c.execute("SELECT hba1c FROM measures WHERE patient_id = ? AND hba1c IS NOT NULL ORDER BY day DESC, id DESC LIMIT 1", (e["patient_id"],)).fetchone()
    return dict(uncertainty=insight.uncertainty(ai), macula=insight.macula(info), progression=prog,
                priority=insight.priority(e, ai, info, bool(prog and prog["change"] > 0), h and h["hba1c"]) if e["status"] == "pending" and not e["ai_only"] else None)


# signature et cachet du médecin :did, tels qu'ils sont aujourd'hui (vides s'il n'en a pas)
SIGN = ", ".join(f"{k}_id = (SELECT id FROM signatures WHERE doctor_id = :did AND kind = '{k}' AND active = 1)" for k in ("signature", "stamp"))


def put_marks(c, eid, did):
    """Place la signature et le cachet du jour sur l'examen, puis efface les anciennes images qui ne servent plus."""
    c.execute(f"UPDATE exams SET {SIGN} WHERE id = :eid", dict(did=did, eid=eid))
    drop_unused(c)


def drop_unused(c):
    c.execute("DELETE FROM signatures WHERE active = 0 AND id NOT IN (SELECT signature_id FROM exams WHERE signature_id IS NOT NULL "
              "UNION SELECT stamp_id FROM exams WHERE stamp_id IS NOT NULL)")


def signed(c, e):
    """Images placées sur le compte rendu ; rien tant que l'examen n'est pas vérifié."""
    out = {}
    for k in ("signature", "stamp"):
        r = c.execute("SELECT png FROM signatures WHERE id = ?", (e[k + "_id"],)).fetchone() if e["status"] != "pending" else None
        out[k] = "data:image/png;base64," + base64.b64encode(r["png"]).decode() if r else None
    return out


def _exam_full(c, eid: int):
    e = c.execute("SELECT * FROM live_exams WHERE id = ?", (eid,)).fetchone()
    if e is None:
        raise HTTPException(404, "Examen introuvable.")
    p = c.execute("SELECT * FROM live_patients WHERE id = ?", (e["patient_id"],)).fetchone()
    comments = c.execute("SELECT m.id, m.text, m.created_at, d.name AS doctor FROM comments m JOIN doctors d ON d.id = m.doctor_id "
                         "WHERE m.exam_id = ? ORDER BY m.id", (eid,)).fetchall()
    reviews = c.execute("SELECT r.id, r.action, r.final_detected, r.final_grade, r.comment, r.created_at, d.name AS doctor FROM reviews r "
                        "JOIN doctors d ON d.id = r.doctor_id WHERE r.exam_id = ? ORDER BY r.id", (eid,)).fetchall()
    who = c.execute("SELECT name FROM doctors WHERE id = ?", (e["reviewed_by"],)).fetchone() if e["reviewed_by"] else None
    out = dict(_exam_brief(e), insight=dict(exam_insight(c, e), lesions=insight.lesion_stats(json.loads(e["lesions_json"] or "null"))))
    out.update(created_at=e["created_at"], ai=json.loads(e["ai_json"]), lesions=json.loads(e["lesions_json"] or "null"),
               reviewed_at=e["reviewed_at"], reviewed_by=who["name"] if who else None, reviewed_by_id=e["reviewed_by"], **signed(c, e), patient=dict(p), clinic=settings()["clinic_name"],
               comments=[dict(x) for x in comments],
               reviews=[dict(x, final_detected=bool(x["final_detected"])) for x in reviews])
    return out


@router.post("/patients/{pid}/exams")
async def create_exam(pid: int, file: UploadFile = File(...), eye: str = Form("Non précisé"), exam_date: str = Form(""),
                      doc=Depends(current_doctor)):
    if eye not in EYES:
        raise HTTPException(400, "Œil invalide.")
    exam_date = _valid_date(exam_date)
    with db(doc) as c:
        if c.execute("SELECT 1 FROM live_patients WHERE id = ?", (pid,)).fetchone() is None:
            raise HTTPException(404, "Patient introuvable.")
    raw, img = await read_image(file)
    await file.seek(0)
    from api import main as M          # import tardif : api.main importe ce module
    result = await M.predict_image(file)
    probs = [s["p"] for s in result["stage"]["probs"]] if result.get("stage") else None
    idx = int(np.argmax(probs)) if probs else None
    detected = bool(result["dr_detected"])
    discordant = probs is not None and ((detected and idx == 0) or (not detected and idx > 0))
    info = compute_lesions(img)
    ai = {k: result[k] for k in ("dr_detected", "probability", "threshold", "stage", "quality", "agreement", "stability", "probability_calibrated")}
    with db(doc) as c:
        cur = c.execute("INSERT INTO exams(patient_id, eye, exam_date, created_at, created_by, ai_detected, ai_probability, ai_grade, "
                        "ai_discordant, ai_json, lesions_json, ai_only) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                        (pid, eye, exam_date, now(), doc["id"], int(detected), float(result["probability"]),
                         None if (idx is None or discordant) else idx, int(discordant), json.dumps(ai), json.dumps(info), int(doc["id"] is None)))
        eid = cur.lastrowid
    folder = FILES / str(eid)
    try:
        folder.mkdir(parents=True, exist_ok=True)
        ext = "png" if raw[:4] == b"\x89PNG" else "jpg" if raw[:3] == b"\xff\xd8\xff" else None
        if ext:
            (folder / f"raw.{ext}").write_bytes(raw)
        else:                           # autre format : conversion en PNG
            (folder / "raw.png").write_bytes(cv2.imencode(".png", cv2.cvtColor(img, cv2.COLOR_RGB2BGR))[1].tobytes())
        for kind, url in result["images"].items():
            (folder / f"{kind}.png").write_bytes(base64.b64decode(url.split(",", 1)[1]))
    except Exception:
        with db(doc) as c:
            c.execute("DELETE FROM exams WHERE id = ?", (eid,))
        shutil.rmtree(folder, ignore_errors=True)
        raise HTTPException(500, "Enregistrement des images impossible.")
    with db(doc) as c:
        return _exam_full(c, eid)


@router.get("/exams")
def list_exams(doc=Depends(current_doctor)):
    """Tous les examens (le plus récent d'abord), avec le patient : tableau de bord, validation, comptes rendus."""
    with db(doc) as c:
        rows = c.execute("SELECT e.*, p.code AS p_code, p.name AS p_name FROM live_exams e JOIN live_patients p ON p.id = e.patient_id "
                         "ORDER BY e.exam_date DESC, e.id DESC").fetchall()
        out = []
        for r in rows:
            x = exam_insight(c, r) if r["status"] == "pending" else None
            out.append(dict(_exam_brief(r), code=r["p_code"], name=r["p_name"], priority=x and x["priority"], uncertainty=x and x["uncertainty"]["level"]))
    return out


@router.get("/exams/{eid}")
def get_exam(eid: int, doc=Depends(current_doctor)):
    with db(doc) as c:
        out = _exam_full(c, eid)
        log_view(c, doc, out["patient_id"])
        return out


@router.get("/exams/{eid}/image/{kind}")
def exam_image(eid: int, kind: str, doc=Depends(current_doctor)):
    if kind not in ("raw", "original", "gradcam", "occlusion"):
        raise HTTPException(404, "Image inconnue.")
    found = list((FILES / str(eid)).glob(f"{kind}.*"))
    with db(doc) as c:
        live = c.execute("SELECT 1 FROM live_exams WHERE id = ?", (eid,)).fetchone()
    if not found or not live:
        raise HTTPException(404, "Image introuvable.")
    return FileResponse(found[0], headers={"Cache-Control": "no-store"})


# ----------------------------------------------------------------------------- validation et commentaires
class ReviewIn(BaseModel):
    action: str = Field(pattern="^(validate|correct)$")
    final_detected: bool
    final_grade: Optional[int] = Field(default=None, ge=0, le=4)
    comment: Optional[str] = Field(default=None, max_length=1000)


class CommentIn(BaseModel):
    text: str = Field(min_length=1, max_length=1000)


@router.post("/exams/{eid}/review")
def review_exam(eid: int, body: ReviewIn, doc=Depends(current_doctor)):
    with db(doc) as c:
        e = c.execute("SELECT * FROM live_exams WHERE id = ?", (eid,)).fetchone()
        if e is None:
            raise HTTPException(404, "Examen introuvable.")
        same = bool(e["ai_detected"]) == body.final_detected and e["ai_grade"] == body.final_grade
        if body.action == "validate" and not same:
            raise HTTPException(400, "Pour valider, les valeurs doivent être celles de l'IA ; sinon utilisez « corriger ».")
        if body.action == "correct" and same:
            raise HTTPException(400, "Aucune différence avec l'IA : utilisez « valider ».")
        if body.action == "correct" and not (body.comment or "").strip():
            raise HTTPException(400, "Un commentaire est requis pour justifier une correction.")
        if not body.final_detected and (body.final_grade or 0) > 0:
            raise HTTPException(400, "Un degré supérieur à 0 est incompatible avec « pas de rétinopathie ».")
        if body.final_detected and body.final_grade == 0:
            raise HTTPException(400, "Le degré 0 est incompatible avec « rétinopathie détectée ».")
        status = "validated" if body.action == "validate" else "corrected"
        c.execute("UPDATE exams SET status=?, final_detected=?, final_grade=?, reviewed_by=?, reviewed_at=? WHERE id=?",
                  (status, int(body.final_detected), body.final_grade, doc["id"], now(), eid))
        put_marks(c, eid, doc["id"])
        c.execute("INSERT INTO reviews(exam_id, doctor_id, action, final_detected, final_grade, comment, created_at) VALUES (?,?,?,?,?,?,?)",
                  (eid, doc["id"], body.action, int(body.final_detected), body.final_grade, (body.comment or "").strip() or None, now()))
        log(c, doc["name"], "Examen validé" if status == "validated" else "Examen corrigé", f"Examen n° {eid}")
        notify(c, e["patient_id"], "review", e["exam_date"])
        return _exam_full(c, eid)


@router.post("/exams/{eid}/comments")
def add_comment(eid: int, body: CommentIn, doc=Depends(current_doctor)):
    with db(doc) as c:
        e = c.execute("SELECT patient_id, status, exam_date FROM live_exams WHERE id = ?", (eid,)).fetchone()
        if e is None:
            raise HTTPException(404, "Examen introuvable.")
        if e["status"] != "pending":              # avant la validation, le patient ne voit pas encore les commentaires
            notify(c, e["patient_id"], "comment", e["exam_date"])
        c.execute("INSERT INTO comments(exam_id, doctor_id, text, created_at) VALUES (?,?,?,?)", (eid, doc["id"], body.text.strip(), now()))
        return _exam_full(c, eid)


# Espace patient (importé en dernier : il réutilise les fonctions ci-dessus)
from api.followup import router as followup_router   # noqa: E402
from api.portal import router as portal_router       # noqa: E402
from api.admin import router as admin_router         # noqa: E402
from api.accounts import router as accounts_router   # noqa: E402
from api.smart import router as smart_router         # noqa: E402
from api.chat import router as chat_router           # noqa: E402
from api.signature import router as signature_router # noqa: E402
from api.appointments import router as visit_router    # noqa: E402
router.routes.extend(portal_router.routes + followup_router.routes + admin_router.routes + accounts_router.routes + smart_router.routes + chat_router.routes + signature_router.routes + visit_router.routes)
