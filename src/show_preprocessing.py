"""R3 : images AVANT / APRÈS prétraitement et exemples d'augmentation -> outputs/preprocessing/
Exemple : python -m src.show_preprocessing"""
import matplotlib
import numpy as np

matplotlib.use("Agg")
import matplotlib.pyplot as plt

from src.config import *
from src.dataset import augment, enhance, find_image, get_splits, read_rgb, resize_crop

SIZE = 256


def grid(rows, titles, path):
    fig, ax = plt.subplots(len(rows), len(titles), figsize=(2.5 * len(titles), 2.7 * len(rows)), squeeze=False)
    for i, (name, imgs) in enumerate(rows):
        for j, img in enumerate(imgs):
            ax[i, j].imshow(img); ax[i, j].set_xticks([]); ax[i, j].set_yticks([])
            if i == 0:
                ax[i, j].set_title(titles[j], fontsize=9)
        ax[i, 0].set_ylabel(name, fontsize=9)
    plt.tight_layout(); plt.savefig(path, dpi=130); plt.close()


def main():
    out = OUT_DIR / "preprocessing"
    out.mkdir(parents=True, exist_ok=True)
    df = get_splits().query("split == 'train'")
    rng, before_after, augmented = np.random.default_rng(SEED), [], []
    for k, name in enumerate(STAGES):                      # un exemple par stade, pris dans l'apprentissage seulement
        sub = df[df.diagnosis == k]
        if sub.empty:
            continue
        raw = read_rgb(find_image(sub.sample(1, random_state=SEED).id_code.iloc[0]))
        base = resize_crop(raw, SIZE)
        before_after.append((name, [raw, base, enhance(base, SIZE, "ben"), enhance(base, SIZE, "clahe")]))
        augmented.append((name, [base] + [enhance(augment(base, rng), SIZE, "ben") for _ in range(4)]))
    grid(before_after, ["Originale", "Recadrée, redimensionnée", "Ben Graham", "CLAHE"], out / "before_after.png")
    grid(augmented, ["Avant"] + [f"Augmentée {i + 1} (Ben Graham)" for i in range(4)], out / "augmentation.png")
    print(f"Images enregistrées dans {out}")


if __name__ == "__main__":
    main()
