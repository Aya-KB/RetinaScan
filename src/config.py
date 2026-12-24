"""Configuration globale : chemins, graine aléatoire, noms des stades.
Les chemins peuvent être changés par variables d'environnement (utile sur Kaggle / Colab, où les données sont ailleurs)."""
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA_DIR = Path(os.getenv("PFA_DATA_DIR", ROOT / "data" / "aptos"))      # dataset APTOS 2019 (Kaggle)
CSV_PATH = DATA_DIR / "train.csv"           # colonnes : id_code, diagnosis (0 à 4)
IMG_DIR = DATA_DIR / "train_images"
OUT_DIR = Path(os.getenv("PFA_OUT_DIR", ROOT / "outputs"))
CACHE_DIR = Path(os.getenv("PFA_CACHE_DIR", ROOT / "data" / "processed"))   # images prétraitées (src.prepare)
RUNS_DIR = OUT_DIR / "runs"                 # un sous-dossier par expérience

SEED = 42                                   # graine unique -> découpage et init reproductibles
STAGES = ["0 - Normal", "1 - Légère", "2 - Modérée", "3 - Sévère", "4 - Proliférante"]
IMAGENET_MEAN = (0.485, 0.456, 0.406)
IMAGENET_STD = (0.229, 0.224, 0.225)
