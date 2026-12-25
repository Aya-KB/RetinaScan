"""API : analyse, validation, suivi des contrôles, performance de l'IA, cloisonnement des dossiers."""
import datetime as dt

import numpy as np
import pytest

from tests.conftest import fake_fundus, png

TODAY = dt.date.today()


@pytest.fixture(scope="module")
def client(models):
    from fastapi.testclient import TestClient
    from api.main import app
    with TestClient(app) as c:
        r = c.post("/api/auth/setup", json=dict(username="medecin", name="Dr Test", password="motdepasse"))
        assert r.status_code == 200
        yield c


def image(raw=None):
    return dict(file=("oeil.png", png(fake_fundus(3, 2)) if raw is None else raw, "image/png"))


def patient(c, code):
    return c.post("/api/patients", json=dict(code=code)).json()["id"]


def exam(c, pid, day=TODAY, eye="Œil droit"):
    r = c.post(f"/api/patients/{pid}/exams", files=image(), data=dict(eye=eye, exam_date=day.isoformat()))
    assert r.status_code == 200, r.text
    return r.json()


def review(c, e, grade):
    same = e["ai_detected"] == (grade > 0) and e["ai_grade"] == grade
    r = c.post(f"/api/exams/{e['id']}/review", json=dict(action="validate" if same else "correct", final_detected=grade > 0,
                                                         final_grade=grade, comment="avis"))
    assert r.status_code == 200, r.text


def test_predict(client):
    r = client.post("/api/predict", files=image()).json()
    assert r["stability"]["n"] == 8 and 1 <= r["stability"]["agree"] <= 8
    assert r["stability"]["min"] - 1e-4 <= r["probability"] <= r["stability"]["max"] + 1e-4
    assert r["quality"]["looks_like_fundus"] and len(r["stage"]["probs"]) == 5


def test_bad_files(client):
    assert client.post("/api/predict", files=image(b"")).status_code == 400
    assert client.post("/api/predict", files=image(b"pas une image")).status_code == 400
    assert client.post("/api/predict", files=image(b"0" * (25 * 2 ** 20 + 1))).status_code == 413
    r = client.post("/api/predict", files=image(png(np.full((300, 300, 3), 240, np.uint8)))).json()
    assert any("ne ressemblent pas" in w for w in r["quality"]["warnings"])


def test_followup_life_cycle(client):
    from api.clinic import db
    pid = patient(client, "SUIVI")
    url = f"/api/patients/{pid}/followup"
    assert client.get(url).json() == dict(state="none", suggestion=None, followup=None)
    review(client, exam(client, pid), 0)
    assert client.get(url).json()["suggestion"]["days"] == 365
    review(client, exam(client, pid, eye="Œil gauche"), 3)                     # l'œil le plus urgent fixe la date
    s = client.get(url).json()["suggestion"]
    assert (s["days"], s["eye"]) == (30, "Œil gauche")
    assert client.put(url, json=dict(due_date=(TODAY - dt.timedelta(1)).isoformat())).status_code == 400
    assert client.put(url, json=dict(due_date=(TODAY + dt.timedelta(90)).isoformat())).json()["state"] == "planned"
    assert client.put(url, json=dict(due_date=s["due_date"], note="à jeun")).json()["state"] == "soon"
    with db() as c:
        c.execute("UPDATE followups SET due_date = ? WHERE patient_id = ?", ((TODAY - dt.timedelta(5)).isoformat(), pid))
    assert [x["state"] for x in client.get("/api/followups").json() if x["patient_id"] == pid] == ["overdue"]
    exam(client, pid, TODAY - dt.timedelta(400))                              # une ancienne image n'est pas un contrôle
    assert client.get(url).json()["state"] == "overdue"
    exam(client, pid)
    assert client.get(url).json()["state"] == "received"
    assert client.delete(url).json()["state"] == "none"


def test_old_exam_suggests_today(client):
    pid = patient(client, "ANCIEN")
    review(client, exam(client, pid, TODAY - dt.timedelta(900)), 2)
    assert client.get(f"/api/patients/{pid}/followup").json()["suggestion"]["due_date"] == TODAY.isoformat()


def test_monitoring_counts(client):
    m = client.get("/api/monitoring").json()
    exams = [e for e in client.get("/api/exams").json() if e["status"] != "pending"]
    assert m["reviewed"] == len(exams) == m["tp"] + m["fp"] + m["fn"] + m["tn"]
    assert m["fn"] == len(m["missed"])
    csv = client.get("/api/monitoring/export.csv").text
    assert len(csv.strip().splitlines()) == len(exams) + 1 and "SUIVI" not in csv


def test_wilson():
    from api.followup import wilson
    assert wilson(0, 0) is None
    w = wilson(8, 10)
    assert (round(w["low"], 3), round(w["high"], 3)) == (0.490, 0.943)


def test_access_rules(client):
    from fastapi.testclient import TestClient
    from api.main import app
    pid = patient(client, "PORTAIL")
    review(client, exam(client, pid), 1)
    client.put(f"/api/patients/{pid}/followup", json=dict(due_date=(TODAY + dt.timedelta(60)).isoformat(), note="contrôle"))
    access = client.post(f"/api/patients/{pid}/access").json()
    p = TestClient(app)
    for url in ("/api/followups", "/api/monitoring", "/api/monitoring/export.csv", f"/api/patients/{pid}/followup"):
        assert p.get(url).status_code == 401
    p.post("/api/portal/login", json=access)
    assert p.get("/api/portal/record").status_code == 403                    # mot de passe provisoire à changer
    p.post("/api/portal/password", json=dict(current=access["password"], new="nouveaumotdepasse"))
    f = p.get("/api/portal/record").json()["followup"]
    assert f["note"] == "contrôle" and "suggestion" not in f
    assert p.get("/api/followups").status_code == 401                        # un patient n'est pas un médecin
