"""Rendez-vous : horaires du médecin, demande du patient, réponse, annulation, cloisonnement."""
import datetime as dt

import pytest
from fastapi.testclient import TestClient

from tests.conftest import PRO, agree


def join(client, code, doctor="Dr Test"):
    """Patient connecté qui a donné son accord."""
    from api.main import app
    pid = client.post("/api/patients", json=dict(code=code)).json()["id"]
    p, access = TestClient(app), client.post(f"/api/patients/{pid}/access").json()
    p.post("/api/portal/login", json=access)
    p.post("/api/portal/password", json=dict(current=access["password"], new="nouveaumotdepasse"))
    agree(p, doctor)
    return pid, p


def ask(p, at, reason="Autre", **more):
    return p.post("/api/portal/appointments", json=dict(at=at, reason=reason, **more))


BASE = dict(open=True, days=[0, 1, 2, 3, 4, 5, 6], morning=["09:00", "10:00"], afternoon=None, minutes=30, off=[])


@pytest.fixture(scope="module")
def case(client):
    assert client.put("/api/appointments/agenda", json=BASE).status_code == 200
    (a, pa), (b, pb) = join(client, "RDV-1"), join(client, "RDV-2")
    return dict(a=a, pa=pa, b=b, pb=pb, day=(dt.date.today() + dt.timedelta(3)).isoformat())


def slots(p, day):
    return next((d["times"] for d in p.get("/api/portal/appointments").json()["slots"] if d["day"] == day), [])


def test_agenda(client, case):
    day = case["day"]
    assert slots(case["pa"], day) == ["09:00", "09:30"]
    for bad in (dict(morning=["10:00", "09:00"]), dict(morning=None), dict(days=[]), dict(morning=["9h", "10h"]), dict(afternoon=["09:30", "11:00"])):
        assert client.put("/api/appointments/agenda", json=dict(BASE, **bad)).status_code == 400
    assert client.put("/api/appointments/agenda", json=dict(BASE, days=[9])).status_code == 422
    client.put("/api/appointments/agenda", json=dict(BASE, off=[day]))
    assert slots(case["pa"], day) == []                                  # jour d'absence
    client.put("/api/appointments/agenda", json=dict(BASE, open=False))
    assert case["pa"].get("/api/portal/appointments").json()["slots"] == []
    client.put("/api/appointments/agenda", json=BASE)


def test_ask_confirm_refuse_cancel(client, case):
    pa, pb, day = case["pa"], case["pb"], case["day"]
    for bad in (f"{day}T08:00", f"{day}T09:10", f"{dt.date.today()}T09:00", "2020-01-01T09:00", f"{day}T09:00:30"):
        assert ask(pa, bad).status_code == 409
    assert ask(pa, f"{day}T09:00", "Raison inventée").status_code == 422
    r = ask(pa, f"{day}T09:00", "Discuter d'un résultat", message="  Ma vue baisse  ").json()
    assert r["items"][0]["state"] == "asked" and r["items"][0]["message"] == "Ma vue baisse"
    assert ask(pa, f"{day}T09:30").status_code == 409                    # un seul rendez-vous à venir
    assert ask(pb, f"{day}T09:00").status_code == 409 and slots(pb, day) == ["09:30"]      # créneau réservé dès la demande
    client.put("/api/appointments/agenda", json=dict(BASE, minutes=60))
    assert slots(pb, day) == []                                          # une durée plus longue ne chevauche pas un rendez-vous pris
    client.put("/api/appointments/agenda", json=BASE)
    aid = r["items"][0]["id"]
    assert pa.get(f"/api/portal/appointments/{aid}/agenda.ics").status_code == 404      # pas encore confirmé
    assert client.get(f"/api/patients/{case['a']}/followup").json()["visit"] is None
    go = lambda action, text="", i=aid: client.post(f"/api/appointments/{i}/answer", json=dict(action=action, text=text))
    assert go("refuse").status_code == 400 and go("cancel", "x").status_code == 409
    assert go("confirm").status_code == 200 and go("confirm").status_code == 409
    assert client.get(f"/api/patients/{case['a']}/followup").json()["visit"] == f"{day}T09:00" == pa.get("/api/portal/record").json()["visit"]
    ics = pa.get(f"/api/portal/appointments/{aid}/agenda.ics").text
    assert f"DTSTART:{day.replace('-', '')}T090000" in ics and "Dr Test" in ics
    note = pa.get("/api/portal/notifications").json()["items"][0]
    assert (note["kind"], note["detail"]) == ("visit_yes", f"{day}T09:00")
    assert go("cancel", "Je suis absent ce jour-là.").status_code == 200
    mine = pa.get("/api/portal/appointments").json()["items"][0]
    assert mine["state"] == "cancelled" and mine["answer"] == "Je suis absent ce jour-là." and slots(pb, day) == ["09:00", "09:30"]
    second = ask(pb, f"{day}T09:00").json()["items"][0]["id"]
    assert pa.post(f"/api/portal/appointments/{second}/cancel").status_code == 404      # rendez-vous d'un autre patient
    assert go("refuse", "Venez plutôt lundi.", second).status_code == 200
    third = ask(pb, f"{day}T09:30").json()["items"][0]["id"]
    assert pb.post(f"/api/portal/appointments/{third}/cancel").status_code == 200 and go("confirm", "", third).status_code == 409


def test_other_doctor_and_change(client, case):
    from api.main import app
    first = client.post("/api/admin/doctors", json=dict(PRO, name="Dr Agenda", order_number="AGE-123", seen=True)).json()
    other = TestClient(app)
    other.post("/api/auth/login", json=first)
    other.post("/api/auth/password", json=dict(current=first["password"], new="motdepasse3"))
    pa, day = case["pa"], case["day"]
    aid = ask(pa, f"{day}T09:00").json()["items"][0]["id"]
    assert other.post(f"/api/appointments/{aid}/answer", json=dict(action="confirm")).status_code == 404 and other.get("/api/appointments").json()["items"] == []
    assert pa.get("/api/appointments").status_code == 401 and client.post("/api/auth/logout?space=admin").status_code == 200
    did = next(d["id"] for d in pa.get("/api/portal/doctors").json() if d["name"] == "Dr Agenda")
    pa.post("/api/portal/doctor", json=dict(doctor_id=did))              # l'ancien rendez-vous est annulé et le créneau libéré
    x = pa.get("/api/portal/appointments").json()
    assert x["items"][0]["state"] == "cancelled" and x["doctor"]["name"] == "Dr Agenda" and slots(case["pb"], day) == ["09:00", "09:30"]
    assert all(i["patient_id"] != case["a"] for i in client.get("/api/appointments").json()["items"])
