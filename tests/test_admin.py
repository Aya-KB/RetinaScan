"""Espace administrateur : droits, cycle de vie d'un compte, journal, sauvegarde, anciennes bases."""
import io
import os
import sqlite3
import subprocess
import sys
import zipfile

import pytest
from tests.conftest import PRO
from fastapi.testclient import TestClient

@pytest.fixture
def admin(client):
    return client


def other():
    from api.main import app
    return TestClient(app)


def ask_account(c, name, number="", space="doctor", password="monmotdepasse", proof=None, **changes):
    """Demande de compte : un médecin joint ses preuves, un administrateur non."""
    from tests.conftest import fake_fundus, png
    data, files = dict(name=name, password=password), None
    if space == "doctor":
        data.update(dict(PRO, order_number=number), **changes)
        files = dict(proof=("carte.png", png(fake_fundus(1)) if proof is None else proof))
    return c.post(f"/api/auth/register?space={space}", data=data, files=files)


CHECKED = dict(name_ok=True, order_ok=True, document_ok=True)


def account(admin, name):
    return next(d for d in admin.get("/api/admin/doctors").json() if d["name"] == name)


def test_doctor_life_cycle(admin):
    login = admin.post("/api/admin/doctors", json=dict(PRO, name="Dr Nadia Élan", order_number="NAD-100", seen=True)).json()
    assert admin.post("/api/admin/doctors", json=dict(PRO, name="nadia  ELAN", order_number="NAD-101", seen=True)).status_code == 409
    did = account(admin, "Dr Nadia Élan")["id"]
    d = other()
    assert d.post("/api/auth/login", json=login).json()["must_change"]
    assert d.get("/api/patients").status_code == 403                        # mot de passe provisoire à changer
    assert d.post("/api/auth/password", json=dict(current="faux", new="nouveaumotdepasse")).status_code == 400
    assert d.post("/api/auth/password", json=dict(current=login["password"], new="nouveaumotdepasse")).status_code == 200
    assert d.get("/api/patients").status_code == 200
    for url in ("overview", "doctors", "accounts", "journal"):     # un médecin n'est pas administrateur
        assert d.get(f"/api/admin/{url}").status_code == 401
        assert other().get(f"/api/admin/{url}").status_code == 401
    assert d.post("/api/admin/backup", json=dict(password="motdepasse-long")).status_code == 401
    assert d.patch(f"/api/admin/doctors/{did}", json=dict(name="Pirate")).status_code == 401
    admin.patch(f"/api/admin/doctors/{did}", json=dict(active=False))
    assert d.get("/api/patients").status_code == 401                        # session fermée tout de suite
    new = dict(name="nadia elan", password="nouveaumotdepasse")
    assert d.post("/api/auth/login", json=new).status_code == 403
    admin.patch(f"/api/admin/doctors/{did}", json=dict(active=True))
    assert d.post("/api/auth/login", json=new).status_code == 200 and d.get("/api/patients").status_code == 200
    reset = admin.post(f"/api/admin/doctors/{did}/reset").json()
    assert d.get("/api/patients").status_code == 401
    assert d.post("/api/auth/login", json=new).status_code == 401
    assert d.post("/api/auth/login", json=reset).status_code == 200


def test_doctor_and_admin_are_separate(admin):
    """Un compte n'ouvre que son espace, et les deux sessions ne se mélangent pas."""
    boss, doc = dict(name="Admin Test", password="motdepasse"), dict(name="Dr Test", password="motdepasse")
    c = other()
    assert c.post("/api/auth/login", json=boss).status_code == 403 and c.post("/api/auth/login?space=admin", json=doc).status_code == 403
    assert c.post("/api/auth/login?space=admin", json=boss).status_code == 200
    assert c.get("/api/admin/overview").status_code == 200
    for url in ("patients", "exams", "alerts", "learning", "library"):       # l'administrateur ne lit aucun dossier
        assert c.get(f"/api/{url}").status_code == 401
    assert c.get("/api/auth/status").json()["user"] is None and c.get("/api/auth/status?space=admin").json()["user"]["name"] == "Admin Test"
    new = c.post("/api/admin/patients", json=dict(code="ADMIN-2")).json()     # il crée un accès sans ouvrir le dossier
    assert new["username"] == "ADMIN-2" and new["password"]
    assert c.post("/api/admin/patients", json=dict(code="ADMIN-3", diabetes="Type 2")).status_code == 422      # ni saisir une donnée médicale
    assert c.post("/api/auth/login", json=doc).status_code == 200 and c.get("/api/patients").status_code == 200
    c.post("/api/auth/logout")
    assert c.get("/api/patients").status_code == 401 and c.get("/api/admin/overview").status_code == 200
    second = admin.post("/api/admin/doctors", json=dict(name="Second Admin", is_admin=True)).json()
    assert other().post("/api/auth/login", json=second).status_code == 403


def test_account_requests(admin):
    """« Créer un compte » : rien ne s'ouvre avant l'accord d'un administrateur."""
    for space, page, name in (("doctor", "patients", "Dr Demande"), ("admin", "admin/overview", "Chef Demande")):
        me, c = dict(name=name, password="monmotdepasse"), other()
        assert ask_account(c, name, "DEM-200", space, password="court").status_code == 422
        assert ask_account(c, name, "DEM-200", space).json() == dict(pending=True)
        assert ask_account(c, name, "DEM-201", space).status_code == 409
        r = c.post(f"/api/auth/login?space={space}", json=me)
        assert r.status_code == 403 and "attend" in r.json()["detail"] and c.get(f"/api/{page}").status_code == 401
        row = account(admin, name)
        assert row["pending"] and not row["active"] and row["is_admin"] == (space == "admin")
        assert c.patch(f"/api/admin/doctors/{row['id']}", json=dict(active=True)).status_code == 401      # il ne s'accepte pas lui-même
        if space == "doctor":
            assert admin.patch(f"/api/admin/doctors/{row['id']}", json=dict(active=True)).status_code == 400      # pas sans contrôle
            assert admin.post(f"/api/admin/doctors/{row['id']}/accept", json=CHECKED).status_code == 200
        else:
            assert admin.patch(f"/api/admin/doctors/{row['id']}", json=dict(active=True)).status_code == 200
        assert c.post(f"/api/auth/login?space={space}", json=me).status_code == 200 and c.get(f"/api/{page}").status_code == 200
        assert admin.post(f"/api/admin/doctors/{row['id']}/refuse", json=dict(reason="Trop tard")).status_code == 400      # accepté : ne se supprime plus
        admin.patch(f"/api/admin/doctors/{row['id']}", json=dict(active=False))
    ask_account(other(), "Dr Refus", "REF-300")
    assert admin.post(f"/api/admin/doctors/{account(admin, 'Dr Refus')['id']}/refuse", json=dict(reason="Document illisible")).status_code == 200
    assert other().post("/api/auth/login", json=dict(name="Dr Refus", password="monmotdepasse")).status_code == 401


def test_request_tracking(admin):
    """La réponse de l'administrateur n'est visible que dans le navigateur qui a fait la demande."""
    follow = lambda c, space="doctor": c.get(f"/api/auth/status?space={space}").json()["request"]
    yes, no, stranger = other(), other(), other()
    for c, name, number in ((yes, "Dr Suivi Oui", "SUI-401"), (no, "Dr Suivi Non", "SUI-402")):
        ask_account(c, name, number)
        assert follow(c) == dict(name=name, state="pending", reason=None) and follow(c, "admin") is None
    assert follow(stranger) is None
    assert admin.post(f"/api/admin/doctors/{account(admin, 'Dr Suivi Oui')['id']}/accept", json=CHECKED).status_code == 200
    assert admin.post(f"/api/admin/doctors/{account(admin, 'Dr Suivi Non')['id']}/refuse", json=dict(reason="Document illisible")).status_code == 200
    assert follow(yes)["state"] == "accepted" and (follow(no)["state"], follow(no)["reason"]) == ("refused", "Document illisible") and follow(stranger) is None
    assert yes.post("/api/auth/login", json=dict(name="Dr Suivi Oui", password="monmotdepasse")).status_code == 200
    assert follow(yes) is None                              # connecté : le message disparaît
    assert no.delete("/api/auth/request").status_code == 200 and follow(no) is None
    shared = other()                                        # un autre médecin se connecte sur le même navigateur
    ask_account(shared, "Dr Suivi Partage", "SUI-403")
    login = lambda: shared.post("/api/auth/login", json=dict(name="Dr Suivi Oui", password="monmotdepasse")).status_code
    assert login() == 200 and follow(shared)["state"] == "pending"      # sans réponse : le suivi reste
    assert admin.post(f"/api/admin/doctors/{account(admin, 'Dr Suivi Partage')['id']}/accept", json=CHECKED).status_code == 200
    assert follow(shared)["state"] == "accepted" and login() == 200 and follow(shared) is None


def test_doctor_must_prove_who_he_is(admin):
    """Un nom ne suffit pas : preuves obligatoires, contrôle de l'administrateur, justificatif privé."""
    c, name = other(), "Dr Preuve"
    for bad in (dict(specialty="Magicien"), dict(number="abc"), dict(workplace=""), dict(city=" "), dict(contact="rien"), dict(proof=b"MZ faux document"), dict(proof=b"\x89PNG abime")):
        assert ask_account(c, name, **{"number": "PRE-500", **bad}).status_code == 400, bad
    assert c.post("/api/auth/register", data=dict(PRO, name=name, password="monmotdepasse", order_number="PRE-500")).status_code == 400      # sans justificatif
    assert ask_account(c, name, "PRE-500", proof=b"%PDF-1.4 exemple").status_code == 200
    assert ask_account(other(), "Dr Copieur", "pre 500").status_code == 409      # numéro d'Ordre déjà pris
    row = account(admin, name)
    url = f"/api/admin/doctors/{row['id']}"
    assert row["proof"] == "pdf" and row["order_number"] == "PRE-500" and row["verified_at"] is None
    seen = admin.get(f"{url}/proof")
    assert seen.content == b"%PDF-1.4 exemple" and seen.headers["content-type"] == "application/pdf"
    doctor = other()
    doctor.post("/api/auth/login", json=dict(name="Dr Test", password="motdepasse"))
    assert c.get(f"{url}/proof").status_code == doctor.get(f"{url}/proof").status_code == 401      # ni le demandeur ni un autre médecin
    assert admin.post(f"{url}/accept", json=dict(CHECKED, order_ok=False)).status_code == 400
    assert admin.post(f"{url}/refuse", json=dict(reason=" ")).status_code == 400
    assert admin.post(f"{url}/accept", json=CHECKED).status_code == 200
    row = account(admin, name)
    assert row["active"] and row["verified_by"] == "Admin Test" and row["verified_at"]
    from api.clinic import PROOFS
    before = len(list(PROOFS.iterdir()))
    ask_account(other(), "Dr Efface", "EFF-600")
    assert len(list(PROOFS.iterdir())) == before + 1
    admin.post(f"/api/admin/doctors/{account(admin, 'Dr Efface')['id']}/refuse", json=dict(reason="Nom différent"))
    assert len(list(PROOFS.iterdir())) == before                            # refus : le document est effacé
    assert ask_account(other(), "Dr Efface", "EFF-600").status_code == 200      # et la demande peut être refaite


def test_old_doctor_can_be_verified(admin):
    """Comptes ouverts avant la demande de preuves : utilisables, « non vérifiés » jusqu'au contrôle de l'administrateur."""
    from api.clinic import db
    did = account(admin, "Dr Test")["id"]
    with db() as c:
        c.execute("UPDATE doctors SET order_number = NULL, verified_at = NULL, verified_by = NULL WHERE id = ?", (did,))
    pro = dict(PRO, order_number="OLD-700")
    assert admin.get("/api/patients").status_code == 200
    assert admin.put(f"/api/admin/doctors/{did}/pro", json=pro).status_code == 400      # justificatif non contrôlé
    assert admin.put(f"/api/admin/doctors/{did}/pro", json=dict(pro, seen=True)).status_code == 200
    assert account(admin, "Dr Test")["verified_by"] == "Admin Test"
    assert admin.post("/api/admin/doctors", json=dict(name="Dr Sans Preuve")).status_code == 400


def test_admin_cannot_lock_himself_out(admin):
    me = account(admin, "Admin Test")["id"]
    assert admin.patch(f"/api/admin/doctors/{me}", json=dict(active=False)).status_code == 400
    assert admin.post(f"/api/admin/doctors/{me}/reset").status_code == 400
    assert admin.patch("/api/admin/doctors/9999", json=dict(active=False)).status_code == 404


def test_accounts_journal_overview(admin):
    pid = admin.post("/api/patients", json=dict(code="ADMIN-1")).json()["id"]
    row = lambda: next(a for a in admin.get("/api/admin/accounts").json() if a["id"] == pid)
    assert row()["username"] is None
    password = admin.post(f"/api/patients/{pid}/access").json()["password"]
    assert row()["username"] == "ADMIN-1" and row()["must_change"]
    before = admin.get("/api/admin/overview").json()
    admin.post(f"/api/patients/{pid}/archive")
    after = admin.get("/api/admin/overview").json()
    assert (after["patients"], after["accounts"]) == (before["patients"] - 1, before["accounts"] - 1) and len(after["days"]) == 14
    lines = admin.get("/api/admin/journal").json()
    assert lines[0]["action"] == "Dossier archivé" and "ADMIN-1" in lines[0]["detail"]
    assert password not in str(lines)


def test_backup(admin, tmp_path):
    from api import vault
    assert admin.post("/api/admin/backup", json=dict(password="court")).status_code == 422
    raw = admin.post("/api/admin/backup", json=dict(password="motdepasse-long")).content
    assert raw.startswith(vault.MAGIC) and b"SQLite" not in raw and b"clinic.db" not in raw
    out = io.BytesIO()
    vault.decrypt(io.BytesIO(raw), out, "motdepasse-long")
    z = zipfile.ZipFile(out)
    assert z.testzip() is None
    z.extract("clinic.db", tmp_path)
    con = sqlite3.connect(tmp_path / "clinic.db")
    assert con.execute("SELECT COUNT(*) FROM doctors").fetchone()[0] >= 1
    assert con.execute("SELECT COUNT(*) FROM sessions").fetchone()[0] == 0
    con.close()
    assert admin.get("/api/admin/overview").status_code == 200               # la vraie base garde ses sessions


@pytest.mark.parametrize("size", (0, 1, 2 ** 20 - 1, 2 ** 20, 2 ** 20 + 1, 3 * 2 ** 20))
def test_encryption(size):
    """Aller-retour à toutes les tailles limites ; fichier modifié, coupé, réordonné ou mauvais mot de passe : refusé."""
    from api import vault
    data, enc = os.urandom(size), io.BytesIO()
    vault.encrypt(io.BytesIO(data), enc, "bon mot de passe")
    raw, out = enc.getvalue(), io.BytesIO()
    vault.decrypt(io.BytesIO(raw), out, "bon mot de passe")
    assert out.getvalue() == data
    head, block = len(vault.MAGIC) + 23, vault.BLOCK + vault.TAG
    bad = [(raw, "autre"), (raw[:-1] + bytes([raw[-1] ^ 1]), "bon mot de passe"), (raw[:-1], "bon mot de passe"), (raw[:20], "bon mot de passe")]
    if size > 2 * vault.BLOCK:
        bad += [(raw[:head + 2 * block], "bon mot de passe"),                # dernier bloc retiré
                (raw[:head] + raw[head + block:head + 2 * block] + raw[head:head + block] + raw[head + 2 * block:], "bon mot de passe")]
    for r, p in bad:
        with pytest.raises(vault.BadBackup):
            vault.decrypt(io.BytesIO(r), io.BytesIO(), p)


def test_old_database_is_upgraded(tmp_path):
    """Une base créée avant l'espace admin garde ses comptes, actifs."""
    con = sqlite3.connect(tmp_path / "clinic.db")
    con.executescript("""CREATE TABLE doctors(id INTEGER PRIMARY KEY, username TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
      salt BLOB NOT NULL, pw_hash TEXT NOT NULL, is_admin INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
      CREATE TABLE patients(id INTEGER PRIMARY KEY, code TEXT UNIQUE NOT NULL, name TEXT, birth_year INTEGER, diabetes TEXT, created_by INTEGER, created_at TEXT NOT NULL);
      INSERT INTO patients(code, created_at) VALUES ('VIEUX', '2026-01-01');
      INSERT INTO doctors VALUES (1, 'ancien', 'Dr Ancien', x'00', 'x', 1, '2026-01-01'), (2, 'suivi', 'Dr Suivi', x'00', 'x', 0, '2026-01-01');
      INSERT INTO patients(code, created_by, created_at) VALUES ('A-2', 2, '2026-01-01'), ('A-1', 1, '2026-01-01');""")
    con.close()
    code = "import api.clinic as k\nwith k.db() as c: \n r = c.execute('SELECT * FROM doctors').fetchone()\n print(r['username'], r['active'], r['must_change'], len(k._by_name(c, 'Dr Ancien')), [r[0] for r in c.execute('SELECT doctor_id FROM live_patients ORDER BY code')])"
    r = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, env=dict(os.environ, PFA_CLINIC_DIR=str(tmp_path)))
    assert r.stdout.strip() == "ancien 1 0 1 [None, 2, None]", r.stderr
