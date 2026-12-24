"""R13 : test de robustesse (images floues, sombres, bruitées, compressées, peu contrastées).
Exemple : python -m src.robustness --run binary_efficientnet_b0_weighted_ben"""
import argparse
import json
from functools import partial

import cv2
import matplotlib
import numpy as np
import pandas as pd
from torch.utils.data import DataLoader

matplotlib.use("Agg")
import matplotlib.pyplot as plt

from src.config import *
from src.dataset import RetinaDataset, get_splits
from src.metrics import binary_metrics
from src.utils import get_device, load_run, predict


def blur(im, s):
    return cv2.GaussianBlur(im, (0, 0), s)


def darken(im, f):
    return (im.astype(np.float32) * f).astype(np.uint8)


def noise(im, s):
    return np.clip(im + np.random.default_rng(0).normal(0, s, im.shape), 0, 255).astype(np.uint8)


def jpeg(im, q):
    _, buf = cv2.imencode(".jpg", cv2.cvtColor(im, cv2.COLOR_RGB2BGR), [cv2.IMWRITE_JPEG_QUALITY, q])
    return cv2.cvtColor(cv2.imdecode(buf, 1), cv2.COLOR_BGR2RGB)


def low_contrast(im, f):
    return np.clip((im.astype(np.float32) - 128) * f + 128, 0, 255).astype(np.uint8)


DEGRADATIONS = {
    "original": None,
    "flou leger": partial(blur, s=5), "flou fort": partial(blur, s=15),
    "sombre": partial(darken, f=0.4), "tres sombre": partial(darken, f=0.2),
    "bruit": partial(noise, s=30), "jpeg q10": partial(jpeg, q=10),
    "faible contraste": partial(low_contrast, f=0.4),
}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--run", required=True)
    a = ap.parse_args()
    dev = get_device()
    run = RUNS_DIR / a.run
    model, cfg = load_run(run, dev)
    assert cfg["task"] == "binary", "Le test de robustesse s'applique au modèle binaire."
    thr = json.loads((run / "metrics.json").read_text())["threshold"]   # seuil figé (choisi sur la validation)
    test = get_splits().query("split == 'test'")

    rows = []
    for name, fn in DEGRADATIONS.items():
        ds = RetinaDataset(test, "binary", False, cfg["size"], cfg["preprocess"], degrade=fn)
        p, y, _ = predict(model, DataLoader(ds, 32, num_workers=0), dev)
        m = binary_metrics(y, p[:, 1], thr)
        rows.append(dict(degradation=name, sensitivity=m["sensitivity"], specificity=m["specificity"], auc=m["auc"]))
        print(rows[-1])
    df = pd.DataFrame(rows)
    df.round(4).to_csv(run / "robustness.csv", index=False)
    df.set_index("degradation").plot.bar(figsize=(10, 4.5), rot=25, ylim=(0, 1.02))
    plt.title("Robustesse aux dégradations d'image (test)"); plt.tight_layout()
    plt.savefig(run / "robustness.png", dpi=140)


if __name__ == "__main__":
    main()
