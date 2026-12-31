"""Modifier et supprimer son compte (Mon compte). L'administrateur peut seulement supprimer (api/admin.py).
Un compte sans trace médicale est effacé. Sinon il est fermé pour toujours : accès et coordonnées effacés, mais les comptes rendus
déjà signés gardent le nom de leur médecin, et le dossier d'un patient part dans les archives."""
import hmac
import secrets
import sqlite3
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field

from api.clinic import COOKIES, PROOFS, Space, _by_name, _hash, _public, _ready, check_name, db, log, login_of, name_key, new_username, notify, now, save_pro, session_user
from api.portal import COOKIE, GMAIL, Health, check_health, current_patient
from api.proof import check_order, clean, order_key

router = APIRouter(prefix="/api")
PRO = ("specialty", "order_number", "workplace", "city", "contact")
KEEP = "SELECT signature_id FROM exams WHERE signature_id IS NOT NULL UNION SELECT stamp_id FROM exams WHERE stamp_id IS NOT NULL"


# ----------------------------------------------------------------------------- médecins et administrateurs
class Identity(BaseModel):
    name: str = Field(min_length=2, max_length=80)
    username: str = Field(default="", max_length=80)      # vide : inchangé
    specialty: str = Field(default="", max_length=60)
    order_number: str = Field(default="", max_length=40)
    workplace: str = Field(default="", max_length=130)
    city: str = Field(default="", max_length=70)
    contact: str = Field(default="", max_length=130)


def edit_doctor(c, row, body: Identity, actor):
    """Un médecin qui change de nom, de spécialité ou de numéro d'Ordre est à vérifier de nouveau."""
    did, name = row["id"], " ".join(body.name.split())
    check_name(name)
    username = new_username(c, body.username, did) if body.username.strip() else login_of(row) or name_key(name)
    if any(r["id"] != did for r in _by_name(c, name)):
        raise HTTPException(409, "Un compte porte déjà ce nom : ajoutez le prénom.")
    key = name_key(name) != name_key(row["name"])
    if not row["is_admin"] and any([getattr(body, k).strip() for k in PRO] + [row[k] for k in PRO]):      # un ancien compte peut n'avoir aucune information
        pro = clean(*(getattr(body, k) for k in PRO))
        check_order(c, pro["order_number"], did)
        key = key or pro["specialty"] != row["specialty"] or order_key(pro["order_number"]) != order_key(row["order_number"])
        save_pro(c, did, pro)
    c.execute("UPDATE doctors SET name = ?, username = ? WHERE id = ?", (name, username, did))
    again = bool(not row["is_admin"] and key and row["verified_at"])
    if again:
        c.execute("UPDATE doctors SET verified_at = NULL, verified_by = NULL WHERE id = ?", (did,))
    detail = name if name == row["name"] else f"{row['name']} devient {name}"
    if actor == row["name"]:      # compte modifié par la personne elle-même
        actor = name
    log(c, actor, "Compte modifié", f"{detail} : à vérifier de nouveau" if again else detail, alert=again)
    return again


def drop_old_chats(c, table, owner, who):
    """Conversations de l'ancien assistant : la fonction est retirée, mais une ancienne base peut encore en contenir."""
    if c.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", (table,)).fetchone():
        c.execute(f"DELETE FROM {table} WHERE {owner} = ?", (who,))


def delete_doctor(c, row, actor):
    """Retourne le justificatif à effacer du disque une fois la base enregistrée."""
    did = row["id"]
    if row["is_admin"] and not c.execute("SELECT 1 FROM doctors WHERE is_admin = 1 AND active = 1 AND id != ?", (did,)).fetchone():
        raise HTTPException(400, "Vous êtes le seul administrateur : ce compte ne peut pas être supprimé.")
    visits = c.execute("SELECT id, patient_id, at FROM appointments WHERE doctor_id = ? AND state IN ('asked', 'confirmed') AND at > ?", (did, now()[:16])).fetchall()
    for v in visits:
        c.execute("UPDATE appointments SET state = 'cancelled', answer = 'Ce médecin a quitté l''application', answered_at = ? WHERE id = ?", (now(), v["id"]))
        notify(c, v["patient_id"], "visit_off", v["at"])
    c.execute("UPDATE patients SET doctor_id = NULL WHERE doctor_id = ?", (did,))
    c.execute("DELETE FROM sessions WHERE doctor_id = ?", (did,))
    c.execute("DELETE FROM account_requests WHERE doctor_id = ?", (did,))
    used = c.execute("SELECT EXISTS(SELECT 1 FROM reviews WHERE doctor_id = :d) OR EXISTS(SELECT 1 FROM comments WHERE doctor_id = :d) "
                     "OR EXISTS(SELECT 1 FROM exams WHERE created_by = :d OR reviewed_by = :d) OR EXISTS(SELECT 1 FROM followups WHERE doctor_id = :d) "
                     "OR EXISTS(SELECT 1 FROM appointments WHERE doctor_id = :d)", dict(d=did)).fetchone()[0]
    if used:
        c.execute(f"DELETE FROM signatures WHERE doctor_id = ? AND id NOT IN ({KEEP})", (did,))
        drop_old_chats(c, "doctor_chats", "doctor_id", did)
        c.execute("UPDATE doctors SET active = 0, pending = 0, closed_at = ?, username = ?, salt = ?, pw_hash = '', order_number = NULL, workplace = NULL, city = NULL, "
                  "contact = NULL, proof = NULL, agenda = NULL, last_login = NULL WHERE id = ?", (now(), f"#ferme-{did}", secrets.token_bytes(16), did))
    else:
        c.execute("UPDATE patients SET created_by = NULL WHERE created_by = ?", (did,))
        c.execute("UPDATE journal SET person = NULL WHERE person = ? AND role IN ('doctor', 'admin')", (did,))      # le numéro interne peut resservir
        c.execute("DELETE FROM doctors WHERE id = ?", (did,))
    log(c, actor, "Compte supprimé", row["name"], alert=actor == row["name"])
    return row["proof"]


def erase_proof(proof):
    if proof:
        (PROOFS / proof).unlink(missing_ok=True)


# ----------------------------------------------------------------------------- patients
def edit_login(c, pid, username):
    """Nouvel identifiant de connexion du patient. Un ancien identifiant qui n'est pas une adresse Gmail peut rester tel quel."""
    old = c.execute("SELECT username FROM patient_accounts WHERE patient_id = ?", (pid,)).fetchone()
    new = username.strip()
    if old is None or new.lower() == old["username"].lower():
        return
    new = new.lower()
    if not GMAIL.fullmatch(new):
        raise HTTPException(400, "L'identifiant doit être une adresse Gmail, par exemple nom@gmail.com.")
    try:
        c.execute("UPDATE patient_accounts SET username = ? WHERE patient_id = ?", (new, pid))
    except sqlite3.IntegrityError:
        raise HTTPException(409, "Cet identifiant est déjà utilisé.")


def delete_patient(c, pid, actor=None):
    """actor : administrateur ; None si le patient supprime lui-même son compte. Retourne True si le dossier est archivé, False s'il était vide et a été effacé."""
    p = c.execute("SELECT code FROM live_patients WHERE id = ?", (pid,)).fetchone()
    if p is None:
        raise HTTPException(404, "Patient introuvable.")
    full = c.execute("SELECT EXISTS(SELECT 1 FROM exams WHERE patient_id = :p) OR EXISTS(SELECT 1 FROM measures WHERE patient_id = :p)", dict(p=pid)).fetchone()[0]
    if full:
        for table in ("patient_accounts", "notifications"):      # patient_accounts ferme aussi ses sessions
            c.execute(f"DELETE FROM {table} WHERE patient_id = ?", (pid,))
        drop_old_chats(c, "chats", "patient_id", pid)
        c.execute("UPDATE appointments SET state = 'cancelled', answer = 'Compte supprimé', answered_at = ? WHERE patient_id = ? AND state IN ('asked', 'confirmed') AND at > ?", (now(), pid, now()[:16]))
        c.execute("UPDATE patients SET archived_at = ?, archived_by = ?, consent_at = NULL WHERE id = ?", (now(), actor or "Patient", pid))
    else:
        c.execute("UPDATE journal SET patient_id = NULL WHERE patient_id = ?", (pid,))      # le numéro interne peut resservir
        c.execute("UPDATE journal SET person = NULL WHERE person = ? AND role = 'patient'", (pid,))
        c.execute("DELETE FROM patients WHERE id = ?", (pid,))
    log(c, actor or p["code"], "Patient supprimé" if actor else "Compte supprimé par le patient", f"{p['code']} : dossier archivé" if full else f"{p['code']} : dossier vide effacé")
    return bool(full)


# ----------------------------------------------------------------------------- mon compte
class Confirm(BaseModel):
    password: str = Field(max_length=128)


def _check(password, row):
    if not hmac.compare_digest(_hash(password, row["salt"]), row["pw_hash"]):
        raise HTTPException(400, "Mot de passe incorrect.")


@router.put("/auth/profile")
def edit_me(body: Identity, doc=Depends(session_user)):
    _ready(doc)
    with db() as c:
        again = edit_doctor(c, doc, body, doc["name"])
        return dict(user=_public(c.execute("SELECT * FROM doctors WHERE id = ?", (doc["id"],)).fetchone()), again=again)


@router.post("/auth/delete")
def delete_me(body: Confirm, response: Response, space: Space = "doctor", doc=Depends(session_user)):
    _check(body.password, doc)
    with db() as c:
        c.execute("BEGIN IMMEDIATE")      # deux administrateurs ne peuvent pas partir en même temps
        proof = delete_doctor(c, doc, doc["name"])
    erase_proof(proof)
    response.delete_cookie(COOKIES[space], path="/")
    return dict(ok=True)


class PatientIdentity(Health):
    name: str = Field(min_length=2, max_length=80)
    username: str = Field(max_length=80)


@router.put("/portal/profile")
def edit_patient_me(body: PatientIdentity, a=Depends(current_patient)):
    """Le patient corrige lui-même ses informations ; le médecin les voit mais ne les modifie pas."""
    name = " ".join(body.name.split())
    if a["must_change"]:
        raise HTTPException(403, "Changez d'abord votre mot de passe provisoire.")
    if len(name) < 2:
        raise HTTPException(400, "Indiquez un nom complet.")
    with db() as c:
        edit_login(c, a["patient_id"], body.username)
        check_health(body.birth_year, body.diabetes_since)
        c.execute("UPDATE patients SET name = ?, birth_year = ?, diabetes = ?, diabetes_since = ? WHERE id = ?", (name, body.birth_year, body.diabetes, body.diabetes_since, a["patient_id"]))
        p = c.execute("SELECT p.code, a.username FROM patients p JOIN patient_accounts a ON a.patient_id = p.id WHERE p.id = ?", (a["patient_id"],)).fetchone()
        log(c, p["code"], "Informations modifiées par le patient", p["code"])
    return dict(name=name, username=p["username"])


@router.post("/portal/delete")
def delete_patient_me(body: Confirm, response: Response, a=Depends(current_patient)):
    _check(body.password, a)
    with db() as c:
        archived = delete_patient(c, a["patient_id"])
    response.delete_cookie(COOKIE, path="/")
    return dict(archived=archived)
