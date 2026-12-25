"""Biais d'acquisition : la TAILLE du fichier (donc l'appareil photo) suffit-elle à deviner la maladie ?
Dans APTOS, certains appareils ont surtout photographié des malades et d'autres des sujets sains. Un modèle peut alors
reconnaître l'appareil au lieu des lésions. On mesure :
 1) l'AUC d'un classifieur qui ne voit QUE la largeur et la hauteur (0,5 = aucun biais) ;
 2) les performances du modèle à taille d'image ÉGALE, où ce raccourci n'aide plus.
Nécessite train.csv, src.explore et src.evaluate (pas les images). Exemple : python -m src.check_bias --run binary_resnet50_weighted_ben"""
import argparse
import json

import pandas as pd
from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import roc_auc_score

from src.config import *


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--run", required=True)
    a = ap.parse_args()
    labels, sizes = pd.read_csv(CSV_PATH), pd.read_csv(OUT_DIR / "exploration" / "image_sizes.csv")
    if len(labels) != len(sizes):
        raise SystemExit("image_sizes.csv ne correspond pas à train.csv : relancez src.explore.")
    df = pd.concat([labels, sizes[["width", "height"]]], axis=1)          # src.explore garde l'ordre de train.csv
    df = df.merge(pd.read_csv(OUT_DIR / "splits.csv")[["id_code", "split"]], on="id_code")
    df["rd"], df["ratio"] = (df.diagnosis > 0).astype(int), df.width / df.height
    df["taille"] = df.width.astype(str) + "x" + df.height.astype(str)
    by_size = df.groupby("taille").rd.agg(images="size", part_malades="mean").sort_values("images", ascending=False)
    by_size.round(3).to_csv(OUT_DIR / "exploration" / "size_bias.csv")
    print("Part de malades selon la taille d'image :\n", by_size.head(10).round(3))

    cols, tr, te = ["width", "height", "ratio"], df[df.split == "train"], df[df.split == "test"]
    rf = RandomForestClassifier(300, min_samples_leaf=5, random_state=SEED).fit(tr[cols], tr.rd)
    auc_size = roc_auc_score(te.rd, rf.predict_proba(te[cols])[:, 1])
    print(f"\nAUC obtenue avec la taille seule, sans regarder l'image : {auc_size:.3f}")

    run = RUNS_DIR / a.run
    thr = json.loads((run / "metrics.json").read_text())["threshold"]
    p = pd.read_csv(run / "predictions.csv").merge(df[["id_code", "taille", "rd"]], on="id_code")
    rows, num, den = [], 0, 0
    for size, g in p.groupby("taille"):
        if g.rd.nunique() < 2:
            continue
        sick, ok = g.p1[g.rd == 1], g.p1[g.rd == 0]
        auc = roc_auc_score(g.rd, g.p1)
        num, den = num + auc * len(sick) * len(ok), den + len(sick) * len(ok)
        rows.append(dict(taille=size, malades=len(sick), sains=len(ok), auc=auc,
                         sensibilite=(sick >= thr).mean(), specificite=(ok < thr).mean()))
    out = pd.DataFrame(rows).sort_values("malades", ascending=False).round(3)
    out.to_csv(run / "bias_by_size.csv", index=False)
    (run / "bias.json").write_text(json.dumps(dict(auc_size_only=auc_size, auc_same_size=num / den), indent=2))
    print(f"AUC du modèle à taille égale (moyenne pondérée par le nombre de paires malade / sain) : {num / den:.3f}\n{out.to_string(index=False)}")


if __name__ == "__main__":
    main()
