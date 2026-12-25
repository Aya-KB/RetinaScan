"""Espace administrateur : comptes des médecins, accès des patients, journal d'activité, sauvegarde.
Il ne renvoie aucune image ni aucun résultat médical (sauf la sauvegarde, qui est une copie complète des données)."""
import datetime as dt
import secrets
import shutil
import sqlite3
import tempfile
import zipfile
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from starlette.background import BackgroundTask

from api.clinic import DB, FILES, SetupIn, _create_doctor, _hash, current_admin, db, log, now

router = APIRouter(prefix="/api/admin")


class DoctorIn(BaseModel):
    username: str = Field(min_length=3, max_length=40, pattern=r"^[A-Za-z0-9_.-]+$")
    name: str = Field(min_length=2, max_length=80)
    is_admin: bool = False


class DoctorPatch(BaseModel):
    is_admin: Optional[bool] = None
    active: Optional[bool] = None


@router.get("/overview")
def overview(doc=Depends(current_admin)):
    today = dt.date.today()
    days = [(today - dt.timedelta(d)).isoformat() for d in range(13, -1, -1)]
    with db() as c:
        one = lambda q: c.execute(q).fetchone()[0]
        per_day = dict(c.execute("SELECT substr(created_at, 1, 10), COUNT(*) FROM exams WHERE created_at >= ? GROUP BY 1", (days[0],)).fetchall())
        out = dict(doctors=one("SELECT COUNT(*) FROM doctors WHERE active = 1"), disabled=one("SELECT COUNT(*) FROM doctors WHERE active = 0"),
                   patients=one("SELECT COUNT(*) FROM patients"), accounts=one("SELECT COUNT(*) FROM patient_accounts"),
                   exams=one("SELECT COUNT(*) FROM exams"), pending=one("SELECT COUNT(*) FROM exams WHERE status = 'pending'"))
    files = [p.stat().st_size for p in FILES.rglob("*") if p.is_file()] if FILES.exists() else []
    return dict(out, days=[dict(day=d, exams=per_day.get(d, 0)) for d in days], storage=DB.stat().st_size + sum(files))


# ----------------------------------------------------------------------------- comptes des médecins
@router.get("/doctors")
def list_doctors(doc=Depends(current_admin)):
    with db() as c:
        rows = c.execute("SELECT id, username, name, is_admin, active, must_change, last_login, created_at, "
                         "(SELECT COUNT(*) FROM reviews r WHERE r.doctor_id = d.id) AS reviews FROM doctors d ORDER BY active DESC, name").fetchall()
    return [dict(r, is_admin=bool(r["is_admin"]), active=bool(r["active"]), must_change=bool(r["must_change"]), me=r["id"] == doc["id"]) for r in rows]


@router.post("/doctors")
def create_doctor(body: DoctorIn, doc=Depends(current_admin)):
    """Le mot de passe provisoire n'est renvoyé qu'une fois ; le médecin le change à sa première connexion."""
    password = secrets.token_urlsafe(9)
    with db() as c:
        if c.execute("SELECT 1 FROM doctors WHERE username = ? COLLATE NOCASE", (body.username,)).fetchone():
            raise HTTPException(409, "Cet identifiant existe déjà.")
        row = _create_doctor(c, SetupIn(username=body.username, name=body.name.strip(), password=password), body.is_admin)
        c.execute("UPDATE doctors SET must_change = 1 WHERE id = ?", (row["id"],))
        log(c, doc["name"], "Compte médecin créé", row["username"])
    return dict(username=row["username"], password=password)


def _other(c, did, doc):
    """Compte visé. Un administrateur n'agit pas sur le sien : il reste donc toujours au moins un administrateur actif."""
    if did == doc["id"]:
        raise HTTPException(400, "Vous ne pouvez pas modifier votre propre compte ici.")
    row = c.execute("SELECT * FROM doctors WHERE id = ?", (did,)).fetchone()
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
        log(c, doc["name"], "Mot de passe médecin réinitialisé", row["username"])
    return dict(username=row["username"], password=password)


@router.patch("/doctors/{did}")
def update_doctor(did: int, body: DoctorPatch, doc=Depends(current_admin)):
    """Désactivation plutôt que suppression : les validations déjà signées par le médecin restent traçables."""
    with db() as c:
        row = _other(c, did, doc)
        if body.active is not None and body.active != bool(row["active"]):
            c.execute("UPDATE doctors SET active = ? WHERE id = ?", (int(body.active), did))
            if not body.active:
                c.execute("DELETE FROM sessions WHERE doctor_id = ?", (did,))
            log(c, doc["name"], "Compte réactivé" if body.active else "Compte désactivé", row["username"])
        if body.is_admin is not None and body.is_admin != bool(row["is_admin"]):
            c.execute("UPDATE doctors SET is_admin = ? WHERE id = ?", (int(body.is_admin), did))
            log(c, doc["name"], "Droit administrateur donné" if body.is_admin else "Droit administrateur retiré", row["username"])
    return dict(ok=True)


# ----------------------------------------------------------------------------- accès des patients (création et retrait : api/portal.py)
@router.get("/accounts")
def list_accounts(doc=Depends(current_admin)):
    with db() as c:
        rows = c.execute("SELECT p.id, p.code, p.name, a.username, a.must_change, a.created_at FROM patients p "
                         "LEFT JOIN patient_accounts a ON a.patient_id = p.id ORDER BY p.code").fetchall()
    return [dict(r, must_change=bool(r["must_change"])) for r in rows]


# ----------------------------------------------------------------------------- journal et sauvegarde
@router.get("/journal")
def journal(doc=Depends(current_admin)):
    with db() as c:
        return [dict(r) for r in c.execute("SELECT * FROM journal ORDER BY id DESC LIMIT 300").fetchall()]


@router.get("/backup")
def backup(doc=Depends(current_admin)):
    """Archive ZIP : copie cohérente de la base (sans les sessions ouvertes) et images des examens."""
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
    except Exception:
        shutil.rmtree(tmp, ignore_errors=True)
        raise
    return FileResponse(tmp / "backup.zip", media_type="application/zip", filename=f"retinascan_{now()[:10]}.zip",
                        headers={"Cache-Control": "no-store"}, background=BackgroundTask(shutil.rmtree, tmp, ignore_errors=True))
