"""Base de démonstration pour la mise en ligne : des comptes et des patients fictifs, séparés des données de la clinique.
Lancé par mettre_en_ligne.ps1. À la main : PFA_CLINIC_DIR=outputs/clinic_demo python -m api.demo"""
import datetime as dt
import os
import secrets
import sys

if not os.getenv("PFA_CLINIC_DIR"):
    sys.exit("Indiquez PFA_CLINIC_DIR : la base de démonstration ne doit pas se mélanger aux données de la clinique.")

from api import main  # noqa: E402,F401      (crée toutes les tables)
from api.clinic import BASE, PatientIn, SetupIn, _create_doctor, _hash, create_patient, db, now, save_pro  # noqa: E402
from api.smart import MeasureIn, _add_measure  # noqa: E402

PATIENTS = [("P-0001", "Patient Exemple A", 1961, 2010, [(-180, 7.2, 132, 81), (-20, 8.4, 146, 88)]), ("P-0002", "Patient Exemple B", 1974, 2018, [(-30, 6.6, 124, 78)]),
            ("P-0003", "Patient Exemple C", 1955, 2004, [])]


def seed():
    """Remplit une base vide. Renvoie les comptes créés, ou None si la base contient déjà des comptes."""
    with db() as c:
        if c.execute("SELECT 1 FROM doctors").fetchone():
            return None
        word = lambda: secrets.token_urlsafe(9)      # mots de passe au hasard : l'adresse sera publique
        admin, doctor, patient = word(), word(), word()
        _create_doctor(c, SetupIn(name="Admin Demo", password=admin), True)
        doc = _create_doctor(c, SetupIn(name="Dr Demo", password=doctor), False)
        save_pro(c, doc["id"], dict(specialty="Ophtalmologie", order_number="DEMO-1", workplace="Clinique Exemple", city="Rabat", contact="05 00 00 00 00"))
        c.execute("UPDATE doctors SET verified_at = ?, verified_by = ? WHERE id = ?", (now(), "Admin Demo", doc["id"]))
    for code, name, birth, since, measures in PATIENTS:
        p = create_patient(PatientIn(code=code, name=name, birth_year=birth, diabetes="Type 2", diabetes_since=since), doc)
        with db() as c:
            for days, hba1c, sys_, dia in measures:
                _add_measure(c, p["id"], MeasureIn(day=dt.date.today() + dt.timedelta(days=days), hba1c=hba1c, systolic=sys_, diastolic=dia), False)
            if code == "P-0001":
                salt = secrets.token_bytes(16)
                c.execute("INSERT INTO patient_accounts(patient_id, username, salt, pw_hash, must_change, created_at) VALUES (?,?,?,?,0,?)", (p["id"], code, salt, _hash(patient, salt), now()))
    return [("Espace admin", "Admin Demo", admin), ("Espace médecin", "Dr Demo", doctor), ("Espace patient", "P-0001", patient)]


if __name__ == "__main__":
    accounts, file = seed(), BASE / "comptes.txt"
    if accounts:
        file.write_text("Comptes de démonstration (patients fictifs)\n" + "".join(f"{s} : {n}   mot de passe : {p}\n" for s, n, p in accounts), encoding="utf-8")
    print(f"Comptes de démonstration : {file}")
