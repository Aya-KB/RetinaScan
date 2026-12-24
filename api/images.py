"""Lecture sûre des images envoyées : taille limitée, fichier vide ou illisible refusé avec un message clair."""
import cv2
import numpy as np
from fastapi import HTTPException, UploadFile

MAX_MB = 25


async def read_image(file: UploadFile):
    """Retourne (octets d'origine, image RGB)."""
    raw = await file.read(MAX_MB * 2 ** 20 + 1)
    if len(raw) > MAX_MB * 2 ** 20:
        raise HTTPException(413, f"Image trop lourde : {MAX_MB} Mo maximum.")
    try:
        img = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR) if raw else None
    except cv2.error:            # dimensions annoncées aberrantes
        img = None
    if img is None:
        raise HTTPException(400, "Fichier illisible : envoyez une image JPG ou PNG.")
    return raw, cv2.cvtColor(img, cv2.COLOR_BGR2RGB)
