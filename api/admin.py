"""Espace administrateur : comptes des médecins, accès des patients, journal d'activité, sauvegarde.
Il ne lit et ne modifie aucune donnée médicale : identité et accès seulement. La sauvegarde contient tout, mais elle est chiffrée."""
import datetime as dt
import hashlib
import json
import secrets
import shutil
import sqlite3
import tempfile
import zipfile
from functools import lru_cache
from pathlib import Path
from typing import Literal, Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from starlette.background import BackgroundTask

from api import vault
from api.accounts import Identity, delete_doctor, delete_patient, edit_doctor, edit_login, erase_proof
from api.clinic import BASE, CHAT, DB, FILES, PROOFS, VIEWED, PatientIn, SetupIn, _by_name, _create_doctor, _hash, apply_schemas, close_request, create_patient, current_admin, db, log, name_key, now, save_pro, settings
from api.portal import create_access, remove_access, set_doctor
from api.proof import TYPES, check_order, clean

router = APIRouter(prefix="/api/admin")


class ProIn(BaseModel):
    """Informations professionnelles saisies par l'administrateur, justificatif contrôlé en main propre (seen)."""
    specialty: str = Field(default="", max_length=60)
    order_number: str = Field(default="", max_length=40)
    workplace: str = Field(default="", max_length=130)
    city: str = Field(default="", max_length=70)
    contact: str = Field(default="", max_length=130)
    seen: bool = False


class DoctorIn(ProIn):
    name: str = Field(min_length=2, max_length=80)


class Checks(BaseModel):      # les trois points contrôlés avant d'accepter un médecin
    name_ok: bool = False
    order_ok: bool = False
    document_ok: bool = False


class Refusal(BaseModel):
    reason: str = Field(max_length=300)


class DoctorPatch(BaseModel):      # le type de compte (médecin ou admin) ne change jamais
    name: Optional[str] = Field(default=None, min_length=2, max_length=80)
    active: Optional[bool] = None


@router.get("/overview")
def overview(doc=Depends(current_admin)):
    today = dt.date.today()
    days = [(today - dt.timedelta(d)).isoformat() for d in range(13, -1, -1)]
    with db() as c:
        one = lambda q: c.execute(q).fetchone()[0]
        per_day = dict(c.execute("SELECT substr(created_at, 1, 10), COUNT(*) FROM live_exams WHERE created_at >= ? GROUP BY 1", (days[0],)).fetchall())
        out = dict(doctors=one("SELECT COUNT(*) FROM doctors WHERE active = 1 AND is_admin = 0"), disabled=one("SELECT COUNT(*) FROM doctors WHERE active = 0 AND pending = 0 AND closed_at IS NULL AND is_admin = 0"),
                   patients=one("SELECT COUNT(*) FROM live_patients"), accounts=one("SELECT COUNT(*) FROM patient_accounts a JOIN live_patients p ON p.id = a.patient_id"),
                   exams=one("SELECT COUNT(*) FROM live_exams"), pending=one("SELECT COUNT(*) FROM live_exams WHERE status = 'pending' AND ai_only = 0"),
                   ai_only=one("SELECT COUNT(*) FROM live_exams WHERE status = 'pending' AND ai_only = 1"),
                   validated=one("SELECT COUNT(*) FROM live_exams WHERE status = 'validated'"), corrected=one("SELECT COUNT(*) FROM live_exams WHERE status = 'corrected'"),
                   alerts=one("SELECT COUNT(*) FROM journal WHERE alert = 1"))
        # degré du médecin s'il existe, sinon celui de l'IA ; total anonyme, sans lien avec un patient
        g = dict(c.execute("SELECT CASE WHEN status = 'pending' THEN ai_grade WHEN final_grade IS NULL AND final_detected = 0 THEN 0 ELSE final_grade END AS g, COUNT(*) "
                           "FROM live_exams GROUP BY g").fetchall())
        out["grades"], out["no_grade"] = [g.get(i, 0) for i in range(5)], g.get(None, 0)
        out["reports"] = out["validated"] + out["corrected"]
    files = [p.stat().st_size for p in FILES.rglob("*") if p.is_file()] if FILES.exists() else []
    return dict(out, days=[dict(day=d, exams=per_day.get(d, 0)) for d in days], storage=DB.stat().st_size + sum(files))


# ----------------------------------------------------------------------------- comptes des médecins
@router.get("/doctors")
def list_doctors(doc=Depends(current_admin)):
    with db() as c:
        rows = c.execute("SELECT id, name, is_admin, active, pending, must_change, last_login, created_at, specialty, order_number, workplace, city, contact, proof, verified_at, verified_by, "
                         "(SELECT COUNT(*) FROM reviews r WHERE r.doctor_id = d.id) AS reviews, (SELECT COUNT(*) FROM patients p WHERE p.doctor_id = d.id) AS patients FROM doctors d WHERE closed_at IS NULL ORDER BY pending DESC, active DESC, name").fetchall()
    return [dict(r, is_admin=bool(r["is_admin"]), active=bool(r["active"]), pending=bool(r["pending"]), must_change=bool(r["must_change"]), me=r["id"] == doc["id"],
                 proof=r["proof"] and r["proof"].rsplit(".", 1)[-1]) for r in rows]


@router.post("/doctors")
def create_doctor(body: DoctorIn, doc=Depends(current_admin)):
    """Le mot de passe provisoire n'est renvoyé qu'une fois ; le médecin le change à sa première connexion."""
    password, pro = secrets.token_urlsafe(9), _seen(body)
    with db() as c:
        check_order(c, pro["order_number"])
        row = _create_doctor(c, SetupIn(name=body.name, password=password), False)
        c.execute("UPDATE doctors SET must_change = 1 WHERE id = ?", (row["id"],))
        save_pro(c, row["id"], pro)
        _verified(c, row["id"], doc)
        log(c, doc["name"], "Compte médecin créé", row["name"])
    return dict(name=row["name"], password=password)


def _seen(body: ProIn):
    pro = clean(body.specialty, body.order_number, body.workplace, body.city, body.contact)
    if not body.seen:
        raise HTTPException(400, "Contrôlez d'abord le justificatif du médecin.")
    return pro


def _verified(c, did, doc):
    c.execute("UPDATE doctors SET verified_at = ?, verified_by = ? WHERE id = ?", (now(), doc["name"], did))


def _other(c, did, doc):
    """Compte visé. Un administrateur n'agit pas sur le sien : il reste donc toujours au moins un administrateur actif."""
    if did == doc["id"]:
        raise HTTPException(400, "Vous ne pouvez pas modifier votre propre compte ici.")
    return _account(c, did)


def _account(c, did):
    row = c.execute("SELECT * FROM doctors WHERE id = ? AND closed_at IS NULL", (did,)).fetchone()
    if row is None:
        raise HTTPException(404, "Compte introuvable.")
    return row


@router.post("/doctors/{did}/reset")
def reset_doctor(did: int, doc=Depends(current_admin)):
    password, salt = secrets.token_urlsafe(9), secrets.token_bytes(16)
    with db() as c:
        row = _other(c, did, doc)
        c.execute("UPDATE doctors SET salt = ?, pw_hash = ?, must_change = 1 WHERE id = ?", (salt, _hash(password, salt), did))
        c.execute("DELETE FROM sessions WHERE doctor_id = ?", (did,))
        log(c, doc["name"], "Mot de passe réinitialisé", row["name"])
    return dict(name=row["name"], password=password)


@router.patch("/doctors/{did}")
def update_doctor(did: int, body: DoctorPatch, doc=Depends(current_admin)):
    """Renommer, désactiver ou réactiver : une désactivation se défait, contrairement à une suppression."""
    with db() as c:
        if body.name is not None:                 # le nom seul peut être modifié sur son propre compte
            row, name = _account(c, did), " ".join(body.name.split())
            if len(name_key(name)) < 2:
                raise HTTPException(400, "Indiquez un nom complet.")
            if any(r["id"] != did for r in _by_name(c, name)):
                raise HTTPException(409, "Un compte porte déjà ce nom : ajoutez le prénom.")
            c.execute("UPDATE doctors SET name = ?, username = ? WHERE id = ?", (name, name_key(name), did))
            log(c, doc["name"], "Compte renommé", f"{row['name']} devient {name}")
        if body.active is None:
            return dict(ok=True)
        row = _other(c, did, doc)
        if row["is_admin"] and body.active:      # ancien compte en trop : il peut être désactivé ou supprimé, pas rouvert
            raise HTTPException(400, "L'application a déjà son administrateur : il ne peut y en avoir qu'un seul.")
        if row["pending"] and not row["is_admin"]:
            raise HTTPException(400, "Examinez d'abord la demande de ce médecin.")
        if body.active != bool(row["active"]):
            c.execute("UPDATE doctors SET active = ?, pending = 0 WHERE id = ?", (int(body.active), did))
            close_request(c, did, "accepted" if body.active else "refused")
            if not body.active:
                c.execute("DELETE FROM sessions WHERE doctor_id = ?", (did,))
            log(c, doc["name"], "Compte désactivé" if not body.active else "Demande de compte acceptée" if row["pending"] else "Compte réactivé", row["name"])
    return dict(ok=True)


class IdentityBy(Identity):
    seen: bool = False      # justificatif contrôlé par l'administrateur pour ces changements


@router.put("/doctors/{did}")
def edit_account(did: int, body: IdentityBy, doc=Depends(current_admin)):
    """Nom et informations professionnelles, y compris sur son propre compte."""
    with db() as c:
        row = _account(c, did)
        if row["pending"]:
            raise HTTPException(400, "Examinez d'abord cette demande de compte.")
        return dict(again=edit_doctor(c, row, body, doc["name"], body.seen))


@router.delete("/doctors/{did}")
def remove_account(did: int, doc=Depends(current_admin)):
    """Son propre compte se supprime depuis « Mon compte », avec le mot de passe."""
    with db() as c:
        row = _other(c, did, doc)
        if row["pending"]:
            raise HTTPException(400, "Examinez d'abord cette demande de compte.")
        proof = delete_doctor(c, row, doc["name"])
    erase_proof(proof)
    return dict(ok=True)


@router.get("/doctors/{did}/proof")
def doctor_proof(did: int, doc=Depends(current_admin)):
    with db() as c:
        row = c.execute("SELECT proof FROM doctors WHERE id = ?", (did,)).fetchone()
    path = PROOFS / row["proof"] if row and row["proof"] else None
    if path is None or not path.is_file():
        raise HTTPException(404, "Aucun justificatif enregistré.")
    return FileResponse(path, media_type=TYPES[path.suffix], headers={"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"})


@router.post("/doctors/{did}/accept")
def accept_doctor(did: int, body: Checks, doc=Depends(current_admin)):
    """Accepte la demande d'un médecin, une fois les trois points contrôlés sur son justificatif."""
    with db() as c:
        row = _other(c, did, doc)
        if not row["pending"] or row["is_admin"]:
            raise HTTPException(400, "Ce compte n'est pas une demande de médecin en attente.")
        if not row["proof"] or not (PROOFS / row["proof"]).is_file():
            raise HTTPException(400, "Demande sans justificatif : refusez-la, le médecin pourra en refaire une complète.")
        if not (body.name_ok and body.order_ok and body.document_ok):
            raise HTTPException(400, "Contrôlez les trois points avant d'accepter.")
        c.execute("UPDATE doctors SET active = 1, pending = 0 WHERE id = ?", (did,))
        _verified(c, did, doc)
        close_request(c, did, "accepted")
        log(c, doc["name"], "Demande de compte acceptée", f"{row['name']} : nom, numéro d'Ordre et document contrôlés")
    return dict(ok=True)


@router.put("/doctors/{did}/pro")
def verify_doctor(did: int, body: ProIn, doc=Depends(current_admin)):
    """Compte ouvert avant la demande de preuves : l'administrateur complète les informations et note son contrôle."""
    pro = _seen(body)
    with db() as c:
        row = _other(c, did, doc)
        if row["is_admin"] or row["pending"]:
            raise HTTPException(400, "Ce compte ne se vérifie pas ici.")
        check_order(c, pro["order_number"], did)
        save_pro(c, did, pro)
        _verified(c, did, doc)
        log(c, doc["name"], "Médecin vérifié", row["name"])
    return dict(ok=True)


@router.post("/doctors/{did}/refuse")
def refuse_doctor(did: int, body: Refusal, doc=Depends(current_admin)):
    """Refus motivé : seul un compte jamais accepté peut être supprimé, il n'a donc rien signé. Le justificatif est effacé aussi."""
    reason = " ".join(body.reason.split())
    if len(reason) < 5:
        raise HTTPException(400, "Écrivez le motif du refus : le demandeur le verra.")
    with db() as c:
        row = _other(c, did, doc)
        if not row["pending"]:
            raise HTTPException(400, "Ce compte a déjà été accepté : désactivez-le.")
        close_request(c, did, "refused", reason)
        c.execute("DELETE FROM doctors WHERE id = ?", (did,))
        log(c, doc["name"], "Demande de compte refusée", f"{row['name']} : {reason}")
    if row["proof"]:
        (PROOFS / row["proof"]).unlink(missing_ok=True)
    return dict(ok=True)


# ----------------------------------------------------------------------------- comptes des patients
@router.get("/accounts")
def list_accounts(doc=Depends(current_admin)):
    with db() as c:
        rows = c.execute("SELECT p.id, p.code, p.name, a.username, a.must_change, a.active, a.created_at, p.doctor_id, d.name AS doctor, d.active AS doctor_active FROM live_patients p LEFT JOIN doctors d ON d.id = p.doctor_id "
                         "LEFT JOIN patient_accounts a ON a.patient_id = p.id ORDER BY p.code").fetchall()
    return [dict(r, must_change=bool(r["must_change"]), active=bool(r["active"]), doctor_active=bool(r["doctor_active"])) for r in rows]


class DoctorOf(BaseModel):
    doctor_id: int


@router.put("/patients/{pid}/doctor")
def assign_doctor(pid: int, body: DoctorOf, doc=Depends(current_admin)):
    """L'administrateur confie un patient à un médecin, sans ouvrir le dossier."""
    with db() as c:
        return dict(name=set_doctor(c, pid, body.doctor_id, doc["name"])["name"])


class NewPatient(BaseModel):      # identité seulement : le diabète et les mesures sont saisis par le médecin
    model_config = dict(extra="forbid")
    code: Optional[str] = Field(default=None, min_length=1, max_length=40, pattern=r"^[A-Za-z0-9_.\- ]+$")
    name: Optional[str] = Field(default=None, max_length=80)
    birth_year: Optional[int] = Field(default=None, ge=1900, le=2100)


@router.post("/patients")
def add_patient(body: NewPatient, doc=Depends(current_admin)):
    p = create_patient(PatientIn(**body.model_dump()), doc)
    return create_access(p["id"], doc)


@router.post("/patients/{pid}/access")
def open_access(pid: int, doc=Depends(current_admin)):
    return create_access(pid, doc)


@router.delete("/patients/{pid}/access")
def close_access(pid: int, doc=Depends(current_admin)):
    return remove_access(pid, doc)


class AccountPatch(BaseModel):
    active: bool


@router.patch("/accounts/{pid}")
def update_account(pid: int, body: AccountPatch, doc=Depends(current_admin)):
    with db() as c:
        a = c.execute("SELECT username FROM patient_accounts WHERE patient_id = ?", (pid,)).fetchone()
        if a is None:
            raise HTTPException(404, "Ce patient n'a pas d'accès.")
        c.execute("UPDATE patient_accounts SET active = ? WHERE patient_id = ?", (int(body.active), pid))
        if not body.active:
            c.execute("DELETE FROM patient_sessions WHERE patient_id = ?", (pid,))
        log(c, doc["name"], "Accès patient réactivé" if body.active else "Accès patient désactivé", a["username"])
    return dict(ok=True)


@router.delete("/patients/{pid}")
def remove_patient(pid: int, doc=Depends(current_admin)):
    with db() as c:
        return dict(archived=delete_patient(c, pid, doc["name"]))


@router.get("/archives")
def list_archives(doc=Depends(current_admin)):
    """Identité seulement : retrouver un dossier archivé, même si son médecin n'a plus de compte."""
    with db() as c:
        return [dict(r) for r in c.execute("SELECT id, code, name, archived_at, archived_by FROM patients WHERE archived_at IS NOT NULL ORDER BY archived_at DESC, id DESC")]


@router.post("/patients/{pid}/restore")
def restore(pid: int, doc=Depends(current_admin)):
    with db() as c:
        p = c.execute("SELECT code FROM patients WHERE id = ? AND archived_at IS NOT NULL", (pid,)).fetchone()
        if p is None:
            raise HTTPException(404, "Dossier archivé introuvable.")
        c.execute("UPDATE patients SET archived_at = NULL, archived_by = NULL WHERE id = ?", (pid,))
        log(c, doc["name"], "Dossier restauré", p["code"])
    return dict(ok=True)


class PatientPatch(BaseModel):
    code: str = Field(min_length=1, max_length=40, pattern=r"^[A-Za-z0-9_.\- ]+$")
    name: Optional[str] = Field(default=None, max_length=80)
    username: Optional[str] = Field(default=None, max_length=80)


@router.patch("/patients/{pid}")
def update_patient(pid: int, body: PatientPatch, doc=Depends(current_admin)):
    """Identité et identifiant de connexion seulement."""
    with db() as c:
        p, code = c.execute("SELECT code FROM live_patients WHERE id = ?", (pid,)).fetchone(), body.code.strip()
        if p is None:
            raise HTTPException(404, "Patient introuvable.")
        if not code:
            raise HTTPException(400, "L'identifiant est obligatoire.")
        try:
            c.execute("UPDATE patients SET code = ?, name = ? WHERE id = ?", (code, (body.name or "").strip() or None, pid))
        except sqlite3.IntegrityError:
            raise HTTPException(409, "Un patient porte déjà cet identifiant.")
        if body.username:
            edit_login(c, pid, body.username)
        log(c, doc["name"], "Patient modifié", p["code"] if p["code"] == code else f"{p['code']} devient {code}")
    return dict(ok=True)


# ----------------------------------------------------------------------------- journal et sauvegarde
@router.get("/journal")
def journal(role: Optional[Literal["patient", "doctor", "admin"]] = None, person: Optional[int] = None, topic: Optional[Literal["chat"]] = None, doc=Depends(current_admin)):
    """300 dernières lignes de chaque sorte (actions, dossiers consultés, assistant), pour que les plus nombreuses ne cachent pas les autres.
    role et person : opérations d'un type de compte ou d'une seule personne."""
    chat = f"action IN ({', '.join('?' * len(CHAT))})"
    groups = [(chat, CHAT)] if topic else [(f"action != ? AND NOT {chat}", (VIEWED, *CHAT)), ("action = ?", (VIEWED,)), (chat, CHAT)]
    who = " AND ".join(["1"] + ["role = ?"] * bool(role) + ["person = ?"] * (person is not None))
    keys = [x for x in (role, person) if x is not None]
    with db() as c:
        rows = [dict(r) for g, v in groups for r in c.execute(f"SELECT id, at, actor, action, detail, alert, role FROM journal WHERE {g} AND {who} ORDER BY id DESC LIMIT 300", (*v, *keys))]
    return sorted(rows, key=lambda r: -r["id"])


@router.get("/assistant")
def assistant_use(doc=Depends(current_admin)):
    """Usage de l'assistant par personne : des nombres seulement. Les titres et les textes des conversations ne sont jamais envoyés ici."""
    def count(role, chats, messages, owner, people, name, code):
        return [dict(r, role=role) for r in c.execute(
            f"SELECT o.id, {name} AS name, {code} AS code, COUNT(DISTINCT k.id) AS chats, COALESCE(SUM(m.me), 0) AS questions, COALESCE(SUM(m.vote = 1), 0) AS likes, "
            f"COALESCE(SUM(m.vote = -1), 0) AS dislikes, MAX(k.updated_at) AS last FROM {people} o JOIN {chats} k ON k.{owner} = o.id LEFT JOIN {messages} m ON m.chat_id = k.id "
            f"GROUP BY o.id ORDER BY chats DESC, last DESC")]
    with db() as c:
        return (count("patient", "chats", "chat_messages", "patient_id", "live_patients", "COALESCE(o.name, o.code)", "o.code")
                + count("doctor", "doctor_chats", "doctor_chat_messages", "doctor_id", "doctors", "o.name", "NULL"))


class BackupIn(BaseModel):
    password: str = Field(min_length=10, max_length=128)


@router.post("/backup")
def backup(body: BackupIn, doc=Depends(current_admin)):
    """Copie cohérente de la base (sans les sessions ouvertes) et images des examens, dans une archive chiffrée (api/vault.py)."""
    tmp = Path(tempfile.mkdtemp(prefix="retinascan_"))
    try:
        with db() as c:
            log(c, doc["name"], "Sauvegarde téléchargée")
        src, copy = sqlite3.connect(DB, timeout=10), sqlite3.connect(tmp / "clinic.db")
        try:
            src.backup(copy)
            copy.execute("DELETE FROM sessions")
            copy.execute("DELETE FROM patient_sessions")
            copy.commit()
            copy.execute("VACUUM")
        finally:
            src.close()
            copy.close()
        with zipfile.ZipFile(tmp / "backup.zip", "w") as z:      # images déjà compressées
            z.write(tmp / "clinic.db", "clinic.db", zipfile.ZIP_DEFLATED)
            for p in sorted(FILES.rglob("*")) if FILES.exists() else []:
                if p.is_file():
                    z.write(p, Path("files") / p.relative_to(FILES))
        with open(tmp / "backup.zip", "rb") as src, open(tmp / "backup.retina", "wb") as dst:
            vault.encrypt(src, dst, body.password)
        (tmp / "backup.zip").unlink()
        (tmp / "clinic.db").unlink()
    except Exception:
        shutil.rmtree(tmp, ignore_errors=True)
        raise
    return FileResponse(tmp / "backup.retina", media_type="application/octet-stream", filename=f"retinascan_{now()[:10]}.retina",
                        headers={"Cache-Control": "no-store"}, background=BackgroundTask(shutil.rmtree, tmp, ignore_errors=True))


MAX_BACKUP = 2 * 2 ** 30


@router.post("/restore")
def restore(file: UploadFile = File(...), password: str = Form("", max_length=128), doc=Depends(current_admin)):
    """Remplace toutes les données par celles d'une sauvegarde. L'archive est contrôlée AVANT, et l'état actuel est mis de côté.
    Les anciennes sauvegardes ZIP, d'avant le chiffrement, restent acceptées."""
    tmp = Path(tempfile.mkdtemp(prefix="retinascan_"))
    try:
        try:
            source = file.file
            if source.read(len(vault.MAGIC)) == vault.MAGIC:
                source.seek(0)
                with open(tmp / "backup.zip", "wb") as dst:
                    vault.decrypt(source, dst, password)
                source = tmp / "backup.zip"
            z = zipfile.ZipFile(source)
            items = z.infolist()
            if sum(i.file_size for i in items) > MAX_BACKUP:
                raise HTTPException(413, "Archive trop volumineuse (2 Go maximum).")
            ok = lambda n: n == "clinic.db" or (n.startswith("files/") and ".." not in n and "\\" not in n and ":" not in n)
            if "clinic.db" not in z.namelist() or not all(ok(i.filename) for i in items):
                raise HTTPException(400, "Ce fichier n'est pas une sauvegarde RetinaScan.")
            z.extractall(tmp)
            z.close()
        except vault.BadBackup:
            raise HTTPException(400, "Mot de passe de sauvegarde incorrect, ou fichier abîmé : rien n'a été changé.")
        except zipfile.BadZipFile:
            raise HTTPException(400, "Ce fichier n'est pas une sauvegarde RetinaScan lisible.")
        src = sqlite3.connect(tmp / "clinic.db")
        try:
            good = src.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
            src.execute("SELECT id FROM exams LIMIT 1")
            src.execute("SELECT id FROM patients LIMIT 1")
            admins = src.execute("SELECT COUNT(*) FROM doctors WHERE is_admin = 1").fetchone()[0]
            if not good or not admins:
                raise HTTPException(400, "Sauvegarde abîmée ou sans administrateur : rien n'a été changé.")
            aside = BASE / f"avant_restauration_{dt.datetime.now():%Y%m%d_%H%M%S}"
            aside.mkdir()
            live, keep = sqlite3.connect(DB, timeout=10), sqlite3.connect(aside / "clinic.db")
            try:
                live.backup(keep)
                staged = aside / "nouveau"           # copie complète d'abord : un disque plein n'abîme pas l'état actuel
                (tmp / "files").mkdir(exist_ok=True)
                shutil.copytree(tmp / "files", staged)
                if FILES.exists():
                    shutil.move(str(FILES), str(aside / "files"))
                shutil.move(str(staged), str(FILES))
                src.backup(live)
            finally:
                live.close()
                keep.close()
        except sqlite3.DatabaseError:
            raise HTTPException(400, "Base de données illisible : rien n'a été changé.")
        finally:
            src.close()
        apply_schemas()
        with db() as c:
            log(c, doc["name"], "Sauvegarde restaurée", f"État précédent gardé dans {aside.name}", alert=True)
        return dict(ok=True, aside=aside.name)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


# ----------------------------------------------------------------------------- notifications, réglages, modèles
@router.get("/alerts")
def alerts(doc=Depends(current_admin)):
    """À signaler : erreurs techniques, connexions bloquées, restaurations."""
    from api import main as M
    out = [dict(id=0, at=now(), action="Modèle absent", detail=t, actor="Système") for t in ("binary", "multiclass") if t not in M.MODELS]
    with db() as c:
        return out + [dict(r) for r in c.execute("SELECT id, at, actor, action, detail FROM journal WHERE alert = 1 ORDER BY id DESC LIMIT 100")]


@router.delete("/alerts")
def clear_alerts(doc=Depends(current_admin)):
    """Marque les notifications comme lues ; les lignes restent dans le journal."""
    with db() as c:
        c.execute("UPDATE journal SET alert = 0 WHERE alert = 1")
    return dict(ok=True)


class SettingsIn(BaseModel):
    clinic_name: str = Field(max_length=80)
    session_hours: int = Field(ge=1, le=24)
    allow_register: bool
    llm_model: str = Field(default="", max_length=80, pattern=r"^[A-Za-z0-9_.:/-]*$")


@router.get("/settings")
def get_settings(doc=Depends(current_admin)):
    return settings()


@router.put("/settings")
def put_settings(body: SettingsIn, doc=Depends(current_admin)):
    with db() as c:
        c.executemany("INSERT OR REPLACE INTO settings VALUES (?,?)", [(k, json.dumps(v)) for k, v in body.model_dump().items()])
        log(c, doc["name"], "Paramètres modifiés")
    return settings()


@lru_cache
def _fingerprint(path, mtime):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()[:10]


@router.get("/models")
def models(doc=Depends(current_admin)):
    """Version de chaque modèle servi : date et empreinte du fichier de poids."""
    from api import main as M
    from src.config import RUNS_DIR
    out = {}
    for task, m in M.MODELS.items():
        p = RUNS_DIR / m["name"] / "best.pt"
        t = p.stat().st_mtime
        out[task] = dict(name=m["name"], arch=m["cfg"]["arch"], threshold=m["thr"], date=dt.date.fromtimestamp(t).isoformat(), version=_fingerprint(str(p), t))
    return out
