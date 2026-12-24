"""Données : découpage train/val/test, prétraitement, augmentation, Dataset PyTorch."""
import cv2
import numpy as np
import pandas as pd
import torch
from sklearn.model_selection import train_test_split
from torch.utils.data import Dataset

from src.config import *

MEAN = np.array(IMAGENET_MEAN, dtype=np.float32)
STD = np.array(IMAGENET_STD, dtype=np.float32)


def find_image(id_code):
    for ext in (".png", ".jpg", ".jpeg"):
        p = IMG_DIR / f"{id_code}{ext}"
        if p.exists():
            return p
    raise FileNotFoundError(f"Image introuvable pour {id_code} dans {IMG_DIR}")


def read_rgb(path):
    img = cv2.imread(str(path))
    if img is None:
        raise ValueError(f"Lecture impossible : {path}")
    return cv2.cvtColor(img, cv2.COLOR_BGR2RGB)


# ---------- Prétraitement (chaque étape est justifiée dans le README) ----------
def crop_retina(img, tol=7):
    """Supprime les bandes noires autour du disque rétinien (images de tailles/caméras différentes)."""
    mask = cv2.cvtColor(img, cv2.COLOR_RGB2GRAY) > tol
    if not mask.any():
        return img
    ys, xs = np.where(mask)
    return img[ys.min():ys.max() + 1, xs.min():xs.max() + 1]


def resize_crop(img, size):
    return cv2.resize(crop_retina(img), (size, size), interpolation=cv2.INTER_AREA)


def enhance(img, size, mode="ben"):
    """'ben' = méthode de Ben Graham (soustraction du fond flou, fait ressortir hémorragies/exsudats),
    'clahe' = égalisation locale du contraste, 'none' = aucune amélioration."""
    if mode == "ben":
        return cv2.addWeighted(img, 4, cv2.GaussianBlur(img, (0, 0), size / 30), -4, 128)
    if mode == "clahe":
        lab = cv2.cvtColor(img, cv2.COLOR_RGB2LAB)
        lab[..., 0] = cv2.createCLAHE(2.0, (8, 8)).apply(lab[..., 0])
        return cv2.cvtColor(lab, cv2.COLOR_LAB2RGB)
    return img


def preprocess_eval(img, size, mode="ben"):
    return enhance(resize_crop(img, size), size, mode)


def augment(img, rng):
    """Augmentation : flips, rotation libre (le fond d'oeil n'a pas d'orientation), zoom, luminosité."""
    if rng.random() < 0.5:
        img = img[:, ::-1]
    if rng.random() < 0.5:
        img = img[::-1]
    h, w = img.shape[:2]
    M = cv2.getRotationMatrix2D((w / 2, h / 2), rng.uniform(-180, 180), rng.uniform(0.9, 1.1))
    img = cv2.warpAffine(np.ascontiguousarray(img), M, (w, h))
    img = img.astype(np.float32) * rng.uniform(0.85, 1.15) + rng.uniform(-15, 15)
    return np.clip(img, 0, 255).astype(np.uint8)


def to_tensor(img):
    x = (img.astype(np.float32) / 255.0 - MEAN) / STD
    return torch.from_numpy(x.transpose(2, 0, 1)).float()


# ---------- Découpage rigoureux (R2) ----------
def get_splits(seed=SEED):
    """70 % train / 15 % val / 15 % test, stratifié, sauvegardé dans outputs/splits.csv
    pour que tous les modèles utilisent exactement le même test (jamais touché pendant l'entraînement)."""
    path = OUT_DIR / "splits.csv"
    if path.exists():
        return pd.read_csv(path)
    df = pd.read_csv(CSV_PATH)
    tr, tmp = train_test_split(df, test_size=0.30, stratify=df.diagnosis, random_state=seed)
    va, te = train_test_split(tmp, test_size=0.50, stratify=tmp.diagnosis, random_state=seed)
    df = pd.concat([tr.assign(split="train"), va.assign(split="val"), te.assign(split="test")])
    path.parent.mkdir(parents=True, exist_ok=True)
    df.to_csv(path, index=False)
    return df


def cache_path(id_code, split, stage, size):
    """Emplacement d'une image prétraitée : data/processed/<taille>/<split>/<stade>/<id>.png (voir src.prepare)."""
    return CACHE_DIR / str(size) / str(split) / str(stage) / f"{id_code}.png"


class RetinaDataset(Dataset):
    """Charge les images UNE PAR UNE, à la demande : le DataLoader ne garde en RAM que les lots en cours."""
    def __init__(self, df, task="binary", train=False, size=256, mode="ben", degrade=None):
        self.ids = df.id_code.tolist()
        d = df.diagnosis.values
        self.y = (d > 0).astype(int) if task == "binary" else d.astype(int)
        self.train, self.size, self.mode, self.degrade = train, size, mode, degrade
        splits = df.split.tolist() if "split" in df else [None] * len(df)
        self.cache = [cache_path(i, s, k, size) for i, s, k in zip(self.ids, splits, d)]

    def __len__(self):
        return len(self.ids)

    def __getitem__(self, i):
        if self.degrade is None and self.cache[i].exists():      # image déjà recadrée et redimensionnée (PNG sans perte)
            img = read_rgb(self.cache[i])
        else:
            img = read_rgb(find_image(self.ids[i]))
            if self.degrade is not None:      # test de robustesse (R13) : dégradation de l'image d'origine
                img = self.degrade(img)
            img = resize_crop(img, self.size)
        if self.train:                        # graine tirée du générateur PyTorch : augmentation variée mais reproductible
            img = augment(img, np.random.default_rng(int(torch.randint(0, 2 ** 31 - 1, (1,)))))
        return to_tensor(enhance(img, self.size, self.mode)), int(self.y[i]), self.ids[i]
