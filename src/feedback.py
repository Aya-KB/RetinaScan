"""Apprentissage à partir des corrections des médecins (human-in-the-loop).
Entrée : corrections.zip, exporté depuis l'espace médecin (Performance de l'IA). À lancer là où se trouvent les images APTOS.
Exemple : python -m src.feedback --zip corrections.zip --run multiclass_efficientnet_b0_focal_ben

Garde-fous : le modèle repart de ses poids actuels et revoit aussi les images d'origine (sinon il oublierait) ; les images de
validation et de test sont exclues des corrections ; le nouveau modèle n'est gardé que s'il n'est PAS moins bon sur la VALIDATION."""
import argparse
import csv
import hashlib
import io
import json
import zipfile

import cv2
import numpy as np
import torch
import torch.nn as nn
from sklearn.metrics import cohen_kappa_score, roc_auc_score
from torch.utils.data import ConcatDataset, DataLoader, Dataset, WeightedRandomSampler

from src.config import RUNS_DIR, SEED
from src.dataset import RetinaDataset, augment, enhance, find_image, get_splits, resize_crop, to_tensor
from src.utils import get_device, load_run, predict, seed_everything


def read_zip(path, held_out):
    """Images corrigées (RGB, degré), sans celles de la validation ou du test (comparaison des fichiers à l'octet près)."""
    out, skipped = [], 0
    with zipfile.ZipFile(path) as z:
        files = {n.rsplit("/", 1)[-1].rsplit(".", 1)[0]: n for n in z.namelist() if n.startswith("images/")}
        for r in csv.DictReader(io.StringIO(z.read("corrections.csv").decode("utf-8"))):
            raw = z.read(files[r["id_code"]])
            img = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR)
            if img is None or hashlib.md5(raw).hexdigest() in held_out:
                skipped += 1
                continue
            out.append((cv2.cvtColor(img, cv2.COLOR_BGR2RGB), int(r["diagnosis"])))
    return out, skipped


class Corrections(Dataset):
    def __init__(self, items, task, size, mode):
        self.x = [resize_crop(img, size) for img, _ in items]
        self.y = [int(g > 0) if task == "binary" else g for _, g in items]
        self.size, self.mode = size, mode

    def __len__(self):
        return len(self.x)

    def __getitem__(self, i):
        img = augment(self.x[i], np.random.default_rng(int(torch.randint(0, 2 ** 31 - 1, (1,)))))
        return to_tensor(enhance(img, self.size, self.mode)), self.y[i], f"fb{i}"


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--zip", required=True)
    p.add_argument("--run", required=True)
    p.add_argument("--epochs", type=int, default=3)
    p.add_argument("--batch", type=int, default=16)
    p.add_argument("--lr", type=float, default=3e-5)
    p.add_argument("--share", type=float, default=0.2, help="part des images corrigées dans chaque lot")
    p.add_argument("--min", type=int, default=20, help="nombre minimal de corrections")
    p.add_argument("--workers", type=int, default=2)
    a = p.parse_args()
    seed_everything(SEED)
    dev, df = get_device(), get_splits()
    model, cfg = load_run(RUNS_DIR / a.run, dev)
    held_out = {hashlib.md5(find_image(i).read_bytes()).hexdigest() for i in df[df.split != "train"].id_code}
    items, skipped = read_zip(a.zip, held_out)
    print(f"{len(items)} image(s) utilisable(s), {skipped} écartée(s)")
    if len(items) < a.min:
        raise SystemExit(f"Il faut au moins {a.min} images relues par un médecin : trop peu pour apprendre sans dérégler le modèle.")

    base = RetinaDataset(df[df.split == "train"], cfg["task"], True, cfg["size"], cfg["preprocess"])
    new = Corrections(items, cfg["task"], cfg["size"], cfg["preprocess"])
    w = [(1 - a.share) / len(base)] * len(base) + [a.share / len(new)] * len(new)
    tl = DataLoader(ConcatDataset([base, new]), a.batch, sampler=WeightedRandomSampler(w, len(base)), num_workers=a.workers, drop_last=True)
    vl = DataLoader(RetinaDataset(df[df.split == "val"], cfg["task"], False, cfg["size"], cfg["preprocess"]), a.batch * 2, num_workers=a.workers)

    def score():
        pr, y, _ = predict(model, vl, dev)
        return float(roc_auc_score(y, pr[:, 1]) if cfg["task"] == "binary" else cohen_kappa_score(y, pr.argmax(1), weights="quadratic"))

    before, best, state = score(), -1.0, None
    opt, crit = torch.optim.AdamW(model.parameters(), lr=a.lr, weight_decay=1e-4), nn.CrossEntropyLoss()
    for ep in range(1, a.epochs + 1):
        model.train()
        for x, y, _ in tl:
            opt.zero_grad()
            crit(model(x.to(dev)), y.to(dev)).backward()
            opt.step()
        s = score()
        print(f"Epoch {ep} | validation {s:.4f} (avant : {before:.4f})")
        if s > best:
            best, state = s, {k: v.cpu().clone() for k, v in model.state_dict().items()}
    if not best >= before:
        print("Le nouveau modèle est moins bon sur la validation : il n'est PAS gardé.")
        return False
    name = f"{a.run}_corrige"
    (RUNS_DIR / name).mkdir(exist_ok=True)
    torch.save(state, RUNS_DIR / name / "best.pt")
    (RUNS_DIR / name / "config.json").write_text(json.dumps(dict(cfg, name=name, best_val_score=best, parent=a.run, corrections=len(items)), indent=2))
    print(f"Modèle gardé : {name}. Évaluez-le : python -m src.evaluate --run {name}")
    return True


if __name__ == "__main__":
    main()
