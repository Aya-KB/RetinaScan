"""R2 : vérifie le découpage (Task 2 : classes cohérentes, aucune image dans deux ensembles).
 1) aucun identifiant n'apparaît dans deux ensembles ;  2) proportions des stades par ensemble ;
 3) doublons d'IMAGES sous des noms différents : exacts (MD5) et quasi-doublons (empreinte visuelle dHash).
Un doublon entre apprentissage et test gonfle artificiellement les résultats : src.evaluate donne alors aussi les
métriques sans ces images (test_without_duplicates).
Exemples : python -m src.check_splits
           python -m src.check_splits --regroup     # nouveau découpage gardant les doublons ensemble (AVANT d'entraîner)"""
import argparse
import hashlib
import sys

import cv2
import matplotlib
import numpy as np
import pandas as pd
from sklearn.model_selection import train_test_split

matplotlib.use("Agg")
import matplotlib.pyplot as plt

from src.config import *
from src.dataset import find_image, get_splits, read_rgb, resize_crop

BITS = np.array([bin(i).count("1") for i in range(256)], dtype=np.uint16)


def dhash(rgb, n=16):
    """Empreinte de n*n bits : signe du gradient horizontal d'une miniature (insensible à la taille et à la compression)."""
    g = cv2.GaussianBlur(cv2.cvtColor(resize_crop(rgb, 256), cv2.COLOR_RGB2GRAY), (0, 0), 3)
    g = cv2.resize(g, (n + 1, n), interpolation=cv2.INTER_AREA).astype(int)
    return np.packbits(g[:, 1:] > g[:, :-1])


def find_pairs(md5, hashes, max_dist):
    """Paires (i, j, distance, exact) d'images identiques ou presque."""
    H, md5, pairs = np.stack(hashes), np.array(md5), []
    for i in range(len(H) - 1):
        d, same = BITS[H[i + 1:] ^ H[i]].sum(1), md5[i + 1:] == md5[i]
        pairs += [(i, int(i + 1 + j), int(d[j]), bool(same[j])) for j in np.where(same | (d <= max_dist))[0]]
    return pairs


def groups_of(n, pairs):
    """Numéro de groupe de chaque image (union-find) : les doublons partagent le même groupe."""
    parent = list(range(n))

    def root(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i
    for i, j, *_ in pairs:
        parent[root(j)] = root(i)
    return np.array([root(i) for i in range(n)])


def regroup(df, groups):
    """70 / 15 / 15 stratifié où chaque groupe de doublons reste dans un seul ensemble."""
    g = pd.DataFrame(dict(group=groups, y=df.diagnosis.values)).groupby("group").y.max().reset_index()
    tr, tmp = train_test_split(g, test_size=0.30, stratify=g.y, random_state=SEED)
    va, te = train_test_split(tmp, test_size=0.50, stratify=tmp.y, random_state=SEED)
    where = {k: s for part, s in ((tr, "train"), (va, "val"), (te, "test")) for k in part.group}
    return df.assign(split=[where[k] for k in groups])


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--max_dist", type=int, default=8, help="bits différents tolérés sur 256 pour un quasi-doublon")
    ap.add_argument("--regroup", action="store_true", help="refait outputs/splits.csv en gardant les doublons ensemble")
    a = ap.parse_args()
    if a.regroup and any(RUNS_DIR.glob("*/best.pt")):
        sys.exit("Refusé : des modèles sont déjà entraînés avec le découpage actuel. Le changer mettrait des images d'apprentissage\n"
                 "dans le test. Déplacez d'abord outputs/runs ailleurs, puis réentraînez tous les modèles.")
    out = OUT_DIR / "splits_check"
    out.mkdir(parents=True, exist_ok=True)
    df = get_splits().reset_index(drop=True)

    dup_ids = df.id_code[df.id_code.duplicated()].tolist()
    print(f"1) Identifiants présents plusieurs fois : {len(dup_ids)}" + (f" -> {dup_ids[:5]}" if dup_ids else " (correct)"))

    md5, hashes = [], []
    for i in df.id_code:
        p = find_image(i)
        md5.append(hashlib.md5(p.read_bytes()).hexdigest())
        hashes.append(dhash(read_rgb(p)))
    pairs = find_pairs(md5, hashes, a.max_dist)
    if a.regroup:
        df = regroup(df, groups_of(len(df), pairs))
        df.to_csv(OUT_DIR / "splits.csv", index=False)
        print("Nouveau découpage enregistré : outputs/splits.csv (relancez src.prepare si vous l'aviez déjà utilisé)")

    prop = (pd.crosstab(df.split, df.diagnosis, normalize="index") * 100).round(1).reindex(["train", "val", "test"])
    prop.insert(0, "n", df.split.value_counts())
    prop.to_csv(out / "proportions.csv")
    print("\n2) Proportion de chaque stade par ensemble (%) :\n", prop)

    col = lambda name, k: [df[name].iloc[p[k]] for p in pairs]
    d = pd.DataFrame(dict(id_a=col("id_code", 0), split_a=col("split", 0), stage_a=col("diagnosis", 0),
                          id_b=col("id_code", 1), split_b=col("split", 1), stage_b=col("diagnosis", 1),
                          distance=[p[2] for p in pairs], exact=[p[3] for p in pairs]))
    d.sort_values(["exact", "distance"], ascending=[False, True]).to_csv(out / "duplicates.csv", index=False)
    cross = d[d.split_a != d.split_b]
    leaks = sorted({str(i) for r in cross.itertuples() for i, s in ((r.id_a, r.split_a), (r.id_b, r.split_b)) if s == "test"})
    pd.DataFrame(dict(id_code=leaks)).to_csv(out / "test_leaks.csv", index=False)
    print(f"\n3) Paires de doublons : {int(d.exact.sum())} exactes, {int((~d.exact.astype(bool)).sum())} probables (à vérifier dans pairs.png)")
    print(f"   dont {len(cross)} entre deux ensembles ; images de test concernées : {len(leaks)}")
    print(f"   paires avec deux diagnostics DIFFÉRENTS (étiquettes contradictoires) : {int((d.stage_a != d.stage_b).sum())}")

    show = d[~d.exact.astype(bool)].sort_values("distance", ascending=False).head(6)      # les plus douteuses d'abord
    if len(show):
        fig, ax = plt.subplots(len(show), 2, figsize=(5, 2.6 * len(show)), squeeze=False)
        for k, r in enumerate(show.itertuples()):
            for j, (i, s, y) in enumerate(((r.id_a, r.split_a, r.stage_a), (r.id_b, r.split_b, r.stage_b))):
                ax[k, j].imshow(resize_crop(read_rgb(find_image(i)), 256)); ax[k, j].axis("off")
                ax[k, j].set_title(f"{i} ({s}, stade {y}) d={r.distance}", fontsize=7)
        plt.tight_layout(); plt.savefig(out / "pairs.png", dpi=120); plt.close()
    print(f"\nRésultats dans {out}")


if __name__ == "__main__":
    main()
