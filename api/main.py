"""API FastAPI : reçoit une image de fond d'oeil, renvoie prédiction + explications (R12).
Lancer depuis la racine du projet : uvicorn api.main:app --port 8000"""
import base64
import json
import os
import threading
from contextlib import asynccontextmanager

import cv2
import torch
from fastapi import Depends, FastAPI, File, HTTPException, Request, UploadFile
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware

from api.images import read_image
from src.config import RUNS_DIR, STAGES
from src.dataset import enhance, resize_crop, to_tensor
from src.explain import GradCAM, agreement, occlusion_map, overlay
from src.metrics import apply_temperature
from src.model import target_layer
from src.quality import quality
from src.utils import get_device, load_run
from api.clinic import ONLINE, current_doctor, router as clinic_router



@asynccontextmanager
async def lifespan(_app):
    load_models()                # au démarrage du serveur
    yield


app = FastAPI(title="RetinaScan - dépistage de la rétinopathie diabétique (prototype)", lifespan=lifespan,
              **(dict(docs_url=None, redoc_url=None, openapi_url=None) if ONLINE else {}))      # en ligne, la liste des adresses n'est pas publiée
app.add_middleware(CORSMiddleware, allow_origins=["http://localhost:5173"], allow_methods=["*"], allow_headers=["*"])


@app.middleware("http")
async def no_cache(request: Request, call_next):
    """Aucune réponse de l'API n'est gardée par le navigateur ni par l'hébergeur du site : elles contiennent des données de patients."""
    response = await call_next(request)
    response.headers.setdefault("Cache-Control", "no-store")
    return response


device = get_device()
MODELS = {}
LOCK = threading.Lock()      # les hooks Grad-CAM modifient le modèle : une requête à la fois


def _find_run(task):
    name = os.getenv(f"PFA_{task.upper()}_RUN")         # ex. PFA_BINARY_RUN=binary_efficientnet_b0_weighted_ben
    if name:
        return RUNS_DIR / name
    # sinon : le meilleur score de VALIDATION (jamais le test) parmi les modèles disponibles
    def score(d):
        cfg = d / "config.json"
        return json.loads(cfg.read_text()).get("best_val_score", 0) if cfg.exists() else 0
    runs = [d for d in sorted(RUNS_DIR.glob(f"{task}_*")) if (d / "best.pt").exists()]
    return max(runs, key=score, default=None)


def load_models():
    for task in ("binary", "multiclass"):
        run = _find_run(task)
        if run is not None and (run / "best.pt").exists():
            model, cfg = load_run(run, device)
            thr, temp = 0.5, None
            if (run / "metrics.json").exists():
                m = json.loads((run / "metrics.json").read_text())
                thr, temp = m.get("threshold", 0.5), m.get("calibration", {}).get("temperature")
            MODELS[task] = dict(model=model, cfg=cfg, thr=thr, temp=temp, name=run.name)
            print(f"Modèle {task} chargé : {run.name}")


def b64(img):
    ok, buf = cv2.imencode(".png", cv2.cvtColor(img, cv2.COLOR_RGB2BGR))
    return "data:image/png;base64," + base64.b64encode(buf).decode()


@torch.no_grad()
def stability(model, x, thr):
    """Même image présentée sous 8 orientations (rotations de 90 degrés et miroirs), sans sens privilégié pour un fond d'oeil.
    Si la décision change selon l'orientation, elle est fragile : le médecin doit être prévenu."""
    views = torch.cat([torch.rot90(v, k, (2, 3)) for v in (x, x.flip(3)) for k in range(4)])
    p = torch.softmax(model(views), 1)[:, 1].cpu().numpy()
    return dict(n=len(p), agree=int(((p >= thr) == (p[0] >= thr)).sum()), min=float(p.min()), max=float(p.max()))


@app.get("/api/health")
def health():
    return dict(status="ok", device=str(device), models={k: v["name"] for k, v in MODELS.items()})


@app.post("/api/predict")
async def predict_image(file: UploadFile = File(...), doc=Depends(current_doctor)):
    """Résultat brut de l'IA, sans enregistrement : réservé aux médecins, un patient ne reçoit que des avis validés."""
    if "binary" not in MODELS:
        raise HTTPException(503, "Aucun modèle binaire trouvé : entraînez d'abord un modèle (voir README).")
    _, img = await read_image(file)

    with LOCK:
        b = MODELS["binary"]
        size = b["cfg"]["size"]
        base = resize_crop(img, size)
        x = to_tensor(enhance(base, size, b["cfg"]["preprocess"]))[None].to(device)
        with torch.no_grad():
            p = torch.softmax(b["model"](x), 1)[0].cpu().numpy()
        p_dr = float(p[1])
        stab = stability(b["model"], x, b["thr"])
        gc = GradCAM(b["model"], target_layer(b["model"], b["cfg"]["arch"]))
        try:
            cam = gc(x, 1)
        finally:
            gc.remove()
        occ = occlusion_map(b["model"], x, 1)
        pear, iou = agreement(cam, occ)
        pear, iou = (None if v != v else v for v in (pear, iou))

        stage = None
        if "multiclass" in MODELS:
            m = MODELS["multiclass"]
            xs = to_tensor(enhance(resize_crop(img, m["cfg"]["size"]), m["cfg"]["size"], m["cfg"]["preprocess"]))[None].to(device)
            with torch.no_grad():
                probs = torch.softmax(m["model"](xs), 1)[0].cpu().numpy()
            stage = dict(label=STAGES[int(probs.argmax())], probs=[dict(label=s, p=float(p)) for s, p in zip(STAGES, probs)])

    return dict(
        dr_detected=p_dr >= b["thr"], probability=p_dr, threshold=b["thr"], stability=stab,
        # probabilité corrigée par la température (src.evaluate) ; None si le modèle n'a pas été calibré
        probability_calibrated=float(apply_temperature(p, b["temp"])[1]) if b["temp"] else None, stage=stage, quality=quality(img),
        agreement=dict(pearson=pear, iou_top20=iou),
        images=dict(original=b64(base), gradcam=b64(overlay(base, cam)), occlusion=b64(overlay(base, occ))),
    )


@app.get("/api/model-info")
def model_info():
    """Modèles servis et leurs résultats de test (lus dans metrics.json)."""
    out = {}
    for task, m in MODELS.items():
        mp = RUNS_DIR / m["name"] / "metrics.json"
        r = json.loads(mp.read_text()) if mp.exists() else {}
        out[task] = dict(name=m["name"], arch=m["cfg"]["arch"], threshold=m["thr"], metrics=r.get("summary"), ci95=r.get("ci95"),
                         # nombres d'images, pour les phrases simples montrées au médecin
                         counts={k: r["test_operating"][k] for k in ("tp", "fn", "tn", "fp")} if "test_operating" in r else None,
                         confusion=r.get("test", {}).get("confusion"), by_stage=r.get("sensitivity_by_stage"), calibration=r.get("calibration"),
                         without_duplicates=r.get("test_without_duplicates"))
    return out


@app.get("/api/threshold-info")
def threshold_info():
    """Sensibilité / spécificité mesurées sur le test pour le seuil de validation et pour le seuil standard 0,5."""
    import json
    from src.config import RUNS_DIR
    b = MODELS.get("binary")
    if b is None:
        return {}
    mp = RUNS_DIR / b["name"] / "metrics.json"
    m = json.loads(mp.read_text()) if mp.exists() else {}
    pick = lambda d: {k: d[k] for k in ("threshold", "sensitivity", "specificity")} if d else None
    return dict(validation=pick(m.get("test_operating")), standard=pick(m.get("test_thr_0.5")))


# Espace médecin (comptes, patients, examens, validation, commentaires, localisation)
app.include_router(clinic_router)


@app.exception_handler(Exception)
def technical_error(request: Request, exc: Exception):
    """Une erreur imprévue est signalée à l'administrateur (sans donnée médicale : seulement l'adresse et le type d'erreur)."""
    from api.clinic import db, log
    try:
        with db() as c:
            log(c, "Système", "Erreur technique", f"{type(exc).__name__} sur {request.method} {request.url.path}", alert=True)
    except Exception as e:
        print("[journal] écriture impossible :", e)
    return JSONResponse(dict(detail="Erreur technique : l'administrateur est prévenu."), status_code=500)
