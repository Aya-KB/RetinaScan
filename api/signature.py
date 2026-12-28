"""Signature et cachet du médecin : images nettoyées, gardées dans la base et placées sur les comptes rendus qu'IL a vérifiés.
Ce sont des images, pas une signature électronique certifiée."""
import base64
from typing import Literal

import cv2
import numpy as np
from fastapi import APIRouter, Depends, File, HTTPException, UploadFile

from api.clinic import _exam_full, current_doctor, db, drop_unused, log, now, put_marks
from api.images import read_image

router = APIRouter(prefix="/api")
Kind = Literal["signature", "stamp"]
LABELS = dict(signature="Signature", stamp="Cachet")


def clean_ink(rgb):
    """Photo d'une feuille ou dessin : papier rendu blanc malgré les ombres, marges coupées. Retourne un PNG."""
    k = 1200 / max(rgb.shape[:2])
    img = cv2.resize(rgb, None, fx=k, fy=k, interpolation=cv2.INTER_AREA) if k < 1 else rgb
    size = max(15, max(img.shape[:2]) // 12) | 1
    paper = cv2.GaussianBlur(cv2.dilate(img, np.ones((size, size), np.uint8)), (0, 0), size / 2).astype(np.float32)      # couleur du papier autour de chaque point
    flat = np.minimum(255, img / np.maximum(paper, 1) * 255)
    out = (255 - np.clip((255 - flat - 30) * 1.3, 0, 255)).astype(np.uint8)
    mask = (out.min(axis=2) < 170).astype(np.uint8)
    n, labels, stats, _ = cv2.connectedComponentsWithStats(mask, connectivity=8)
    keep = [i for i in range(1, n) if stats[i, cv2.CC_STAT_AREA] >= 20]      # les points isolés sont du bruit
    area = sum(int(stats[i, cv2.CC_STAT_AREA]) for i in keep)
    if area < 150 or paper.mean() < 60:
        raise HTTPException(400, "Aucun tracé visible : utilisez une encre foncée sur une feuille blanche.")
    if area > 0.5 * mask.size:
        raise HTTPException(400, "Image trop sombre : photographiez la signature ou le cachet sur une feuille blanche, de près.")
    near = cv2.dilate(np.isin(labels, keep).astype(np.uint8), np.ones((7, 7), np.uint8))      # hors du tracé : blanc pur, sans ombre ni couleur
    out[near == 0] = 255
    x0, y0 = min(stats[i, 0] for i in keep), min(stats[i, 1] for i in keep)
    x1, y1 = max(stats[i, 0] + stats[i, 2] for i in keep), max(stats[i, 1] + stats[i, 3] for i in keep)
    out = out[max(0, y0 - 8):y1 + 8, max(0, x0 - 8):x1 + 8]
    k = min(1, 700 / out.shape[1], 400 / out.shape[0])
    out = cv2.resize(out, None, fx=k, fy=k, interpolation=cv2.INTER_AREA) if k < 1 else out
    return cv2.imencode(".png", cv2.cvtColor(out, cv2.COLOR_RGB2BGR), [cv2.IMWRITE_PNG_COMPRESSION, 9])[1].tobytes()


def _mine(c, did):
    rows = {r["kind"]: r for r in c.execute("SELECT kind, png FROM signatures WHERE doctor_id = ? AND active = 1", (did,))}
    return {k: "data:image/png;base64," + base64.b64encode(rows[k]["png"]).decode() if k in rows else None for k in LABELS}


def _retire(c, did, kind):
    """L'ancienne image reste sur les comptes rendus déjà signés ; si aucun ne l'utilise, elle est effacée."""
    n = c.execute("UPDATE signatures SET active = 0 WHERE doctor_id = ? AND kind = ? AND active = 1", (did, kind)).rowcount
    drop_unused(c)
    return n


@router.get("/signature")
def my_signature(doc=Depends(current_doctor)):
    with db() as c:
        return _mine(c, doc["id"])


@router.put("/signature/{kind}")
async def save_signature(kind: Kind, file: UploadFile = File(...), doc=Depends(current_doctor)):
    raw, rgb = await read_image(file)
    full = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_UNCHANGED)
    if full.ndim == 3 and full.shape[2] == 4 and full.dtype == np.uint8:      # fond transparent : posé sur du blanc
        a = full[:, :, 3:] / 255
        rgb = (full[:, :, 2::-1] * a + 255 * (1 - a)).astype(np.uint8)
    png = clean_ink(rgb)
    with db() as c:
        _retire(c, doc["id"], kind)
        c.execute("INSERT INTO signatures(doctor_id, kind, png, created_at) VALUES (?,?,?,?)", (doc["id"], kind, png, now()))
        log(c, doc["name"], f"{LABELS[kind]} enregistré" + ("e" if kind == "signature" else ""))
        return _mine(c, doc["id"])


@router.delete("/signature/{kind}")
def delete_signature(kind: Kind, doc=Depends(current_doctor)):
    with db() as c:
        if _retire(c, doc["id"], kind):
            log(c, doc["name"], f"{LABELS[kind]} supprimé" + ("e" if kind == "signature" else ""))
        return _mine(c, doc["id"])


@router.post("/exams/{eid}/sign")
def sign_exam(eid: int, doc=Depends(current_doctor)):
    """Signe un compte rendu vérifié avant l'enregistrement de la signature. Seul le médecin qui l'a vérifié peut le signer."""
    with db(doc) as c:
        e = c.execute("SELECT status, reviewed_by FROM live_exams WHERE id = ?", (eid,)).fetchone()
        if e is None:
            raise HTTPException(404, "Examen introuvable.")
        if e["status"] == "pending":
            raise HTTPException(409, "Validez ou corrigez d'abord cet examen.")
        if e["reviewed_by"] != doc["id"]:
            raise HTTPException(403, "Seul le médecin qui a vérifié cet examen peut le signer.")
        if _mine(c, doc["id"])["signature"] is None:
            raise HTTPException(409, "Enregistrez d'abord votre signature dans « Mon compte ».")
        put_marks(c, eid, doc["id"])
        log(c, doc["name"], "Compte rendu signé", f"Examen n° {eid}")
        return _exam_full(c, eid)
