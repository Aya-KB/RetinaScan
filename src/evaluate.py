"""R5, R6 : évaluation sur le jeu de test + analyse des erreurs.
Exemple : python -m src.evaluate --run binary_efficientnet_b0_weighted_ben"""
import argparse
import json

import matplotlib
import numpy as np
import pandas as pd
from sklearn.metrics import roc_curve
from torch.utils.data import DataLoader

matplotlib.use("Agg")
import matplotlib.pyplot as plt

from src.config import *
from src.dataset import RetinaDataset, find_image, get_splits, read_rgb, resize_crop
from src.metrics import (apply_temperature, binary_metrics, bootstrap_ci, fit_temperature, multiclass_metrics,
                         pick_threshold, reliability)
from src.quality import quality
from src.utils import get_device, load_run, predict


def plot_confusion(cm, labels, path, title):
    cm = np.array(cm)
    plt.figure(figsize=(5.5, 4.5))
    plt.imshow(cm, cmap="Blues")
    plt.xticks(range(len(labels)), labels, rotation=30, ha="right"); plt.yticks(range(len(labels)), labels)
    for i in range(cm.shape[0]):
        for j in range(cm.shape[1]):
            plt.text(j, i, cm[i, j], ha="center", va="center", color="white" if cm[i, j] > cm.max() / 2 else "black")
    plt.xlabel("Prédit"); plt.ylabel("Réel"); plt.title(title)
    plt.tight_layout(); plt.savefig(path, dpi=140); plt.close()


def plot_reliability(before, after, path):
    plt.figure(figsize=(4.8, 4.5))
    plt.plot([0, 1], [0, 1], "--", color="gray", label="calibration parfaite")
    for (pts, ece), name in ((before, "brut"), (after, "après température")):
        plt.plot([q["predicted"] for q in pts], [q["observed"] for q in pts], "o-", label=f"{name} (ECE {ece:.3f})")
    plt.xlabel("Probabilité annoncée"); plt.ylabel("Fréquence réelle de RD"); plt.title("Fiabilité des scores (test)")
    plt.legend(fontsize=8); plt.tight_layout(); plt.savefig(path, dpi=140); plt.close()


def comment_error(task, stage, pred, score, thr, q):
    """Commentaire FACTUEL d'une erreur (pistes mesurables). L'interprétation médicale reste à rédiger dans le rapport."""
    out = []
    if task == "binary":
        out.append("faux négatif : malade non détecté" if stage > 0 else "faux positif : sujet sain alerté")
        if stage == 1:
            out.append("stade léger : microanévrismes de quelques pixels, peu visibles après redimensionnement")
        if abs(score - thr) < 0.10:
            out.append("score proche du seuil : cas limite")
    else:
        d = pred - stage
        out.append(f"{'surestimation' if d > 0 else 'sous-estimation'} de {abs(d)} stade(s)" + (" (stades voisins)" if abs(d) == 1 else ""))
    out += [w.split(" :")[0].rstrip(".").lower() for w in q["warnings"]] or ["qualité d'image sans anomalie mesurée"]
    return " ; ".join(out)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--run", required=True)
    ap.add_argument("--workers", type=int, default=2)
    a = ap.parse_args()
    dev = get_device()
    run = RUNS_DIR / a.run
    model, cfg = load_run(run, dev)
    df = get_splits()

    def loader(split):
        ds = RetinaDataset(df[df.split == split], cfg["task"], False, cfg["size"], cfg["preprocess"])
        return DataLoader(ds, 32, num_workers=a.workers)

    pv, yv, _ = predict(model, loader("val"), dev)
    pt, yt, ids = predict(model, loader("test"), dev)
    stage = df.set_index(df.id_code.astype(str)).diagnosis.loc[[str(i) for i in ids]].values      # stade réel (0 à 4)
    # images de test dont un doublon se trouve en apprentissage ou en validation (src.check_splits)
    leak_file = OUT_DIR / "splits_check" / "test_leaks.csv"
    leaks = set(pd.read_csv(leak_file, dtype=str).id_code) if leak_file.exists() else None
    clean = np.array([str(i) not in (leaks or ()) for i in ids])
    res = {}

    if cfg["task"] == "binary":
        thr = pick_threshold(yv, pv[:, 1], 0.95)      # seuil choisi sur la validation, jamais sur le test
        res["threshold"] = thr
        res["test_thr_0.5"] = binary_metrics(yt, pt[:, 1], 0.5)
        res["test_operating"] = binary_metrics(yt, pt[:, 1], thr)
        s = res["test_operating"]
        keys = ("sensitivity", "specificity", "auc", "f1")
        measure = lambda y, p: {k: v for k, v in binary_metrics(y, p[:, 1], thr).items() if k in keys}
        res["summary"] = {k: s[k] for k in keys}
        pred = (pt[:, 1] >= thr).astype(int)
        # où le modèle se trompe : part des malades détectés selon le stade réel
        res["sensitivity_by_stage"] = {STAGES[k]: dict(n=int((stage == k).sum()), detected=float(pred[stage == k].mean()))
                                       for k in range(1, 5) if (stage == k).any()}
        # calibration : température ajustée sur la validation, mesurée sur le test
        T = fit_temperature(pv, yv)
        before, after = reliability(yt, pt[:, 1]), reliability(yt, apply_temperature(pt, T)[:, 1])
        res["calibration"] = dict(temperature=T, ece_before=before[1], ece_after=after[1], points_before=before[0], points_after=after[0])
        plot_reliability(before, after, run / "calibration.png")
        labels = ["Normal", "RD"]
        cm = [[s["tn"], s["fp"]], [s["fn"], s["tp"]]]
        fpr, tpr, _ = roc_curve(yt, pt[:, 1])
        plt.figure(figsize=(4.5, 4.5)); plt.plot(fpr, tpr); plt.plot([0, 1], [0, 1], "--", color="gray")
        plt.xlabel("1 - spécificité"); plt.ylabel("Sensibilité"); plt.title(f"ROC (AUC = {s['auc']:.3f})")
        plt.tight_layout(); plt.savefig(run / "roc.png", dpi=140); plt.close()
    else:
        m = multiclass_metrics(yt, pt)
        res["test"] = m
        keys = ("qwk", "macro_f1", "accuracy")
        measure = lambda y, p: {k: v for k, v in multiclass_metrics(y, p).items() if k in keys}
        res["summary"] = {k: m[k] for k in keys}
        pred = pt.argmax(1)
        labels, cm = STAGES, m["confusion"]
    res["ci95"] = bootstrap_ci(measure, yt, pt)
    if leaks is not None and clean.any() and len(np.unique(yt[clean])) > 1:
        res["test_without_duplicates"] = dict(excluded=int((~clean).sum()), **measure(yt[clean], pt[clean]))
    plot_confusion(cm, labels, run / "confusion_matrix.png", "Matrice de confusion (test)")

    conf = pt[np.arange(len(pt)), pred]
    pd.DataFrame(dict(id_code=ids, y_true=yt, y_pred=pred, confidence=conf, stage=stage,
                      **{f"p{k}": pt[:, k] for k in range(pt.shape[1])})).to_csv(run / "predictions.csv", index=False)

    # R6 : les 12 erreurs les plus "sûres d'elles" (les plus instructives)
    wrong = np.where(pred != yt)[0]
    wrong = wrong[np.argsort(-conf[wrong])][:12]
    fig, ax = plt.subplots(3, 4, figsize=(13, 10))
    for k, axis in enumerate(ax.ravel()):
        axis.axis("off")
        if k < len(wrong):
            i = wrong[k]
            axis.imshow(resize_crop(read_rgb(find_image(ids[i])), 256))
            axis.set_title(f"{ids[i]}\nréel : {labels[yt[i]]} | prédit : {labels[pred[i]]}\nconfiance {conf[i]:.2f}", fontsize=8)
    plt.tight_layout(); plt.savefig(run / "errors.png", dpi=110); plt.close()
    rows = []
    for i in wrong:
        q = quality(read_rgb(find_image(ids[i])))
        score = float(pt[i, 1]) if cfg["task"] == "binary" else float(conf[i])
        rows.append(dict(id_code=ids[i], stade_reel=STAGES[stage[i]], predit=labels[pred[i]], score=round(score, 3),
                         nettete=q["sharpness"], luminosite=q["brightness"],
                         commentaire=comment_error(cfg["task"], int(stage[i]), int(pred[i]), score, res.get("threshold", 0), q)))
    pd.DataFrame(rows).to_csv(run / "errors.csv", index=False, encoding="utf-8-sig")
    print(f"{len(np.where(pred != yt)[0])} erreurs sur {len(yt)} images de test")

    (run / "metrics.json").write_text(json.dumps(res, indent=2))
    for k, v in res["summary"].items():
        lo, hi = res["ci95"].get(k, (float("nan"),) * 2)
        print(f"{k:12s} {v:.3f}  [IC 95 % : {lo:.3f} à {hi:.3f}]")
    if leaks is None:
        print("Conseil : lancez d'abord python -m src.check_splits pour écarter les doublons entre apprentissage et test.")


if __name__ == "__main__":
    main()
