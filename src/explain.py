"""R7, R11 : explicabilité avec DEUX méthodes comparées.
 - Grad-CAM  : basée sur les gradients de la dernière couche convolutive (rapide, basse résolution)
 - Occlusion : on masque des zones et on mesure la baisse de probabilité (modèle-agnostique, plus fidèle mais lente)
Exemple : python -m src.explain --run binary_efficientnet_b0_weighted_ben --n 4"""
import argparse

import cv2
import matplotlib
import numpy as np
import pandas as pd
import torch
import torch.nn.functional as F

matplotlib.use("Agg")
import matplotlib.pyplot as plt

from src.config import *
from src.dataset import enhance, find_image, read_rgb, resize_crop, to_tensor
from src.model import target_layer
from src.utils import get_device, load_run


def _norm(a):
    a = a - a.min()
    return a / (a.max() + 1e-8)


class GradCAM:
    def __init__(self, model, layer):
        self.model, self.a, self.g = model, None, None
        self.handle = layer.register_forward_hook(self._fwd)

    def _fwd(self, module, inp, out):
        out = out.clone()                     # évite les conflits avec les ReLU "inplace"
        self.a = out.detach()
        out.register_hook(lambda g: setattr(self, "g", g.detach()))
        return out

    def __call__(self, x, cls):
        self.model.zero_grad()
        self.model(x)[0, cls].backward()
        w = self.g.mean((2, 3), keepdim=True)
        cam = F.relu((w * self.a).sum(1, keepdim=True))
        cam = F.interpolate(cam, size=x.shape[-2:], mode="bilinear", align_corners=False)[0, 0]
        return _norm(cam.cpu().numpy())

    def remove(self):
        self.handle.remove()


@torch.no_grad()
def occlusion_map(model, x, cls, patch=64, stride=32, bs=32):
    """Carte = baisse moyenne de la probabilité de la classe quand une zone est masquée."""
    H, W = x.shape[-2:]
    base = model(x)[0, cls].item()
    boxes = [(y, xx) for y in range(0, H - patch + 1, stride) for xx in range(0, W - patch + 1, stride)]
    heat, cnt = np.zeros((H, W)), np.zeros((H, W))
    for i in range(0, len(boxes), bs):
        chunk = boxes[i:i + bs]
        batch = x.repeat(len(chunk), 1, 1, 1)
        for k, (y, xx) in enumerate(chunk):
            batch[k, :, y:y + patch, xx:xx + patch] = 0
        probs = model(batch)[:, cls].cpu().numpy()
        for (y, xx), pk in zip(chunk, probs):
            heat[y:y + patch, xx:xx + patch] += base - pk
            cnt[y:y + patch, xx:xx + patch] += 1
    return _norm(np.clip(heat / np.maximum(cnt, 1), 0, None))


def overlay(img, heat, alpha=0.45):
    color = cv2.cvtColor(cv2.applyColorMap((heat * 255).astype(np.uint8), cv2.COLORMAP_JET), cv2.COLOR_BGR2RGB)
    return cv2.addWeighted(img, 1 - alpha, color, alpha, 0)


def agreement(a, b):
    """Accord entre deux cartes : corrélation de Pearson et recouvrement (IoU) des 20 % de pixels les plus chauds."""
    if a.std() == 0 or b.std() == 0:
        return float("nan"), float("nan")
    pear = float(np.corrcoef(a.ravel(), b.ravel())[0, 1])
    ta, tb = (a >= np.quantile(a, 0.8)) & (a > 0), (b >= np.quantile(b, 0.8)) & (b > 0)
    if not ta.any() or not tb.any():
        return float("nan"), float("nan")
    return pear, float((ta & tb).sum() / max((ta | tb).sum(), 1))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--run", required=True)
    ap.add_argument("--n", type=int, default=4, help="nombre d'exemples bien classés ET mal classés")
    a = ap.parse_args()
    dev = get_device()
    run = RUNS_DIR / a.run
    model, cfg = load_run(run, dev)
    labels = ["Normal", "RD"] if cfg["task"] == "binary" else STAGES
    pr = pd.read_csv(run / "predictions.csv")      # produit par src.evaluate (jeu de test)
    ok = pr[(pr.y_true == pr.y_pred) & (pr.y_true > 0)].nlargest(a.n, "confidence")
    ko = pr[pr.y_true != pr.y_pred].nlargest(a.n, "confidence")
    sel = [("bien classé", r) for _, r in ok.iterrows()] + [("mal classé", r) for _, r in ko.iterrows()]

    fig, ax = plt.subplots(len(sel), 3, figsize=(10, 3.4 * len(sel)))
    ax = np.atleast_2d(ax)
    rows = []
    for k, (group, r) in enumerate(sel):
        base = resize_crop(read_rgb(find_image(r.id_code)), cfg["size"])
        x = to_tensor(enhance(base, cfg["size"], cfg["preprocess"]))[None].to(dev)
        cls = 1 if cfg["task"] == "binary" else int(r.y_pred)
        gc = GradCAM(model, target_layer(model, cfg["arch"]))
        try:
            cam = gc(x, cls)
        finally:
            gc.remove()
        occ = occlusion_map(model, x, cls)
        pear, iou = agreement(cam, occ)
        rows.append(dict(id_code=r.id_code, group=group, true=labels[int(r.y_true)], pred=labels[int(r.y_pred)],
                         pearson=pear, iou_top20=iou))
        for j, (img, t) in enumerate([(base, f"{r.id_code} ({group})\nréel {labels[int(r.y_true)]} / prédit {labels[int(r.y_pred)]}"),
                                      (overlay(base, cam), "Grad-CAM"),
                                      (overlay(base, occ), f"Occlusion (r={pear:.2f}, IoU20={iou:.2f})")]):
            ax[k, j].imshow(img); ax[k, j].set_title(t, fontsize=8); ax[k, j].axis("off")
    plt.tight_layout(); plt.savefig(run / "explanations.png", dpi=110); plt.close()
    pd.DataFrame(rows).to_csv(run / "explanations.csv", index=False)
    print(pd.DataFrame(rows).round(3).to_string(index=False))


if __name__ == "__main__":
    main()
