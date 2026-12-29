"""Aide au médecin et au patient : règles, alertes, recherche, assistant, mesures, notifications, corrections, restauration."""
import datetime as dt
import io
import json
import threading
import zipfile
from http.server import BaseHTTPRequestHandler, HTTPServer

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient

from api import insight, lesions
from tests.conftest import fake_fundus, png
from tests.conftest import agree, login_both
from tests.test_api import exam, patient, review

TODAY = dt.date.today()


def ai(p=0.95, probs=(0, 0, 0.9, 0.1, 0), agree=8, warnings=()):
    return dict(dr_detected=p >= 0.5, probability=p, threshold=0.5, stage=dict(probs=[dict(label=str(i), p=x) for i, x in enumerate(probs)]),
                stability=dict(agree=agree, n=8), quality=dict(warnings=list(warnings)))


def test_uncertainty_levels():
    assert insight.uncertainty(ai())["level"] == "faible"
    assert insight.uncertainty(ai(p=0.52))["level"] == "moyenne"
    assert insight.uncertainty(ai(agree=6))["level"] == "élevée"
    assert "contredisent" in insight.uncertainty(ai(probs=(1, 0, 0, 0, 0)))["reasons"][0]
    assert insight.uncertainty(ai(probs=(0.2,) * 5))["entropy"] == pytest.approx(1)


def test_segmentation_and_macula():
    """Rétine dessinée : disque à gauche, fovéa sombre, deux taches claires près d'elle et une tache sombre au loin."""
    img = np.zeros((384, 384, 3), np.uint8)
    cv2.circle(img, (192, 192), 185, (180, 90, 30), -1)
    cv2.circle(img, (70, 190), 25, (250, 200, 110), -1)
    cv2.circle(img, (200, 205), 12, (130, 55, 20), -1)
    clean = lesions.summarize(img)[1]
    assert clean["bright_count"] == clean["dark_count"] == 0 and not insight.macula(clean)["suspected"]
    for c in ((225, 180), (235, 230)):
        cv2.circle(img, c, 5, (240, 190, 90), -1)
    cv2.circle(img, (270, 90), 8, (110, 30, 20), -1)
    info = lesions.summarize(img)[1]
    assert (info["bright_count"], info["dark_count"]) == (2, 1)
    m = insight.macula(info)
    assert m["suspected"] and abs(m["x"] - 200 / 384) < 0.03 and abs(m["y"] - 205 / 384) < 0.03
    s = insight.lesion_stats(info)
    assert s["dark"]["quarters"] == [0, 1, 0, 0] and 0 < s["bright"]["area"] < 1


@pytest.fixture(scope="module")
def case(client):
    """Un patient dont l'œil droit s'aggrave (1 puis 3), avec des mesures et un contrôle dépassé."""
    from api.clinic import db
    pid = patient(client, "SMART-1")
    review(client, exam(client, pid, TODAY - dt.timedelta(200)), 1)
    review(client, exam(client, pid, TODAY - dt.timedelta(10)), 3)
    client.put(f"/api/patients/{pid}/clinical", json=dict(diabetes_since=TODAY.year - 21))
    for days, h in ((180, 7.2), (5, 9.4)):
        r = client.post(f"/api/patients/{pid}/measures", json=dict(day=(TODAY - dt.timedelta(days)).isoformat(), hba1c=h, systolic=150, diastolic=85))
        assert r.status_code == 200, r.text
    client.put(f"/api/patients/{pid}/followup", json=dict(due_date=TODAY.isoformat()))
    with db() as c:
        c.execute("UPDATE followups SET due_date = ? WHERE patient_id = ?", ((TODAY - dt.timedelta(3)).isoformat(), pid))
    return pid


def test_clinical_factors(client, case):
    r = client.get(f"/api/patients/{case}/clinical").json()
    f = r["factors"]
    assert (f["present"], f["known"], f["level"]) == (5, 5, "surveillance renforcée")
    assert r["progression"][0]["change"] == 2 and r["progression"][0]["reviewed"]
    bad = [dict(hba1c=50), dict(systolic=120), dict(systolic=80, diastolic=90), {}, dict(hba1c=7, day=(TODAY + dt.timedelta(1)).isoformat())]
    assert all(client.post(f"/api/patients/{case}/measures", json=dict(dict(day=TODAY.isoformat()), **b)).status_code == 422 for b in bad)


def test_alerts(client, case):
    mine = lambda rows: {a["key"].split(":")[0]: a["key"] for a in rows if a["patient_id"] == case}
    a = mine(client.get("/api/alerts").json())
    assert {"worse", "hba1c"} <= set(a)
    left = mine(client.post("/api/alerts/ack", json=dict(key=a["worse"])).json())
    assert "worse" not in left and "hba1c" in left
    assert client.post("/api/alerts/ack", json=dict(key="worse:999999")).status_code == 404


def test_search_and_doctor_assistant(client, case):
    ask = lambda q, mode="doctor", **k: client.post("/api/assistant", json=dict(question=q, mode=mode, **k)).json()
    r = ask("Quels patients présentent une aggravation depuis leur dernier examen ?")
    assert r["kind"] == "records" and "SMART-1" in [x["code"] for x in r["rows"]]
    hit = lambda q: "SMART-1" in [x["code"] for x in client.get("/api/search", params=dict(q=q)).json()["rows"]]
    assert hit("HbA1c supérieure à 9 et contrôle en retard") and not hit("HbA1c supérieure à 9,5")
    assert hit("degré 3 ou plus") and not hit("degré 2") and hit("tension > 140") and hit("diabète depuis plus de 20 ans")
    for q in ("type 2 avec HbA1c supérieure à 8", "type 1 au moins degré 2", "type 2 sans rétinopathie"):      # critères combinés
        assert client.get("/api/search", params=dict(q=q)).status_code == 200
    assert client.get("/api/search", params=dict(q="bonjour")).status_code == 422
    r = ask("intervalle de contrôle pour une forme sévère")
    assert r["parts"][0]["id"].startswith("followup") and r["parts"][0]["sources"][0]["name"]
    assert ask("quelle est la capitale de l'Australie")["kind"] == "unknown"


def test_patient_assistant(client, case):
    from api.main import app
    p = TestClient(app)
    ask = lambda q, **k: p.post("/api/assistant", json=dict(dict(question=q, mode="patient"), **k)).json()
    assert p.post("/api/assistant", json=dict(question="aggravation", mode="doctor")).status_code == 401
    assert ask("Comment protéger mes yeux ?")["parts"][0]["id"] == "prevention"
    assert ask("how often should I get checked", lang="en")["parts"][0]["title"].startswith("How often")
    assert ask("ما هي الأعراض", lang="ar")["parts"][0]["id"] == "symptoms"
    r = ask("ma vue a baissé soudainement")
    assert r["urgent"] and r["parts"][0]["id"] == "urgent"
    assert ask("fénofibrate")["kind"] == "unknown"                            # fiche réservée aux médecins
    assert ask("explique mon résultat")["result"] is None                     # pas connecté : rien de personnel
    access = client.post(f"/api/patients/{case}/access").json()
    p.post("/api/portal/login", json=access)
    p.post("/api/portal/password", json=dict(current=access["password"], new="nouveaumotdepasse"))
    agree(p)
    r = ask("explique mon résultat")
    assert r["result"]["grade"] == 3 and r["parts"][0]["id"] == "stages"
    n = p.get("/api/portal/notifications").json()
    assert n["reminder"]["kind"] == "late" and {"review", "followup"} <= {x["kind"] for x in n["items"]} and n["unread"] >= 3
    p.post("/api/portal/notifications/read")
    assert p.get("/api/portal/notifications").json()["unread"] == 0
    ics = p.get("/api/portal/followup.ics").text
    assert "BEGIN:VEVENT" in ics and "TRIGGER:-P7D" in ics
    rows = p.post("/api/portal/measures", json=dict(day=TODAY.isoformat(), glycemia=1.4)).json()
    assert rows[-1]["by_patient"]
    p.delete(f"/api/portal/measures/{rows[0]['id']}")                        # saisie par le médecin : le patient ne peut pas l'effacer
    assert len(p.delete(f"/api/portal/measures/{rows[-1]['id']}").json()) == len(rows) - 1
    for url in ("/api/alerts", "/api/library", f"/api/patients/{case}/clinical", "/api/learning"):
        assert p.get(url).status_code == 401


def test_library(client):
    add = lambda name, raw: client.post("/api/library", files=dict(file=(name, raw, "application/octet-stream")))
    docs = add("protocole_zebre.txt", "Le protocole zébrure impose un contrôle au bout de neuf jours exactement. Il concerne la clinique fictive.".encode()).json()
    r = client.post("/api/assistant", json=dict(question="que dit le protocole zébrure", mode="doctor")).json()
    assert r["parts"][0]["sources"][0]["name"] == "protocole_zebre, page 1"
    client.delete(f"/api/library/{next(d['id'] for d in docs if d['title'] == 'protocole_zebre')}")
    r = client.post("/api/assistant", json=dict(question="que dit le protocole zébrure", mode="doctor")).json()
    assert not any(p["title"] == "protocole_zebre" for p in r["parts"])
    assert add("x.pdf", b"%PDF-1.4 abime").status_code == 400 and add("x.exe", b"MZ").status_code == 400


def test_local_model_must_cite(client, monkeypatch):
    """Faux serveur Ollama : la reformulation n'est affichée que si elle cite un passage."""
    from api import smart
    seen, reply = [], ["Contrôlez votre sucre [1]."]

    class H(BaseHTTPRequestHandler):
        def do_POST(self):
            seen.append(json.loads(self.rfile.read(int(self.headers["Content-Length"]))))
            self.send_response(200)
            self.end_headers()
            self.wfile.write(json.dumps(dict(response=reply[0])).encode())

        def log_message(self, *a):
            pass

    s = HTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=s.serve_forever, daemon=True).start()
    monkeypatch.setattr(smart, "OLLAMA", f"http://127.0.0.1:{s.server_port}")
    base = dict(clinic_name="Test", session_hours=8, allow_register=True)
    assert client.put("/api/admin/settings", json=dict(base, llm_model="modele-local")).status_code == 200
    ask = lambda: client.post("/api/assistant", json=dict(question="Comment protéger mes yeux ?", mode="patient")).json()
    assert ask()["text"] == reply[0] and "équilibrer son diabète" in seen[0]["prompt"]
    reply[0] = "Réponse sans source."
    r = ask()
    assert r["text"] is None and r["parts"]
    s.shutdown()
    client.put("/api/admin/settings", json=dict(base, llm_model=""))


def test_learning_from_corrections(client, case, dataset, models, tmp_path, monkeypatch, capsys):
    import sys
    from src import feedback
    from src.config import RUNS_DIR
    raw = client.get("/api/learning/export.zip").content
    z = zipfile.ZipFile(io.BytesIO(raw))
    assert "SMART" not in z.read("corrections.csv").decode() and len(z.namelist()) == client.get("/api/learning").json()["total"] + 1
    (tmp_path / "c.zip").write_bytes(raw)
    name = "multiclass_efficientnet_b0_none_ben"

    def run(*args):
        monkeypatch.setattr(sys, "argv", ["feedback", "--zip", str(tmp_path / "c.zip"), "--run", name, "--epochs", "1", "--workers", "0", *args])
        return feedback.main()
    with pytest.raises(SystemExit):
        run("--min", "1000")
    kept = run("--min", "1")
    assert kept == (RUNS_DIR / f"{name}_corrige" / "best.pt").exists()
    from src.dataset import find_image, get_splits
    import hashlib
    val = find_image(get_splits().query("split == 'val'").id_code.iloc[0]).read_bytes()
    with zipfile.ZipFile(tmp_path / "v.zip", "w") as v:
        v.writestr("images/fb1.png", val)
        v.writestr("corrections.csv", "id_code,diagnosis,corrected\nfb1,2,1\n")
    assert feedback.read_zip(tmp_path / "v.zip", {hashlib.md5(val).hexdigest()}) == ([], 1)


def test_admin_supervision(client, case):
    from api.main import app
    o = client.get("/api/admin/overview").json()
    assert o["reports"] == o["validated"] + o["corrected"] and sum(o["grades"]) + o["no_grade"] == o["exams"]
    assert len(client.get("/api/admin/models").json()["binary"]["version"]) == 10
    p = TestClient(app)
    client.put("/api/admin/settings", json=dict(clinic_name="", session_hours=8, allow_register=False))
    new = dict(name="Nouveau", username="nouveau1@gmail.com", password="motdepasse")
    assert p.post("/api/portal/register", json=new).status_code == 403
    client.put("/api/admin/settings", json=dict(clinic_name="", session_hours=8, allow_register=True))
    assert p.post("/api/portal/register", json=new).status_code == 200
    pid = next(a["id"] for a in client.get("/api/admin/accounts").json() if a["username"] == "nouveau1@gmail.com")
    assert p.delete(f"/api/admin/patients/{pid}").status_code == 401 and client.delete(f"/api/admin/patients/{pid}").status_code == 200
    assert p.get("/api/portal/record").status_code == 401 and p.post("/api/portal/login", json=new).status_code == 401
    for _ in range(5):
        p.post("/api/portal/login", json=dict(username="fantome", password="x"))
    assert any("bloquée" in a["action"] and a["detail"] == "fantome" for a in client.get("/api/admin/alerts").json())
    client.delete("/api/admin/alerts")
    assert client.get("/api/admin/alerts").json() == []


def test_notifications_lead_to_their_page(client):
    from api.main import app
    from api.clinic import FAILS
    from tests.conftest import PRO
    where = lambda: next((a["to"], a["open"], a["q"]) for a in client.get("/api/admin/alerts").json() if a["id"])
    p = TestClient(app)
    ask = dict(PRO, name="Dr Notif Un", username="notif.un@gmail.com", order_number="NOT-101", password="motdepasse")
    assert p.post("/api/auth/register", data=ask, files=dict(proof=("carte.png", png(fake_fundus(3, 2)), "image/png"))).status_code == 200
    did = next(d["id"] for d in client.get("/api/admin/doctors").json() if d["name"] == "Dr Notif Un")
    assert where() == ("doctors", did, None)
    assert client.post(f"/api/admin/doctors/{did}/refuse", json=dict(reason="Document illisible")).status_code == 200
    assert where() == ("journal", None, "Dr Notif Un")                    # le compte n'existe plus : son histoire reste
    assert p.post("/api/portal/register", json=dict(name="Notif", username="notif1@gmail.com", password="motdepasse")).status_code == 200
    code = next(a["code"] for a in client.get("/api/admin/accounts").json() if a["username"] == "notif1@gmail.com")
    for typed, page in (("notif1@gmail.com", ("accounts", None, code)), ("inconnu9", ("journal", None, "inconnu9"))):
        for _ in range(5):
            p.post("/api/portal/login", json=dict(username=typed, password="x"))
        assert where() == page
    for _ in range(5):
        p.post("/api/auth/login", json=dict(name="Dr Test", password="faux"))
    assert where() == ("doctors", None, "Dr Test")
    FAILS.clear()                                                         # les tests suivants se connectent avec ce compte
    client.delete("/api/admin/alerts")


def test_technical_error_is_reported(client, monkeypatch):
    from api import smart
    from api.main import app
    monkeypatch.setattr(smart, "_alerts", lambda c: 1 / 0)
    c = TestClient(app, raise_server_exceptions=False, cookies=client.cookies)
    assert c.get("/api/alerts").status_code == 500
    assert "ZeroDivisionError" in client.get("/api/admin/alerts").json()[0]["detail"]


def test_restore(client):
    """En dernier : remplace la base. Une archive refusée ne change rien ; une bonne archive ramène l'état sauvegardé."""
    pid = patient(client, "AVANT-SAUVEGARDE")
    e = exam(client, pid)
    good = client.post("/api/admin/backup", json=dict(password="motdepasse-long")).content
    later = patient(client, "APRES-SAUVEGARDE")
    send = lambda raw, key="": client.post("/api/admin/restore", files=dict(file=("s.zip", raw, "application/zip")), data=dict(password=key))

    def archive(**files):
        b = io.BytesIO()
        with zipfile.ZipFile(b, "w") as z:
            for n, v in files.items():
                z.writestr(n.replace("__", "/").replace("DOT", "."), v)
        return b.getvalue()
    assert all(send(x).status_code == 400 for x in (b"rien", archive(a="1"), archive(**{"clinicDOTdb": "pas une base"}),
                                                    archive(**{"clinicDOTdb": "x", "files__DOTDOT__DOTDOT__pirate": "x"})))
    assert client.get(f"/api/patients/{later}").status_code == 200
    assert send(good).status_code == send(good, "mauvais mot de passe").status_code == send(good[:-5], "motdepasse-long").status_code == 400
    assert client.get(f"/api/patients/{later}").status_code == 200
    r = send(good, "motdepasse-long")
    assert r.status_code == 200, r.text
    assert client.get("/api/patients").status_code == 401                    # il faut se reconnecter
    login_both(client)
    codes = [p["code"] for p in client.get("/api/patients").json()]
    assert "AVANT-SAUVEGARDE" in codes and "APRES-SAUVEGARDE" not in codes
    assert client.get(f"/api/exams/{e['id']}/image/original").status_code == 200


def test_search_understands_three_languages():
    from api.smart import parse_query
    same = [("Patients avec aggravation et sans rendez-vous", "Patients with worsening and no appointment", "مرضى لديهم تفاقم وبدون موعد"),
            ("Type 2 avec HbA1c supérieure à 8", "Type 2 with HbA1c above 8", "النوع 2 مع HbA1c أعلى من 8"),
            ("Degré 3 ou plus en attente de validation", "Grade 3 or more, awaiting validation", "الدرجة 3 أو أكثر في انتظار المصادقة")]
    for group in same:
        fr, en, ar = ([label for label, _ in parse_query(q)] for q in group)
        assert len(fr) == 2 and fr == en == ar


def test_every_doctor_sheet_is_translated():
    from api.corpus import FICHES
    assert all(len(f[lang]) == 2 for f in FICHES for lang in ("fr", "en", "ar"))
