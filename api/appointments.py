"""Rendez-vous : le médecin fixe ses horaires, le patient demande un créneau libre, le médecin confirme ou refuse.
Un créneau est réservé dès la demande, pour que deux patients ne puissent pas choisir le même."""
import datetime as dt
import json
import re
import sqlite3
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field, field_validator

from api.clinic import current_doctor, db, log, notify, now, schema
from api.portal import _my_doctor, ready_patient

router = APIRouter(prefix="/api")
schema("""
    CREATE TABLE IF NOT EXISTS appointments(id INTEGER PRIMARY KEY, patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
      doctor_id INTEGER NOT NULL REFERENCES doctors(id), at TEXT NOT NULL, minutes INTEGER NOT NULL, reason TEXT NOT NULL, message TEXT,
      state TEXT NOT NULL DEFAULT 'asked', answer TEXT, created_at TEXT NOT NULL, answered_at TEXT);
    CREATE UNIQUE INDEX IF NOT EXISTS one_visit_per_slot ON appointments(doctor_id, at) WHERE state IN ('asked', 'confirmed');
    """, (("doctors", "agenda", "TEXT"),))

REASONS = ("Contrôle du fond d'œil", "Discuter d'un résultat", "Baisse de la vue ou gêne", "Autre")
AHEAD = 60                  # le patient peut réserver de demain à 60 jours
DEFAULT = dict(open=True, days=[0, 1, 2, 3, 4], morning=["09:00", "12:00"], afternoon=["14:00", "17:00"], minutes=30, off=[])      # 0 = lundi


def agenda_of(row):
    return dict(DEFAULT, **json.loads(row["agenda"] or "{}"))


def _now():
    return dt.datetime.now().isoformat(timespec="minutes")


def free_slots(c, did):
    """Créneaux libres du médecin, par jour, du lendemain à AHEAD jours."""
    a = agenda_of(c.execute("SELECT agenda FROM doctors WHERE id = ?", (did,)).fetchone())
    if not a["open"]:
        return []
    taken = [(dt.datetime.fromisoformat(r["at"]), r["minutes"]) for r in c.execute("SELECT at, minutes FROM appointments WHERE doctor_id = ? AND state IN ('asked', 'confirmed') AND at > ?", (did, _now()))]
    out, step = [], dt.timedelta(minutes=a["minutes"])
    for n in range(1, AHEAD + 1):
        day = dt.date.today() + dt.timedelta(days=n)
        if day.weekday() not in a["days"] or day.isoformat() in a["off"]:
            continue
        times = []
        for part in filter(None, (a["morning"], a["afternoon"])):
            t, end = (dt.datetime.fromisoformat(f"{day}T{h}") for h in part)
            while t + step <= end:
                if not any(t < s + dt.timedelta(minutes=m) and s < t + step for s, m in taken):
                    times.append(f"{t:%H:%M}")
                t += step
        if times:
            out.append(dict(day=day.isoformat(), times=times))
    return out


def next_visit(c, pid):
    """Prochain rendez-vous confirmé du patient."""
    r = c.execute("SELECT at FROM appointments WHERE patient_id = ? AND state = 'confirmed' AND at > ? ORDER BY at LIMIT 1", (pid, _now())).fetchone()
    return r["at"] if r else None


# ------------------------------------------------------------------ côté patient
def _mine(c, pid):
    return [dict(r) for r in c.execute("SELECT a.id, a.at, a.minutes, a.reason, a.message, a.state, a.answer, a.created_at, d.name AS doctor, d.workplace, d.city, a.at > ? AS coming "
                                       "FROM appointments a JOIN doctors d ON d.id = a.doctor_id WHERE a.patient_id = ? ORDER BY a.at DESC, a.id DESC", (_now(), pid))]


@router.get("/portal/appointments")
def my_appointments(a=Depends(ready_patient)):
    with db() as c:
        doctor = _my_doctor(c, a["doctor_id"])
        return dict(doctor=doctor, reasons=REASONS, items=_mine(c, a["patient_id"]), slots=free_slots(c, doctor["id"]) if doctor else [])


class Ask(BaseModel):
    at: dt.datetime
    reason: Literal[REASONS]
    message: str = Field(default="", max_length=300)


@router.post("/portal/appointments")
def ask_appointment(body: Ask, a=Depends(ready_patient)):
    at = body.at.replace(tzinfo=None)
    with db() as c:
        c.execute("BEGIN IMMEDIATE")      # deux demandes au même instant sont traitées l'une après l'autre
        doctor = _my_doctor(c, a["doctor_id"])
        if doctor is None:
            raise HTTPException(409, "Choisissez d'abord votre médecin.")
        if c.execute("SELECT 1 FROM appointments WHERE patient_id = ? AND state IN ('asked', 'confirmed') AND at > ?", (a["patient_id"], _now())).fetchone():
            raise HTTPException(409, "Vous avez déjà un rendez-vous à venir : annulez-le pour en choisir un autre.")
        if f"{at:%H:%M}" not in next((d["times"] for d in free_slots(c, doctor["id"]) if d["day"] == at.date().isoformat()), []) or at.second or at.microsecond:
            raise HTTPException(409, "Ce créneau n'est plus libre : choisissez-en un autre.")
        minutes = agenda_of(c.execute("SELECT agenda FROM doctors WHERE id = ?", (doctor["id"],)).fetchone())["minutes"]
        try:
            c.execute("INSERT INTO appointments(patient_id, doctor_id, at, minutes, reason, message, created_at) VALUES (?,?,?,?,?,?,?)",
                      (a["patient_id"], doctor["id"], at.isoformat(timespec="minutes"), minutes, body.reason, body.message.strip() or None, now()))
        except sqlite3.IntegrityError:
            raise HTTPException(409, "Ce créneau n'est plus libre : choisissez-en un autre.")
        log(c, a["username"], "Rendez-vous demandé")
    return my_appointments(a)


@router.post("/portal/appointments/{aid}/cancel")
def cancel_mine(aid: int, a=Depends(ready_patient)):
    with db() as c:
        if not c.execute("UPDATE appointments SET state = 'cancelled', answered_at = ? WHERE id = ? AND patient_id = ? AND state IN ('asked', 'confirmed') AND at > ?",
                         (now(), aid, a["patient_id"], _now())).rowcount:
            raise HTTPException(404, "Rendez-vous introuvable ou déjà passé.")
        log(c, a["username"], "Rendez-vous annulé par le patient")
    return my_appointments(a)


@router.get("/portal/appointments/{aid}/agenda.ics")
def visit_calendar(aid: int, a=Depends(ready_patient)):
    """Fichier d'agenda du rendez-vous confirmé, avec un rappel la veille et deux heures avant."""
    with db() as c:
        r = next((x for x in _mine(c, a["patient_id"]) if x["id"] == aid and x["state"] == "confirmed"), None)
    if r is None:
        raise HTTPException(404, "Rendez-vous introuvable.")
    start = dt.datetime.fromisoformat(r["at"])
    clean = lambda s: s.replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace("\n", " ")
    alarm = lambda t: ["BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:Rendez-vous médical", f"TRIGGER:-{t}", "END:VALARM"]
    lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//RetinaScan//FR", "BEGIN:VEVENT", f"UID:retinascan-rdv-{aid}@localhost", f"DTSTAMP:{dt.datetime.now(dt.timezone.utc):%Y%m%dT%H%M%SZ}",
             f"DTSTART:{start:%Y%m%dT%H%M%S}", f"DTEND:{start + dt.timedelta(minutes=r['minutes']):%Y%m%dT%H%M%S}", f"SUMMARY:{clean('Rendez-vous avec ' + r['doctor'])}",
             f"LOCATION:{clean(', '.join(filter(None, (r['workplace'], r['city']))))}", *alarm("P1D"), *alarm("PT2H"), "END:VEVENT", "END:VCALENDAR", ""]
    return Response("\r\n".join(lines), media_type="text/calendar; charset=utf-8", headers={"Content-Disposition": 'attachment; filename="rendez-vous.ics"', "Cache-Control": "no-store"})


# ------------------------------------------------------------------ côté médecin
@router.get("/appointments")
def appointments(doc=Depends(current_doctor)):
    """Rendez-vous de SES patients (un patient parti chez un autre médecin n'y figure plus) et horaires."""
    with db(doc) as c:
        rows = c.execute("SELECT a.id, a.patient_id, a.at, a.minutes, a.reason, a.message, a.state, a.answer, a.created_at, p.code, p.name, a.at > ? AS coming "
                         "FROM appointments a JOIN live_patients p ON p.id = a.patient_id WHERE a.doctor_id = ? ORDER BY a.at", (_now(), doc["id"])).fetchall()
        return dict(items=[dict(r) for r in rows], agenda=agenda_of(c.execute("SELECT agenda FROM doctors WHERE id = ?", (doc["id"],)).fetchone()))


HOUR = r"^([01]\d|2[0-3]):[0-5]\d$"


class Agenda(BaseModel):
    open: bool
    days: list[int] = Field(max_length=7)
    morning: Optional[list[str]] = None
    afternoon: Optional[list[str]] = None
    minutes: Literal[15, 20, 30, 45, 60]
    off: list[dt.date] = Field(default=[], max_length=120)

    @field_validator("days")
    @classmethod
    def week(cls, v):
        if any(d not in range(7) for d in v):
            raise ValueError("jour invalide")
        return sorted(set(v))


@router.put("/appointments/agenda")
def set_agenda(body: Agenda, doc=Depends(current_doctor)):
    """Les rendez-vous déjà pris ne changent pas."""
    parts = [p for p in (body.morning, body.afternoon) if p]
    if any(len(p) != 2 or not all(re.match(HOUR, h) for h in p) or p[0] >= p[1] for p in parts):
        raise HTTPException(400, "Horaires invalides : l'heure de fin doit être après l'heure de début.")
    if body.open and (not body.days or not parts):
        raise HTTPException(400, "Choisissez au moins un jour et une plage horaire.")
    if len(parts) == 2 and body.morning[1] > body.afternoon[0]:
        raise HTTPException(400, "Le matin doit se terminer avant le début de l'après-midi.")
    off = sorted({d.isoformat() for d in body.off if d >= dt.date.today()})
    with db(doc) as c:
        c.execute("UPDATE doctors SET agenda = ? WHERE id = ?", (json.dumps(dict(body.model_dump(exclude={"off"}), off=off)), doc["id"]))
        log(c, doc["name"], "Horaires de rendez-vous modifiés")
    return appointments(doc)


class Answer(BaseModel):
    action: Literal["confirm", "refuse", "cancel"]
    text: str = Field(default="", max_length=300)


@router.post("/appointments/{aid}/answer")
def answer(aid: int, body: Answer, doc=Depends(current_doctor)):
    """Confirme ou refuse une demande, ou annule un rendez-vous confirmé. Un refus et une annulation sont expliqués au patient."""
    before, after, kind, text = dict(confirm=("asked", "confirmed", "visit_yes", "Rendez-vous confirmé"), refuse=("asked", "refused", "visit_no", "Rendez-vous refusé"),
                                     cancel=("confirmed", "cancelled", "visit_off", "Rendez-vous annulé par le médecin"))[body.action]
    if body.action != "confirm" and not body.text.strip():
        raise HTTPException(400, "Écrivez un message au patient pour expliquer.")
    with db(doc) as c:
        r = c.execute("SELECT * FROM appointments WHERE id = ? AND doctor_id = ? AND patient_id IN (SELECT id FROM live_patients)", (aid, doc["id"])).fetchone()
        if r is None:
            raise HTTPException(404, "Rendez-vous introuvable.")
        if r["at"] <= _now() or not c.execute("UPDATE appointments SET state = ?, answer = ?, answered_at = ? WHERE id = ? AND state = ?",
                                              (after, body.text.strip() or None, now(), aid, before)).rowcount:
            raise HTTPException(409, "Ce rendez-vous a changé entre-temps : la liste est mise à jour.")
        notify(c, r["patient_id"], kind, r["at"])
        log(c, doc["name"], text)
    return appointments(doc)
