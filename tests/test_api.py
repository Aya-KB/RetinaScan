"""API : analyse, validation, suivi des contrôles, performance de l'IA, cloisonnement des dossiers."""
import datetime as dt

import numpy as np

from tests.conftest import agree, fake_fundus, give_access, new_patient, png

TODAY = dt.date.today()


def image(raw=None):
    return dict(file=("oeil.png", png(fake_fundus(3, 2)) if raw is None else raw, "image/png"))


def patient(c, code):
    return new_patient(code=code)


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
    assert client.get(url).json() == dict(state="none", suggestion=None, followup=None, visit=None)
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


def test_access_rules(client):
    from fastapi.testclient import TestClient
    from api.main import app
    pid = patient(client, "PORTAIL")
    review(client, exam(client, pid), 1)
    client.put(f"/api/patients/{pid}/followup", json=dict(due_date=(TODAY + dt.timedelta(60)).isoformat(), note="contrôle"))
    access = give_access(pid)
    p = TestClient(app)
    for url in ("/api/followups", "/api/appointments", f"/api/patients/{pid}/followup"):
        assert p.get(url).status_code == 401
    p.post("/api/portal/login", json=access)
    assert p.get("/api/portal/record").status_code == 403                    # mot de passe provisoire à changer
    p.post("/api/portal/password", json=dict(current=access["password"], new="nouveaumotdepasse"))
    agree(p)
    f = p.get("/api/portal/record").json()["followup"]
    assert f["note"] == "contrôle" and "suggestion" not in f
    assert p.get("/api/followups").status_code == 401                        # un patient n'est pas un médecin


def test_patient_gets_ai_result_then_may_ask_the_doctor(client):
    """Le patient reçoit le résultat de l'IA pour son image ; le médecin ne la reçoit à vérifier que s'il le demande."""
    from fastapi.testclient import TestClient
    from api.main import app
    p = TestClient(app)
    p.post("/api/portal/register", json=dict(name="Patient Test", username="attente1@gmail.com", password="motdepasse"))
    agree(p)
    sent = p.post("/api/portal/timeline", files=image(), data=dict(eye="Œil droit", exam_date=TODAY.isoformat())).json()
    assert set(sent) == {"id"}
    row = p.get("/api/portal/timeline").json()[0]
    eid, seen = sent["id"], lambda: next((e for e in client.get("/api/exams").json() if e["id"] == sent["id"]), None)
    assert row["status"] == "pending" and not row["asked"] and row["final_detected"] is None
    assert p.get(f"/api/portal/exams/{eid}/gradcam").status_code == 200
    waiting = lambda: (sum(x["status"] == "pending" for x in client.get("/api/exams").json()), next(x for x in client.get("/api/patients").json() if x["name"] == "Patient Test")["pending"])
    before = waiting()
    pid = next(x for x in client.get("/api/patients").json() if x["name"] == "Patient Test")["id"]
    calls = [client.get(f"/api/exams/{eid}"), client.get(f"/api/exams/{eid}/image/original"), client.post(f"/api/exams/{eid}/comments", json=dict(text="x")), client.post(f"/api/exams/{eid}/archive"),
             client.post(f"/api/exams/{eid}/review", json=dict(action="correct", final_detected=True, final_grade=2, comment="x"))]
    everywhere = lambda: str([client.get(f"/api/{u}").json() for u in (f"patients/{pid}", "exams", "alerts", "archives")])
    assert [r.status_code for r in calls] == [404] * 5 and seen() is None and before[1] == 0      # sans demande, le médecin ne voit rien
    assert client.get(f"/api/patients/{pid}").json()["exams"] == [] and f"'exam_id': {eid}," not in everywhere()
    ask = lambda on, who=p: who.post(f"/api/portal/timeline/{eid}/ask", json=dict(on=on)).status_code
    assert ask(True) == 200 and ask(True) == 409 and p.get("/api/portal/timeline").json()[0]["asked"]
    assert seen()["priority"] and client.get(f"/api/exams/{eid}/image/original").status_code == 200
    assert (row["ai_detected"], row["ai_grade"], row["ai_discordant"]) == tuple(seen()[k] for k in ("ai_detected", "ai_grade", "ai_discordant")) and waiting() == (before[0] + 1, 1)
    assert ask(False) == 200 and waiting() == before and seen() is None and ask(True) == 200
    other = TestClient(app)
    other.post("/api/portal/register", json=dict(name="Autre Patient", username="attente2@gmail.com", password="motdepasse"))
    agree(other)
    assert ask(False, other) == 409 and TestClient(app).post(f"/api/portal/timeline/{eid}/ask", json={}).status_code == 401
    mine = next(x for x in client.get("/api/patients").json() if x["name"] == "Patient Test")["id"]
    added = exam(client, mine)["id"]                                         # examen ajouté par le médecin : masqué jusqu'à sa validation
    hidden = next(x for x in p.get("/api/portal/timeline").json() if x["id"] == added)
    assert not any(k.startswith("ai") for k in hidden) and p.get(f"/api/portal/exams/{added}/gradcam").status_code == 404
    assert p.get(f"/api/portal/exams/{added}/report").status_code == 404 and other.get(f"/api/portal/exams/{eid}/report").status_code == 404
    detail = p.get(f"/api/portal/exams/{eid}/report").json()
    assert list(detail["ai"]) == ["quality"] and list(detail["uncertainty"]) == ["level"] and detail["uncertainty"]["level"] in ("faible", "moyenne", "élevée")
    client.post(f"/api/exams/{added}/archive")
    assert p.get("/api/portal/record").json()["exams"] == []
    assert p.post("/api/predict", files=image()).status_code == 401          # pas de contournement par l'analyse brute
    review(client, client.get(f"/api/exams/{sent['id']}").json(), 2)
    row = p.get("/api/portal/timeline").json()[0]
    assert row["final_grade"] == 2 and not any(k.startswith("ai") for k in row)
    assert p.post(f"/api/portal/timeline/{sent['id']}/withdraw").status_code == 404 and ask(True) == 409      # déjà validé
    second = p.post("/api/portal/timeline", files=image(), data=dict(eye="Œil droit", exam_date=TODAY.isoformat())).json()["id"]
    assert p.post(f"/api/portal/timeline/{second}/withdraw").status_code == 200 and len(p.get("/api/portal/timeline").json()) == 1
    assert all(x["id"] != second for x in client.get("/api/archives").json()["exams"]) and client.post(f"/api/exams/{second}/restore").status_code == 404
    third = p.post("/api/portal/timeline", files=image(), data=dict(eye="Œil droit", exam_date=TODAY.isoformat())).json()["id"]
    assert p.post(f"/api/portal/timeline/{third}/ask", json={}).status_code == 200 and p.post(f"/api/portal/timeline/{third}/withdraw").status_code == 200
    assert next(x for x in client.get("/api/archives").json()["exams"] if x["id"] == third)["archived_by"] == "Patient"


def test_archive_and_restore(client):
    """Archiver retire des listes sans rien effacer ; restaurer ramène tout, images comprises."""
    from fastapi.testclient import TestClient
    from api.main import app
    pid = patient(client, "ARCHIVE")
    e = exam(client, pid)
    other = exam(client, pid, eye="Œil gauche")
    review(client, e, 1)
    access, p = give_access(pid), TestClient(app)
    p.post("/api/portal/login", json=access)
    p.post("/api/portal/password", json=dict(current=access["password"], new="nouveaumotdepasse"))
    agree(p)
    login = dict(username="ARCHIVE", password="nouveaumotdepasse")
    image_url = f"/api/exams/{e['id']}/image/original"
    listed = lambda: "ARCHIVE" in str([client.get(f"/api/{u}").json() for u in ("patients", "exams", "followups", "alerts")])
    assert client.delete(f"/api/patients/{pid}").status_code == 405 and client.delete(f"/api/exams/{e['id']}").status_code == 405
    reviewed = lambda: sum(x["status"] != "pending" for x in client.get("/api/exams").json())
    before = reviewed()
    assert client.post(f"/api/patients/{pid}/archive").status_code == 200
    assert not listed() and reviewed() == before - 1
    for url in (f"/api/patients/{pid}", f"/api/exams/{e['id']}", image_url, f"/api/patients/{pid}/clinical"):
        assert client.get(url).status_code == 404
    assert client.post(f"/api/exams/{e['id']}/comments", json=dict(text="x")).status_code == 404
    assert client.post(f"/api/patients/{pid}/archive").status_code == 404
    assert p.get("/api/portal/record").status_code == 401 and p.post("/api/portal/login", json=login).status_code == 403
    assert next(x for x in client.get("/api/archives").json()["patients"] if x["id"] == pid)["exams_count"] == 2
    assert client.post(f"/api/patients/{pid}/restore").status_code == 200
    assert listed() and client.get(image_url).status_code == 200 and p.post("/api/portal/login", json=login).status_code == 200
    assert client.post(f"/api/exams/{other['id']}/archive").status_code == 200
    assert [x["id"] for x in client.get(f"/api/patients/{pid}").json()["exams"]] == [e["id"]]
    assert client.post(f"/api/exams/{other['id']}/restore").status_code == 200
    assert len(client.get(f"/api/patients/{pid}").json()["exams"]) == 2
    assert client.post(f"/api/exams/{other['id']}/restore").status_code == 404
