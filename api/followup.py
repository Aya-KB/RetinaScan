"""Suivi dans le temps, deux outils pour le médecin :
 1) PROCHAIN CONTRÔLE de chaque patient (en retard, proche, prévu) : le dépistage n'est utile que si le patient revient ;
 2) PERFORMANCE RÉELLE DE L'IA : comparaison de ses propositions avec les décisions des médecins."""
import csv
import datetime as dt
import io
import math

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field

from api.clinic import current_doctor, db, notify, now, schema

router = APIRouter(prefix="/api")

schema("""
    CREATE TABLE IF NOT EXISTS followups(patient_id INTEGER PRIMARY KEY REFERENCES patients(id) ON DELETE CASCADE,
      due_date TEXT NOT NULL, note TEXT, last_exam_id INTEGER NOT NULL, doctor_id INTEGER REFERENCES doctors(id), created_at TEXT NOT NULL);
    """)

# Délai PROPOSÉ en jours selon le degré ; le médecin garde toujours la main. Valeurs prises dans les intervalles de
# l'ICO Guidelines for Diabetic Eye Care (2017) : 0 -> 1 à 2 ans ; 1 -> 6 à 12 mois ; 2 -> 3 à 6 mois ; 3 -> moins de 3 mois ;
# 4 -> moins d'un mois. Elles supposent l'absence d'oedème maculaire, que cette application ne détecte pas.
DELAYS = {0: 365, 1: 182, 2: 91, 3: 30, 4: 7}
UNKNOWN_DELAY = 30                  # rétinopathie confirmée mais degré non précisé
SOON_DAYS = 30


def _suggest(c, pid):
    """Date proposée d'après le dernier examen validé de chaque œil : on retient l'échéance la plus proche."""
    rows = c.execute("SELECT eye, exam_date, final_detected, final_grade FROM live_exams WHERE patient_id = ? AND status != 'pending' "
                     "ORDER BY exam_date, id", (pid,)).fetchall()
    best = None
    for r in {r["eye"]: r for r in rows}.values():
        grade = r["final_grade"] if r["final_grade"] is not None else (None if r["final_detected"] else 0)
        days = UNKNOWN_DELAY if grade is None else DELAYS[grade]
        due = max(dt.date.fromisoformat(r["exam_date"]) + dt.timedelta(days=days), dt.date.today()).isoformat()
        if best is None or due < best["due_date"]:
            best = dict(due_date=due, days=days, grade=grade, eye=r["eye"])
    return best


def _state(c, pid, f):
    """overdue / soon / planned ; received si un nouvel examen est arrivé depuis ; none si rien n'est programmé."""
    if f is None:
        return "none"
    if c.execute("SELECT 1 FROM live_exams WHERE patient_id = ? AND id > ? AND exam_date >= ? AND NOT (status = 'pending' AND ai_only = 1)",
                 (pid, f["last_exam_id"], f["created_at"][:10])).fetchone():
        return "received"
    left = (dt.date.fromisoformat(f["due_date"]) - dt.date.today()).days
    return "overdue" if left < 0 else "soon" if left <= SOON_DAYS else "planned"


def _full(c, pid):
    f = c.execute("SELECT f.*, d.name AS doctor FROM followups f LEFT JOIN doctors d ON d.id = f.doctor_id WHERE f.patient_id = ?", (pid,)).fetchone()
    return dict(state=_state(c, pid, f), suggestion=_suggest(c, pid),
                followup=dict(due_date=f["due_date"], note=f["note"], doctor=f["doctor"], created_at=f["created_at"]) if f else None)


def patient_followup(pid):
    """Vue du patient : la date et la consigne, sans la proposition automatique."""
    with db() as c:
        x = _full(c, pid)
    return dict(x["followup"], state=x["state"]) if x["followup"] and x["state"] != "received" else None


class FollowupIn(BaseModel):
    due_date: dt.date
    note: str = Field(default="", max_length=300)


def _need_patient(c, pid):
    if c.execute("SELECT 1 FROM live_patients WHERE id = ?", (pid,)).fetchone() is None:
        raise HTTPException(404, "Patient introuvable.")


@router.get("/patients/{pid}/followup")
def get_followup(pid: int, doc=Depends(current_doctor)):
    with db(doc) as c:
        _need_patient(c, pid)
        return _full(c, pid)


@router.put("/patients/{pid}/followup")
def set_followup(pid: int, body: FollowupIn, doc=Depends(current_doctor)):
    if body.due_date < dt.date.today():
        raise HTTPException(400, "La date du prochain contrôle ne peut pas être dans le passé.")
    with db(doc) as c:
        _need_patient(c, pid)
        last = c.execute("SELECT COALESCE(MAX(id), 0) FROM live_exams WHERE patient_id = ?", (pid,)).fetchone()[0]
        c.execute("INSERT OR REPLACE INTO followups VALUES (?,?,?,?,?,?)",
                  (pid, body.due_date.isoformat(), body.note.strip() or None, last, doc["id"], now()))
        notify(c, pid, "followup", body.due_date.isoformat())
        return _full(c, pid)


@router.delete("/patients/{pid}/followup")
def remove_followup(pid: int, doc=Depends(current_doctor)):
    with db(doc) as c:
        _need_patient(c, pid)
        c.execute("DELETE FROM followups WHERE patient_id = ?", (pid,))
        return _full(c, pid)


@router.get("/followups")
def list_followups(doc=Depends(current_doctor)):
    """Patients à suivre : contrôle programmé, ou au moins un examen validé."""
    out = []
    with db(doc) as c:
        for p in c.execute("SELECT id, code, name FROM live_patients ORDER BY code").fetchall():
            x = _full(c, p["id"])
            if x["followup"] or x["suggestion"]:
                out.append(dict(x, patient_id=p["id"], code=p["code"], name=p["name"]))
    return out


# ------------------------------------------------------------------ performance de l'IA face aux médecins
def wilson(k, n, z=1.96):
    """Proportion et intervalle de confiance à 95 % de Wilson, correct même pour de petits effectifs."""
    if n == 0:
        return None
    p, d = k / n, 1 + z * z / n
    mid, half = (p + z * z / (2 * n)) / d, z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return dict(value=p, low=max(0.0, mid - half), high=min(1.0, mid + half), k=k, n=n)


def _reviewed(c):
    return c.execute("SELECT * FROM live_exams WHERE status != 'pending' ORDER BY id").fetchall()


@router.get("/monitoring")
def monitoring(doc=Depends(current_doctor)):
    with db(doc) as c:
        rows = _reviewed(c)
        pending = c.execute("SELECT COUNT(*) FROM live_exams WHERE status = 'pending' AND ai_only = 0").fetchone()[0]
    count = lambda ai, med: sum(r["ai_detected"] == ai and r["final_detected"] == med for r in rows)
    tp, fp, fn, tn = count(1, 1), count(1, 0), count(0, 1), count(0, 0)
    graded = [r for r in rows if r["ai_grade"] is not None and r["final_grade"] is not None]
    matrix = [[sum(r["final_grade"] == i and r["ai_grade"] == j for r in graded) for j in range(5)] for i in range(5)]
    return dict(
        reviewed=len(rows), pending=pending, tp=tp, fp=fp, fn=fn, tn=tn,
        corrected=wilson(sum(r["status"] == "corrected" for r in rows), len(rows)),
        sensitivity=wilson(tp, tp + fn), specificity=wilson(tn, tn + fp),
        grade_exact=wilson(sum(r["ai_grade"] == r["final_grade"] for r in graded), len(graded)),
        grade_within_1=wilson(sum(abs(r["ai_grade"] - r["final_grade"]) <= 1 for r in graded), len(graded)),
        discordant=sum(r["ai_discordant"] for r in rows), matrix=matrix, missed=[r["id"] for r in rows if r["final_detected"] and not r["ai_detected"]],
    )


@router.get("/monitoring/export.csv")
def export(doc=Depends(current_doctor)):
    """Examens relus, sans identité, date ni commentaire : base d'une future évaluation ou d'un réentraînement."""
    cols = ("id", "eye", "ai_detected", "ai_probability", "ai_grade", "ai_discordant", "status", "final_detected", "final_grade")
    buf = io.StringIO()
    w = csv.writer(buf, delimiter=";")
    w.writerow(("examen",) + cols[1:])
    with db(doc) as c:
        w.writerows([r[k] for k in cols] for r in _reviewed(c))
    return Response("\ufeff" + buf.getvalue(), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": 'attachment; filename="ia_vs_medecin.csv"', "Cache-Control": "no-store"})
