"""Modifier et supprimer : par la personne dans « Mon compte », ou par l'administrateur ; les comptes rendus signés restent complets."""
import sqlite3

import pytest
from fastapi.testclient import TestClient

from tests.conftest import PRO, agree, fake_fundus, new_patient, open_doctor, png

PW = "nouveaumotdepasse"


def browser():
    from api.main import app
    return TestClient(app)


def rows(sql, *args):
    from api.clinic import DB
    con = sqlite3.connect(DB)
    try:
        return con.execute(sql, args).fetchall()
    finally:
        con.close()


def staff(client, name, number):
    """Médecin accepté par l'administrateur, connecté dans son navigateur."""
    d = browser()
    return d, open_doctor(client, d, name, number, PW)


def find(client, name):
    return next((d for d in client.get("/api/admin/doctors").json() if d["name"] == name), None)


def patient(email, doctor=None):
    p = browser()
    assert p.post("/api/portal/register", json=dict(name="Patient Test", username=email, password=PW)).status_code == 200
    if doctor:
        agree(p, doctor)
    return p, rows("SELECT patient_id FROM patient_accounts WHERE username = ?", email)[0][0]


def test_doctor_username_is_not_his_name(client):
    """L'identifiant sert à se connecter ; seul le nom est affiché."""
    from api.clinic import DB, apply_schemas
    d, did = staff(client, "Dr Ident Un", "IDE-101")
    ask = dict(PRO, name="Dr Ident Deux", username="ident.un@gmail.com", order_number="IDE-102", password=PW)
    send = lambda **k: browser().post("/api/auth/register", data=dict(ask, **k), files=dict(proof=("c.png", png(fake_fundus(1)), "image/png"))).status_code
    assert send() == 409 and send(username="ident") == 400 and send(username="") == 400 and send(name="ident@gmail.com", username="ident.deux@gmail.com") == 400
    me = d.get("/api/auth/status").json()["user"]
    assert (me["name"], me["username"]) == ("Dr Ident Un", "ident.un@gmail.com")
    assert d.put("/api/auth/profile", json=dict(PRO, name="Dr Ident Un", username="Autre.Un@gmail.com", order_number="IDE-101")).json()["user"]["username"] == "autre.un@gmail.com"
    log = lambda who: browser().post("/api/auth/login", json=dict(name=who, password=PW)).status_code
    assert log("autre.un@gmail.com") == 200 and log("ident.un@gmail.com") == 401
    con = sqlite3.connect(DB)      # ancien compte : adresse écrite à la place du nom
    con.execute("UPDATE doctors SET name = 'ancien@gmail.com', username = 'ancien@gmail.com' WHERE id = ?", (did,)); con.commit(); con.close()
    apply_schemas()
    assert (find(client, "Ancien") or {}).get("username") == "ancien@gmail.com" and log("ancien@gmail.com") == 200


def exam(d, pid):
    return d.post(f"/api/patients/{pid}/exams", files=dict(file=("i.png", png(fake_fundus(3, 2)), "image/png")), data=dict(eye="Œil droit")).json()["id"]


def test_doctor_edits_himself(client):
    d, did = staff(client, "Dr Modif Un", "MOD-101")
    me = dict(PRO, name="Dr Modif Un", order_number="MOD-101")
    r = d.put("/api/auth/profile", json=dict(me, city="Salé"))
    assert r.status_code == 200 and not r.json()["again"] and find(client, "Dr Modif Un")["city"] == "Salé" and find(client, "Dr Modif Un")["verified_at"]
    assert d.put("/api/auth/profile", json=dict(me, order_number="x")).status_code == 400
    assert d.put("/api/auth/profile", json=dict(me, order_number=find(client, "Dr Test")["order_number"])).status_code == 409
    assert d.put("/api/auth/profile", json=dict(me, name="dr test")).status_code == 409
    client.delete("/api/admin/alerts")
    assert d.put("/api/auth/profile", json=dict(me, order_number="MOD-999")).json()["again"]           # à vérifier de nouveau, et signalé
    assert not find(client, "Dr Modif Un")["verified_at"] and any(a["action"] == "Compte modifié" for a in client.get("/api/admin/alerts").json())
    assert client.put(f"/api/admin/doctors/{did}/pro", json=dict(seen=True, order_number="PIRATE-1")).status_code == 200      # il note son contrôle, sans rien changer
    assert find(client, "Dr Modif Un")["verified_at"] and find(client, "Dr Modif Un")["order_number"] == "MOD-999"
    assert d.put("/api/auth/profile", json=dict(me, name="Dr Modif Deux", order_number="MOD-999")).status_code == 200
    assert browser().post("/api/auth/login", json=dict(name="modif deux", password=PW)).status_code == 200
    assert d.put(f"/api/admin/doctors/{did}/pro", json=dict(seen=True)).status_code == 401 and browser().put("/api/auth/profile", json=me).status_code == 401


def test_unused_doctor_is_erased(client):
    d, did = staff(client, "Dr Vide", "VID-100")
    _, pid = patient("vide@gmail.com", "Dr Vide")
    assert d.post("/api/auth/delete", json=dict(password="faux")).status_code == 400 and find(client, "Dr Vide")
    assert d.post("/api/auth/delete", json=dict(password=PW)).status_code == 200
    assert not rows("SELECT 1 FROM doctors WHERE id = ?", did) and d.get("/api/patients").status_code == 401
    assert rows("SELECT doctor_id FROM patients WHERE id = ?", pid) == [(None,)]
    staff(client, "Dr Vide", "VID-100")      # le nom et le numéro peuvent resservir


def test_signed_reports_survive_their_doctor(client):
    d, did = staff(client, "Dr Parti", "PAR-100")
    p, pid = patient("parti@gmail.com", "Dr Parti")
    eid = exam(d, pid)
    assert d.post(f"/api/exams/{eid}/review", json=dict(action="correct", comment="Avis", final_detected=True, final_grade=2)).status_code == 200
    slot = p.get("/api/portal/appointments").json()["slots"][0]
    at = f"{slot['day']}T{slot['times'][0]}"
    assert p.post("/api/portal/appointments", json=dict(at=at, reason="Autre")).status_code == 200
    assert client.delete(f"/api/admin/doctors/{did}").status_code == 200
    assert find(client, "Dr Parti") is None and d.get("/api/patients").status_code == 401
    assert browser().post("/api/auth/login", json=dict(name="Dr Parti", password=PW)).status_code == 401
    assert rows("SELECT name, active, order_number, contact, proof FROM doctors WHERE id = ?", did) == [("Dr Parti", 0, None, None, None)]
    assert p.get("/api/portal/record").json()["exams"][0]["reviewed_by"] == "Dr Parti"      # le compte rendu garde son nom
    assert rows("SELECT state FROM appointments WHERE patient_id = ?", pid) == [("cancelled",)]
    assert p.get("/api/portal/status").json()["user"]["choose"]                              # le patient choisit un autre médecin
    from api.clinic import DB, apply_schemas
    apply_schemas()      # au redémarrage, le dossier ne revient à personne
    assert rows("SELECT doctor_id FROM patients WHERE id = ?", pid) == [(None,)]
    assert client.delete(f"/api/admin/doctors/{did}").status_code == 404
    staff(client, "Dr Parti", "PAR-100")


def test_only_one_admin(client):
    """Personne ne peut créer un deuxième administrateur, et le seul ne peut pas se supprimer."""
    from api.clinic import SetupIn, _create_doctor, db
    admins = lambda: [d for d in client.get("/api/admin/doctors").json() if d["is_admin"]]
    assert len(admins()) == 1 and admins()[0]["me"]
    ask = browser().post("/api/auth/register?space=admin", data=dict(name="Chef Pirate", password=PW))
    assert ask.status_code == 403 and "seul" in ask.json()["detail"]
    assert browser().post("/api/auth/setup", json=dict(name="Chef Pirate", password=PW)).status_code == 403
    assert client.delete(f"/api/admin/doctors/{admins()[0]['id']}").status_code == 400
    assert client.post("/api/auth/delete?space=admin", json=dict(password="motdepasse")).status_code == 400
    with db() as c:      # deuxième compte ouvert avec une ancienne version : il peut être supprimé
        old = _create_doctor(c, SetupIn(name="Admin Ancien", username="admin.ancien@gmail.com", password=PW), True)["id"]
    assert client.delete(f"/api/admin/doctors/{old}").status_code == 200 and len(admins()) == 1


def test_patient_edits_and_leaves(client):
    p, pid = patient("part.seul@gmail.com", "Dr Test")
    body = dict(name="Nouveau Nom", username="nouvelle@gmail.com", birth_year=1970)
    assert p.put("/api/portal/profile", json=dict(body, username="pasunmail")).status_code == 400
    assert p.put("/api/portal/profile", json=dict(body, username="vide@gmail.com")).status_code == 409
    assert p.put("/api/portal/profile", json=body).json() == dict(name="Nouveau Nom", username="nouvelle@gmail.com")
    assert p.get("/api/portal/record").json()["patient"]["birth_year"] == 1970
    assert browser().post("/api/portal/login", json=dict(username="nouvelle@gmail.com", password=PW)).status_code == 200
    p.post("/api/portal/chats", json={})
    assert p.post("/api/portal/delete", json=dict(password="faux")).status_code == 400
    assert p.post("/api/portal/delete", json=dict(password=PW)).json() == dict(archived=False)      # dossier vide : effacé
    assert not rows("SELECT 1 FROM patients WHERE id = ?", pid) and p.get("/api/portal/record").status_code == 401
    assert not rows("SELECT 1 FROM journal WHERE patient_id = ?", pid)


def test_patient_with_exams_goes_to_archives(client):
    p, pid = patient("suivi@gmail.com", "Dr Test")
    eid = exam(client, pid)
    assert p.post("/api/portal/delete", json=dict(password=PW)).json() == dict(archived=True)
    assert not rows("SELECT 1 FROM patient_accounts WHERE patient_id = ?", pid) and rows("SELECT 1 FROM exams WHERE id = ?", eid)
    assert any(x["id"] == pid and x["archived_by"] == "Patient" for x in client.get("/api/archives").json()["patients"])
    assert any(x["id"] == pid for x in client.get("/api/admin/archives").json())
    assert client.post(f"/api/admin/patients/{pid}/restore").status_code == 200 and client.post(f"/api/admin/patients/{pid}/restore").status_code == 404
    assert client.delete(f"/api/admin/patients/{pid}").json() == dict(archived=True) and client.delete(f"/api/admin/patients/{pid}").status_code == 404
    patient("suivi@gmail.com")      # l'adresse peut resservir, pour un nouveau dossier


def test_admin_only_views_and_deletes(client):
    """L'administrateur ne peut ni ajouter ni modifier un compte : le serveur n'a plus ces commandes."""
    d, did = staff(client, "Dr Intact", "INT-100")
    p, pid = patient("intact@gmail.com", "Dr Intact")
    before = (find(client, "Dr Intact"), rows("SELECT * FROM patients WHERE id = ?", pid))
    pro = dict(PRO, name="Dr Pirate", order_number="PIR-100", seen=True, active=False)
    for call, url, body in ((client.post, "doctors", pro), (client.put, f"doctors/{did}", pro), (client.patch, f"doctors/{did}", pro),
                            (client.post, "patients", dict(name="Pirate")), (client.patch, f"patients/{pid}", dict(code="X-1", name="Pirate")),
                            (client.put, f"patients/{pid}/doctor", dict(doctor_id=did)), (client.patch, f"accounts/{pid}", dict(active=False))):
        assert call(f"/api/admin/{url}", json=body).status_code in (404, 405), url
    assert client.delete(f"/api/admin/patients/{pid}/access").status_code in (404, 405)
    assert (find(client, "Dr Intact"), rows("SELECT * FROM patients WHERE id = ?", pid)) == before and find(client, "Dr Pirate") is None
    alone = new_patient(name="Sans Acces")
    assert client.post(f"/api/admin/patients/{alone}/access").status_code == 404      # il ne crée pas d'accès
    new = client.post(f"/api/admin/patients/{pid}/access").json()                     # mais il dépanne un mot de passe oublié
    assert new["username"] == "intact@gmail.com" and p.get("/api/portal/record").status_code == 401
    assert browser().post("/api/portal/login", json=new).status_code == 200
    assert client.delete(f"/api/admin/patients/{pid}").json() == dict(archived=False) and client.delete(f"/api/admin/doctors/{did}").status_code == 200


def test_doctor_only_reads_the_identity(client):
    """Le médecin n'ajoute pas de patient, ne change pas ses informations et ne touche pas à son accès. La bibliothèque n'existe plus."""
    p, pid = patient("lecture@gmail.com", "Dr Test")
    before = rows("SELECT * FROM patients WHERE id = ?", pid), rows("SELECT * FROM patient_accounts WHERE patient_id = ?", pid)
    for method, url in (("POST", "patients"), ("PUT", f"patients/{pid}"), ("PUT", f"patients/{pid}/clinical"), ("GET", f"patients/{pid}/access"), ("POST", f"patients/{pid}/access"),
                        ("DELETE", f"patients/{pid}/access"), ("GET", "library"), ("POST", "library")):
        assert client.request(method, f"/api/{url}", json=dict(name="Pirate", diabetes_since=2001)).status_code in (404, 405), (method, url)
    assert (rows("SELECT * FROM patients WHERE id = ?", pid), rows("SELECT * FROM patient_accounts WHERE patient_id = ?", pid)) == before
    assert client.get(f"/api/patients/{pid}").json()["patient"]["name"] == "Patient Test" and p.get("/api/portal/record").status_code == 200


def test_assistant_use_and_history(client):
    """L'administrateur voit combien de conversations et d'avis, et les opérations de chaque personne, jamais les textes."""
    p, pid = patient("avis@gmail.com", "Dr Test")
    d, did = staff(client, "Dr Avis", "AVI-100")
    secret = "Ma question très personnelle"
    first = p.post("/api/portal/chats", json=dict(text=secret)).json()
    question, answer = [m["id"] for m in first["messages"]]
    p.post("/api/portal/chats", json=dict(text="Comment protéger mes yeux ?", chat=first["chat"]["id"]))
    vote = lambda who, url, v: who.put(url, json=dict(vote=v)).status_code
    mine = f"/api/portal/chats/messages/{answer}/vote"
    assert [vote(p, mine, 1), vote(p, mine, 1), vote(p, mine, 2), vote(p, f"/api/portal/chats/messages/{question}/vote", 1)] == [200, 200, 422, 404]
    other, _ = patient("avis.autre@gmail.com", "Dr Test")
    assert vote(other, mine, -1) == 404 and vote(browser(), mine, -1) == 401
    assert p.get(f"/api/portal/chats/{first['chat']['id']}").json()["messages"][1]["vote"] == 1
    said = d.post("/api/chats", json=dict(text="Quelles sont les limites du modèle ?")).json()
    assert vote(d, f"/api/chats/messages/{said['messages'][1]['id']}/vote", -1) == 200
    r = client.get("/api/admin/assistant")
    use = {(x["role"], x["id"]): (x["chats"], x["questions"], x["likes"], x["dislikes"]) for x in r.json()}
    assert use["patient", pid] == (1, 2, 1, 0) and use["doctor", did] == (1, 1, 0, 1) and "personnelle" not in r.text
    lines = lambda **k: client.get("/api/admin/journal", params=k)
    did_what = [x["action"] for x in lines(role="patient", person=pid).json()]
    assert did_what.count("Réponse de l'assistant aimée") == 1 and "Conversation commencée" in did_what and "personnelle" not in lines().text
    assert {x["actor"] for x in lines(role="doctor", person=did).json()} == {"Dr Avis"} and all(x["role"] == "patient" for x in lines(role="patient").json())
    assert {x["action"] for x in lines(topic="chat").json()} <= {"Conversation commencée", "Conversation supprimée", "Réponse de l'assistant aimée", "Réponse de l'assistant pas aimée"}
    for url in ("/api/admin/assistant", "/api/admin/journal"):
        assert d.get(url).status_code == 401 and p.get(url).status_code == 401
    assert p.delete(f"/api/portal/chats/{first['chat']['id']}").status_code == 200
    assert ("patient", pid) not in {(x["role"], x["id"]) for x in client.get("/api/admin/assistant").json()}
    d.put("/api/auth/profile", json=dict(PRO, name="Dr Avis Neuf", order_number="AVI-100"))      # l'historique suit la personne qui change de nom
    assert {"Dr Avis", "Dr Avis Neuf"} == {x["actor"] for x in lines(role="doctor", person=did).json()}


def test_record_number_is_automatic(client):
    """L'application donne le numéro suivant, jamais deux fois le même."""
    codes = [rows("SELECT code FROM patients WHERE id = ?", patient(f"numero{i}@gmail.com")[1])[0][0] for i in range(3)]
    assert codes == [f"P-{int(codes[0][2:]) + i:04d}" for i in range(3)]


def test_register_fills_the_profile(client):
    """Ce que le patient saisit à l'inscription est dans son profil ; il le corrige lui-même."""
    p, base = browser(), dict(name="Profil Complet", password=PW, birth_year=1960)
    join = lambda c, **k: c.post("/api/portal/register", json=dict(base, **k)).status_code
    assert join(p, username="p1@gmail.com", diabetes="Type 2", diabetes_since=1950) == 400
    assert join(p, username="p1@gmail.com", birth_year=2090) == 400 and join(p, username="p1@gmail.com", diabetes="Rare") == 422
    assert join(p, username="p1@gmail.com", diabetes="Type 2", diabetes_since=2010) == 200
    health = lambda email: tuple(rows("SELECT birth_year, diabetes, diabetes_since FROM patients p JOIN patient_accounts a ON a.patient_id = p.id WHERE a.username = ?", email)[0])
    assert health("p1@gmail.com") == (1960, "Type 2", 2010)
    edit = lambda c, email, **k: c.put("/api/portal/profile", json=dict(name="Profil Complet", username=email, birth_year=1961, **k)).status_code
    assert edit(p, "p1@gmail.com", diabetes="Type 1", diabetes_since=1999) == 200 and health("p1@gmail.com") == (1961, "Type 1", 1999)
    assert edit(p, "p1@gmail.com", diabetes="Type 1", diabetes_since=1950) == 400
    q = browser()
    assert join(q, username="p2@gmail.com") == 200 and health("p2@gmail.com") == (1960, None, None)
    assert edit(q, "p2@gmail.com", diabetes="Type 1", diabetes_since=1999) == 200 and health("p2@gmail.com") == (1961, "Type 1", 1999)
