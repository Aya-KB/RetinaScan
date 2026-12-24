"""R7, R11 : les explications sont-elles FIABLES ? Mesures quantitatives sur le jeu de test.
 - Suppression : on floute d'abord les pixels jugés importants. Bonne carte -> le score chute vite (aire FAIBLE).
 - Insertion   : on part d'une image floue et on révèle ces pixels.   Bonne carte -> le score monte vite (aire ÉLEVÉE).
 - Hasard      : une carte aléatoire lissée sert de référence ; une méthode qui ne fait pas mieux n'explique rien.
 - Contrôle d'Adebayo : corrélation entre Grad-CAM du modèle entraîné et d'un modèle aux poids aléatoires. Si elle est
   proche de 1, la carte dépend de l'image et non de ce que le modèle a appris.
Sources : Petsiuk et al. 2018 (RISE) ; Adebayo et al. 2018 (Sanity Checks for Saliency Maps).
Exemple : python -m src.faithfulness --run binary_densenet121_weighted_ben --n 50"""
import argparse

import cv2
import matplotlib
import numpy as np
import pandas as pd
import torch

matplotlib.use("Agg")
import matplotlib.pyplot as plt

from src.config import *
from src.dataset import enhance, find_image, read_rgb, resize_crop, to_tensor
from src.explain import GradCAM, occlusion_map
from src.model import build_model, target_layer
from src.utils import get_device, load_run, seed_everything


@torch.no_grad()
def curve(model, x, heat, cls, insertion, steps=10):
    """Score de la classe quand 0, 10, ..., 100 % des pixels (les plus importants d'abord) sont floutés ou révélés."""
    H, W = x.shape[-2:]
    img = x[0].cpu().numpy()
    blurred = np.stack([cv2.GaussianBlur(c, (0, 0), W / 12) for c in img])
    order = np.argsort(-heat.ravel(), kind="stable")
    batch = []
    for k in range(steps + 1):
        mask = np.zeros(H * W, bool)
        mask[order[:round(H * W * k / steps)]] = True
        mask = mask.reshape(H, W)
        batch.append(np.where(mask, img, blurred) if insertion else np.where(mask, blurred, img))
    t = torch.from_numpy(np.stack(batch)).float().to(x.device)
    return torch.softmax(model(t), 1)[:, cls].cpu().numpy()


def area(c):
    return float((c[:-1] + c[1:]).mean() / 2)


def cam_of(model, arch, x, cls):
    gc = GradCAM(model, target_layer(model, arch))
    try:
        return gc(x, cls)
    finally:
        gc.remove()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--run", required=True)
    ap.add_argument("--n", type=int, default=50, help="nombre d'images malades du test")
    a = ap.parse_args()
    seed_everything(SEED)
    dev, run = get_device(), RUNS_DIR / a.run
    model, cfg = load_run(run, dev)
    untrained = build_model(cfg["arch"], cfg["num_classes"], pretrained=False).to(dev).eval()
    pr = pd.read_csv(run / "predictions.csv")
    sel = pr[(pr.y_true > 0) & (pr.y_pred > 0)]            # malades détectés : il y a une décision à expliquer
    sel = sel.sample(min(a.n, len(sel)), random_state=SEED)
    if sel.empty:
        raise SystemExit("Aucun malade détecté dans predictions.csv : rien à expliquer.")

    rng, rows, curves = np.random.default_rng(SEED), [], {}
    for r in sel.itertuples():
        base = resize_crop(read_rgb(find_image(r.id_code)), cfg["size"])
        x = to_tensor(enhance(base, cfg["size"], cfg["preprocess"]))[None].to(dev)
        cls = int(r.y_pred)
        cam = cam_of(model, cfg["arch"], x, cls)
        ref = cam_of(untrained, cfg["arch"], x, cls)
        sanity = float(np.corrcoef(cam.ravel(), ref.ravel())[0, 1]) if cam.std() > 0 and ref.std() > 0 else np.nan
        maps = {"Grad-CAM": cam, "Occlusion": occlusion_map(model, x, cls),
                "Hasard": cv2.resize(rng.random((8, 8)), x.shape[-2:][::-1], interpolation=cv2.INTER_CUBIC)}
        for name, heat in maps.items():
            cd, ci = curve(model, x, heat, cls, False), curve(model, x, heat, cls, True)
            curves.setdefault((name, "Suppression"), []).append(cd)
            curves.setdefault((name, "Insertion"), []).append(ci)
            rows.append(dict(id_code=r.id_code, method=name, deletion=area(cd), insertion=area(ci),
                             corr_untrained=sanity if name == "Grad-CAM" else np.nan))
    df = pd.DataFrame(rows)
    df.to_csv(run / "faithfulness_details.csv", index=False)
    summary = df.groupby("method")[["deletion", "insertion", "corr_untrained"]].mean().round(4)
    wide = df.pivot(index="id_code", columns="method", values=["deletion", "insertion"])
    for m in ("Grad-CAM", "Occlusion"):                    # part des images où la méthode bat le hasard
        summary.loc[m, "deletion_mieux_que_hasard"] = round((wide["deletion"][m] < wide["deletion"]["Hasard"]).mean(), 3)
        summary.loc[m, "insertion_mieux_que_hasard"] = round((wide["insertion"][m] > wide["insertion"]["Hasard"]).mean(), 3)
    summary.to_csv(run / "faithfulness.csv")

    fig, ax = plt.subplots(1, 2, figsize=(10, 4), sharey=True)
    for (name, kind), c in curves.items():
        ax[int(kind == "Insertion")].plot(np.linspace(0, 100, len(c[0])), np.mean(c, 0), "o-", ms=3, label=name)
    for axis, t in zip(ax, ("Suppression (plus bas = mieux)", "Insertion (plus haut = mieux)")):
        axis.set_title(t); axis.set_xlabel("% de pixels, du plus au moins important"); axis.set_ylim(0, 1); axis.legend()
    ax[0].set_ylabel("Score moyen de la classe")
    plt.tight_layout(); plt.savefig(run / "faithfulness.png", dpi=130); plt.close()
    print(f"{len(sel)} images\n{summary.to_string()}")


if __name__ == "__main__":
    main()
