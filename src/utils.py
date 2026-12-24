"""Fonctions utilitaires partagées."""
import json
import random
from pathlib import Path

import numpy as np
import torch

from src.model import build_model


def seed_everything(seed):
    random.seed(seed)
    np.random.seed(seed)
    torch.manual_seed(seed)
    torch.cuda.manual_seed_all(seed)


def get_device():
    return torch.device("cuda" if torch.cuda.is_available() else "cpu")


@torch.no_grad()
def predict(model, loader, device):
    """Retourne (probabilités [N,C], étiquettes [N], identifiants)."""
    model.eval()
    probs, labels, ids = [], [], []
    for x, y, i in loader:
        probs.append(torch.softmax(model(x.to(device)), 1).cpu().numpy())
        labels.append(y.numpy())
        ids += list(i)
    return np.concatenate(probs), np.concatenate(labels), ids


def load_run(run_dir, device):
    run_dir = Path(run_dir)
    cfg = json.loads((run_dir / "config.json").read_text())
    model = build_model(cfg["arch"], cfg["num_classes"], pretrained=False)
    model.load_state_dict(torch.load(run_dir / "best.pt", map_location=device))
    return model.to(device).eval(), cfg
