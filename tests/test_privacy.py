"""Protection du dossier : un médecin ne voit que ses patients, le patient donne son accord, chaque consultation est notée."""
import re

import pytest
from fastapi.testclient import TestClient

from tests.conftest import PRO, agree, fake_fundus, png


def browser():
    from api.main import app
    return TestClient(app)


def image():
    return dict(file=("i.png", png(fake_fundus(3, 2)), "image/png"))


@pytest.fixture(scope="module")
def second(client):
    """Un autre médecin, connecté dans son propre navigateur."""
    first = client.post("/api/admin/doctors", json=dict(PRO, name="Dr Second", order_number="SEC-900", seen=True)).json()
    d = browser()
    assert d.post("/api/auth/login", json=first).status_code == 200
    assert d.post("/api/auth/password", json=dict(current=first["password"], new="motdepasse2")).status_code == 200
    return d


@pytest.fixture(scope="module")
def case(client, second):
    """Dossier du Dr Test, avec examen, mesure, contrôle et accès patient."""
    pid = client.post("/api/patients", json=dict(code="PRIVE-1", name="Patient Prive", diabetes="Type 2")).json()["id"]
    eid = client.post(f"/api/patients/{pid}/exams", files=image(), data=dict(eye="Œil droit")).json()["id"]
    client.post(f"/api/patients/{pid}/measures", json=dict(day="2026-01-10", hba1c=9.5))
    p, access = browser(), client.post(f"/api/patients/{pid}/access").json()
    p.post("/api/portal/login", json=access)
    p.post("/api/portal/password", json=dict(current=access["password"], new="nouveaumotdepasse"))
    return dict(pid=pid, eid=eid, p=p)


def test_every_doctor_route_hides_other_patients(client, second, case):
    """Toutes les adresses qui visent un patient ou un examen, y compris celles ajoutées plus tard."""
    from api.clinic import current_doctor, router
    bodies = {"review": dict(action="validate", final_detected=True, final_grade=2), "comments": dict(text="x"), "followup": dict(due_date="2099-01-01"),
              "measures": dict(day="2026-01-11", hba1c=7), "clinical": dict(diabetes_since=2000)}
    seen = 0
    for r in router.routes:
        if not re.search(r"\{(pid|eid)\}", getattr(r, "path", "")) or not any(d.call is current_doctor for d in r.dependant.dependencies):
            continue
        url = r.path.format(pid=case["pid"], eid=case["eid"], kind="original", mid=1)
        for method in r.methods:
            last, more = url.rsplit("/", 1)[-1], {}
            if last == "exams":
                more = dict(files=image())
            elif method in ("POST", "PUT") and last in bodies:
                more = dict(json=bodies[last])
            answer = second.request(method, url, **more)
            empty = last == "access" and method in ("GET", "DELETE")      # pas d'erreur, mais rien n'est montré ni retiré
            assert answer.status_code == (200 if empty else 404), (method, url, answer.text)
            if empty:
                assert not answer.json().get("username")
            seen += 1
    assert seen >= 18
    full = client.get(f"/api/patients/{case['pid']}").json()      # rien n'a changé
    assert [e["status"] for e in full["exams"]] == ["pending"] and client.get(f"/api/patients/{case['pid']}/access").json()["username"] == "PRIVE-1"
    assert len(client.get(f"/api/patients/{case['pid']}/clinical").json()["measures"]) == 1


def test_lists_only_show_own_patients(client, second, case):
    for url in ("patients", "exams", "followups", "alerts"):
        assert second.get(f"/api/{url}").json() == [], url
    assert client.get("/api/patients").json() and client.get("/api/exams").json() and client.get("/api/alerts").json()
    q = "patients avec HbA1c supérieure à 8"
    assert client.get("/api/search", params=dict(q=q)).json()["rows"] and second.get("/api/search", params=dict(q=q)).json()["rows"] == []
    for c, some in ((client, True), (second, False)):
        assert bool(c.post("/api/assistant", json=dict(question=q, mode="doctor")).json()["rows"]) == some
        chat = c.post("/api/chats", json=dict(text=q)).json()
        assert bool(chat["messages"][1]["data"]["rows"]) == some
        assert bool(c.get(f"/api/chats/{chat['chat']['id']}").json()["messages"][1]["data"]["rows"]) == some
    assert second.post("/api/chats", json=dict(text="", exam=case["eid"])).status_code == 404
    assert second.get("/api/monitoring").json()["pending"] == 0 and second.get("/api/learning").json()["total"] == 0
    client.post(f"/api/patients/{case['pid']}/archive")
    assert second.get("/api/archives").json() == dict(patients=[], exams=[]) and second.post(f"/api/patients/{case['pid']}/restore").status_code == 404
    assert client.post(f"/api/patients/{case['pid']}/restore").status_code == 200
    client.post(f"/api/exams/{case['eid']}/archive")
    assert second.get("/api/archives").json()["exams"] == [] and second.post(f"/api/exams/{case['eid']}/restore").status_code == 404
    assert client.post(f"/api/exams/{case['eid']}/restore").status_code == 200


def test_consent_comes_first_and_can_be_withdrawn(client):
    p = browser()
    p.post("/api/portal/register", json=dict(name="Patient Accord", username="accord1", password="motdepasse"))
    user = lambda: p.get("/api/portal/status").json()["user"]
    send = lambda: p.post("/api/portal/timeline", files=image(), data=dict(eye="Œil droit")).status_code
    assert user()["consent_at"] is None and user()["choose"]
    assert send() == 403 and p.get("/api/portal/record").status_code == 403 and p.post("/api/portal/chats", json=dict(text="bonjour")).status_code == 403
    assert p.post("/api/portal/consent", json=dict(accept=True)).status_code == 400      # il choisit aussi son médecin
    assert p.post("/api/portal/consent", json=dict(accept=True, doctor_id=99999)).status_code == 400
    agree(p)
    assert user()["consent_at"] and user()["doctor"]["name"] == "Dr Test" and send() == 200
    assert p.post("/api/portal/consent", json=dict(accept=False)).status_code == 200 and send() == 403
    assert any(x["code"] == "accord1" for x in client.get("/api/patients").json())      # le dossier médical est conservé
    agree(p)
    assert len(p.get("/api/portal/timeline").json()) == 1


def test_views_and_change_of_doctor(client, second, case):
    p, pid = case["p"], case["pid"]
    p.post("/api/portal/login", json=dict(username="PRIVE-1", password="nouveaumotdepasse"))      # l'archivage a fermé sa session
    agree(p)
    client.get(f"/api/patients/{pid}")
    client.get(f"/api/exams/{case['eid']}")
    mine = p.get("/api/portal/views").json()
    assert [v["doctor"] for v in mine] == ["Dr Test"]      # une seule ligne par heure
    assert any(r["action"] == "Dossier consulté" and r["detail"] == "PRIVE-1" and r["actor"] == "Dr Test" for r in client.get("/api/admin/journal").json())
    did = next(d["id"] for d in p.get("/api/portal/doctors").json() if d["name"] == "Dr Second")
    assert p.post("/api/portal/doctor", json=dict(doctor_id=did)).status_code == 200
    assert client.get(f"/api/patients/{pid}").status_code == 404 and second.get(f"/api/patients/{pid}").status_code == 200
    assert client.get(f"/api/exams/{case['eid']}/image/original").status_code == 404
    assert [v["doctor"] for v in p.get("/api/portal/views").json()] == ["Dr Second", "Dr Test"]
    boss = next(d["id"] for d in client.get("/api/admin/doctors").json() if d["is_admin"])
    test = next(d["id"] for d in client.get("/api/admin/doctors").json() if d["name"] == "Dr Test")
    assert client.put(f"/api/admin/patients/{pid}/doctor", json=dict(doctor_id=boss)).status_code == 400      # un administrateur ne suit pas de patient
    assert second.put(f"/api/admin/patients/{pid}/doctor", json=dict(doctor_id=did)).status_code == 401
    assert client.put(f"/api/admin/patients/{pid}/doctor", json=dict(doctor_id=test)).json() == dict(name="Dr Test")
    assert client.get(f"/api/patients/{pid}").status_code == 200 and second.get(f"/api/patients/{pid}").status_code == 404
    p.post("/api/portal/doctor", json=dict(doctor_id=did))
    client.patch(f"/api/admin/doctors/{did}", json=dict(active=False))      # compte fermé : le patient doit choisir un autre médecin
    user = p.get("/api/portal/status").json()["user"]
    assert user["doctor"] is None and user["choose"]
    client.patch(f"/api/admin/doctors/{did}", json=dict(active=True))
