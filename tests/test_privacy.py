"""Protection du dossier : un médecin ne voit que ses patients, le patient donne son accord, chaque consultation est notée."""
import base64
import re

import cv2
import numpy as np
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
              "measures": dict(day="2026-01-11", hba1c=7), "clinical": dict(diabetes_since=2000), str(case["pid"]): dict(name="Pirate")}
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
    assert second.get("/api/appointments").json()["items"] == [] and second.get("/api/learning").json()["total"] == 0
    client.post(f"/api/patients/{case['pid']}/archive")
    assert second.get("/api/archives").json() == dict(patients=[], exams=[]) and second.post(f"/api/patients/{case['pid']}/restore").status_code == 404
    assert client.post(f"/api/patients/{case['pid']}/restore").status_code == 200
    client.post(f"/api/exams/{case['eid']}/archive")
    assert second.get("/api/archives").json()["exams"] == [] and second.post(f"/api/exams/{case['eid']}/restore").status_code == 404
    assert client.post(f"/api/exams/{case['eid']}/restore").status_code == 200


def test_consent_comes_first_and_can_be_withdrawn(client):
    p = browser()
    p.post("/api/portal/register", json=dict(name="Patient Accord", username="accord1@gmail.com", password="motdepasse"))
    user = lambda: p.get("/api/portal/status").json()["user"]
    send = lambda: p.post("/api/portal/timeline", files=image(), data=dict(eye="Œil droit")).status_code
    assert user()["consent_at"] is None and user()["choose"]
    assert send() == 403 and p.get("/api/portal/record").status_code == 403 and p.post("/api/portal/chats", json=dict(text="bonjour")).status_code == 403
    assert p.post("/api/portal/consent", json=dict(accept=True)).status_code == 400      # il choisit aussi son médecin
    assert p.post("/api/portal/consent", json=dict(accept=True, doctor_id=99999)).status_code == 400
    agree(p)
    assert user()["consent_at"] and user()["doctor"]["name"] == "Dr Test" and send() == 200
    assert p.post("/api/portal/consent", json=dict(accept=False)).status_code == 200 and send() == 403
    assert any(x["name"] == "Patient Accord" for x in client.get("/api/patients").json())      # le dossier médical est conservé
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


# ------------------------------------------------------------------ signature et cachet du médecin
def paper(shift=0, shade=True):
    """Signature tracée sur une feuille photographiée avec une ombre."""
    img = np.full((600, 900, 3), 235, np.uint8)
    if shade:
        img = (img * np.linspace(0.55, 1, 900)[None, :, None]).astype(np.uint8)
    pts = np.array([[200 + 5 * i, 300 + shift + int(80 * np.sin(i / 7))] for i in range(100)])
    cv2.polylines(img, [pts], False, (20, 30, 110), 6)
    return img


def send(c, kind, img):
    return c.put(f"/api/signature/{kind}", files=dict(file=("s.png", img if isinstance(img, bytes) else png(img), "image/png")))


def decode(url):
    return cv2.imdecode(np.frombuffer(base64.b64decode(url.split(",")[1]), np.uint8), cv2.IMREAD_COLOR)


def test_photo_is_cleaned(client):
    out = decode(send(client, "signature", paper()).json()["signature"])
    assert out.shape[1] < 560 and out.shape[0] < 260                            # marges coupées
    assert (out.min(axis=2) > 250).mean() > 0.7 and out.min() < 120             # papier blanc malgré l'ombre, encre conservée
    clear = np.zeros((300, 600, 4), np.uint8)                                   # PNG à fond transparent
    cv2.line(clear, (80, 80), (500, 200), (0, 0, 0, 255), 8)
    r = send(client, "stamp", cv2.imencode(".png", clear)[1].tobytes())
    assert r.status_code == 200 and decode(r.json()["stamp"])[2, -3].min() > 250
    for bad in (np.full((300, 300, 3), 240, np.uint8), np.zeros((300, 300, 3), np.uint8), b"pas une image"):
        assert send(client, "signature", bad).status_code == 400
    assert client.get("/api/signature").json()["signature"]                     # un envoi refusé ne remplace rien
    assert client.put("/api/signature/autre", files=dict(file=("s.png", png(paper()), "image/png"))).status_code == 422


def test_signature_follows_the_review(client, second, case):
    client.delete("/api/signature/signature"), client.delete("/api/signature/stamp")
    eid, p = case["eid"], case["p"]
    agree(p)
    assert client.post(f"/api/exams/{eid}/sign").status_code == 409              # pas encore vérifié
    e = client.get(f"/api/exams/{eid}").json()
    assert e["signature"] is None and e["stamp"] is None
    same = dict(action="validate", final_detected=e["ai_detected"], final_grade=e["ai_grade"])
    if e["ai_grade"] is None or e["ai_detected"] != (e["ai_grade"] > 0):
        same = dict(action="correct", final_detected=True, final_grade=2, comment="avis")
    assert client.post(f"/api/exams/{eid}/review", json=same).json()["signature"] is None
    assert client.post(f"/api/exams/{eid}/sign").status_code == 409              # aucune signature enregistrée
    first = send(client, "signature", paper()).json()["signature"]
    assert client.get(f"/api/exams/{eid}").json()["signature"] is None           # jamais ajoutée sans action du médecin
    assert client.post(f"/api/exams/{eid}/sign").json()["signature"] == first
    assert p.get(f"/api/portal/exams/{eid}/report").json()["signature"] == first
    new = send(client, "signature", paper(60, shade=False)).json()["signature"]
    assert new != first and client.get(f"/api/exams/{eid}").json()["signature"] == first      # figée
    assert client.delete("/api/signature/signature").json()["signature"] is None
    assert client.get(f"/api/exams/{eid}").json()["signature"] == first
    second_sig = send(client, "signature", paper(60, shade=False)).json()["signature"]
    r = client.post(f"/api/exams/{eid}/review", json=dict(action="correct", final_detected=True, final_grade=4 if e["ai_grade"] == 3 else 3, comment="revu")).json()
    assert r["signature"] == second_sig                                           # nouvelle décision, signature du jour


def test_signature_is_private(client, second, case):
    second.post("/api/auth/login", json=dict(name="Dr Second", password="motdepasse2"))      # sa session a été fermée plus haut
    assert second.get("/api/signature").json() == dict(signature=None, stamp=None)
    assert case["p"].get("/api/signature").status_code == 401 and second.post(f"/api/exams/{case['eid']}/sign").status_code == 404
    from api.clinic import db
    with db() as c:      # les images inutilisées sont effacées
        unused = c.execute("SELECT COUNT(*) FROM signatures WHERE active = 0 AND id NOT IN (SELECT signature_id FROM exams WHERE signature_id IS NOT NULL)").fetchone()[0]
    assert unused == 0
    assert '"png"' not in client.get("/api/admin/doctors").text and "data:image" not in client.get("/api/admin/doctors").text


def test_patient_signs_up_with_gmail(client):
    """Identifiant = adresse Gmail, numéro de dossier automatique, adresse gardée si le médecin réinitialise l'accès."""
    p = browser()
    sign = lambda username: p.post("/api/portal/register", json=dict(name="Patient Gmail", username=username, password="motdepasse")).status_code
    assert [sign(x) for x in ("aya", "aya@yahoo.com", "aya kb@gmail.com", "@gmail.com", "aya@gmail.com.fr", "a..b@gmail.com")] == [400] * 6
    assert sign(" Aya.KB@Gmail.com ") == 200 and sign("aya.kb@gmail.com") == 409
    assert p.get("/api/portal/status").json()["user"]["username"] == "aya.kb@gmail.com"
    agree(p)
    row = next(x for x in client.get("/api/patients").json() if x["name"] == "Patient Gmail")
    assert re.fullmatch(r"P-\d{4}", row["code"])
    new = client.post(f"/api/patients/{row['id']}/access").json()
    assert new["username"] == "aya.kb@gmail.com" and browser().post("/api/portal/login", json=new).status_code == 200
