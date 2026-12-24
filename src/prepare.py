"""Prétraitement préalable : recadre et redimensionne toutes les images UNE SEULE FOIS, puis les range par ensemble et par stade.
    data/processed/<taille>/<train|val|test>/<0 à 4>/<id>.png
L'entraînement les utilise automatiquement si elles existent (résultat identique : PNG sans perte), avec beaucoup moins de
RAM et de calcul. L'amélioration (Ben Graham / CLAHE) et l'augmentation restent faites à la volée, pour pouvoir les comparer.
Exemple : python -m src.prepare --size 256"""
import argparse

import cv2

from src.config import *
from src.dataset import cache_path, find_image, get_splits, read_rgb, resize_crop


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--size", type=int, default=256, help="même valeur que --size de src.train")
    a = ap.parse_args()
    df, made = get_splits(), 0
    for k, r in enumerate(df.itertuples(), 1):
        out = cache_path(r.id_code, r.split, r.diagnosis, a.size)
        if not out.exists():                              # reprise possible après une interruption
            out.parent.mkdir(parents=True, exist_ok=True)
            tmp = out.with_suffix(".tmp.png")             # écriture puis renommage : jamais de fichier à moitié écrit
            img = resize_crop(read_rgb(find_image(r.id_code)), a.size)
            if not cv2.imwrite(str(tmp), cv2.cvtColor(img, cv2.COLOR_RGB2BGR)):
                raise OSError(f"Écriture impossible : {tmp}")
            tmp.replace(out)
            made += 1
        if k % 250 == 0:
            print(f"{k} / {len(df)}")
    print(f"{made} image(s) créée(s), {len(df) - made} déjà présente(s) -> {CACHE_DIR / str(a.size)}")


if __name__ == "__main__":
    main()
