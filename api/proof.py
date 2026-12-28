"""Preuves demandées à un médecin avant d'ouvrir son compte : spécialité, numéro d'Ordre, lieu d'exercice, contact et justificatif.
L'application ne peut pas confirmer seule qu'un numéro d'Ordre est vrai : c'est l'administrateur qui le contrôle."""
import re
import secrets

import cv2
import numpy as np
from fastapi import HTTPException, UploadFile

SPECIALTIES = ("Ophtalmologie", "Endocrinologie et diabétologie", "Médecine générale", "Médecine interne", "Autre")
TYPES = {".pdf": "application/pdf", ".png": "image/png", ".jpg": "image/jpeg"}
MAX_MB = 10
EMAIL, PHONE = re.compile(r"[^@\s]+@[^@\s]+\.[^@\s]{2,}"), re.compile(r"\+?[\d\s.()-]+")


def order_key(number):
    """Numéro comparable : « 12-345 » et « 12 345 » se valent."""
    return re.sub(r"[^A-Z0-9]", "", (number or "").upper())


def clean(specialty, order_number, workplace, city, contact):
    v = dict(specialty=specialty, order_number=order_number, workplace=workplace, city=city, contact=contact)
    v = {k: " ".join((x or "").split()) for k, x in v.items()}
    if v["specialty"] not in SPECIALTIES:
        raise HTTPException(400, "Choisissez une spécialité.")
    if not re.fullmatch(r"[A-Za-z0-9 ./-]{3,30}", v["order_number"]) or len(re.findall(r"\d", v["order_number"])) < 3:
        raise HTTPException(400, "Numéro d'Ordre invalide : indiquez au moins 3 chiffres.")
    if not 2 <= len(v["workplace"]) <= 120 or not 2 <= len(v["city"]) <= 60:
        raise HTTPException(400, "Indiquez votre lieu d'exercice et la ville.")
    phone = PHONE.fullmatch(v["contact"]) and 8 <= len(re.findall(r"\d", v["contact"])) <= 15
    if len(v["contact"]) > 120 or not (phone or EMAIL.fullmatch(v["contact"])):
        raise HTTPException(400, "Indiquez un téléphone ou un e-mail professionnel valide.")
    return v


def check_order(c, number, did=None):
    if any(r["id"] != did and order_key(r["order_number"]) == order_key(number) for r in c.execute("SELECT id, order_number FROM doctors WHERE order_number IS NOT NULL")):
        raise HTTPException(409, "Ce numéro d'Ordre est déjà utilisé par un autre compte.")


def read_proof(file: UploadFile):
    """Retourne (nom de fichier tiré au hasard, octets). Le type vient du contenu, jamais du nom envoyé."""
    raw = file.file.read(MAX_MB * 2 ** 20 + 1)
    if len(raw) > MAX_MB * 2 ** 20:
        raise HTTPException(413, f"Justificatif trop lourd : {MAX_MB} Mo maximum.")
    ext = ".pdf" if raw.startswith(b"%PDF-") else ".png" if raw.startswith(b"\x89PNG") else ".jpg" if raw.startswith(b"\xff\xd8\xff") else None
    if ext and ext != ".pdf":
        try:
            ext = ext if cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR) is not None else None
        except cv2.error:
            ext = None
    if ext is None:
        raise HTTPException(400, "Justificatif illisible : envoyez un fichier JPG, PNG ou PDF.")
    return secrets.token_hex(16) + ext, raw
