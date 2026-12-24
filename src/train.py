"""Entraînement (R4, R8, R9, R10). Le jeu de TEST n'est jamais chargé ici.
Exemple : python -m src.train --task binary --arch efficientnet_b0 --imbalance weighted"""
import argparse
import json
import time

import matplotlib
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
from sklearn.metrics import cohen_kappa_score, roc_auc_score
from torch.utils.data import DataLoader, WeightedRandomSampler

matplotlib.use("Agg")
import matplotlib.pyplot as plt

from src.config import *
from src.dataset import RetinaDataset, get_splits
from src.model import ARCHS, build_model
from src.utils import get_device, predict, seed_everything


class FocalLoss(nn.Module):
    """Focal loss : réduit le poids des exemples faciles, utile quand les classes sont déséquilibrées."""
    def __init__(self, gamma=2.0):
        super().__init__()
        self.gamma = gamma

    def forward(self, logits, y):
        ce = F.cross_entropy(logits, y, reduction="none")
        return (((1 - torch.exp(-ce)) ** self.gamma) * ce).mean()


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--task", choices=["binary", "multiclass"], default="binary")
    p.add_argument("--arch", choices=ARCHS, default="efficientnet_b0")
    p.add_argument("--imbalance", choices=["none", "weighted", "sampler", "focal"], default="none")
    p.add_argument("--preprocess", choices=["ben", "clahe", "none"], default="ben")
    p.add_argument("--size", type=int, default=256)
    p.add_argument("--epochs", type=int, default=15)
    p.add_argument("--batch", type=int, default=16)
    p.add_argument("--lr", type=float, default=3e-4)
    p.add_argument("--patience", type=int, default=5)
    p.add_argument("--workers", type=int, default=2)
    p.add_argument("--no_pretrained", action="store_true")
    a = p.parse_args()

    seed_everything(SEED)
    dev = get_device()
    nc = 2 if a.task == "binary" else 5
    name = f"{a.task}_{a.arch}_{a.imbalance}_{a.preprocess}"
    out = RUNS_DIR / name
    out.mkdir(parents=True, exist_ok=True)

    df = get_splits()
    tr_ds = RetinaDataset(df[df.split == "train"], a.task, True, a.size, a.preprocess)
    va_ds = RetinaDataset(df[df.split == "val"], a.task, False, a.size, a.preprocess)

    # Gestion du déséquilibre (R10)
    counts = np.bincount(tr_ds.y, minlength=nc)
    class_w = torch.tensor(counts.sum() / (nc * np.maximum(counts, 1)), dtype=torch.float32, device=dev)
    sampler = None
    if a.imbalance == "sampler":
        w = (1.0 / np.maximum(counts, 1))[tr_ds.y]
        sampler = WeightedRandomSampler(w, len(w), replacement=True)
    crit = {"none": nn.CrossEntropyLoss(), "sampler": nn.CrossEntropyLoss(),
            "weighted": nn.CrossEntropyLoss(weight=class_w), "focal": FocalLoss()}[a.imbalance]

    tl = DataLoader(tr_ds, a.batch, shuffle=sampler is None, sampler=sampler,
                    num_workers=a.workers, drop_last=True)
    vl = DataLoader(va_ds, a.batch * 2, num_workers=a.workers)

    model = build_model(a.arch, nc, not a.no_pretrained).to(dev)
    opt = torch.optim.AdamW(model.parameters(), lr=a.lr, weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, a.epochs)
    amp = dev.type == "cuda"
    scaler = torch.amp.GradScaler("cuda", enabled=amp)

    hist, best, bad, t0 = [], -1.0, 0, time.time()
    metric = "val_auc" if a.task == "binary" else "val_qwk"
    for ep in range(1, a.epochs + 1):
        model.train()
        tot = n = 0
        for x, y, _ in tl:
            x, y = x.to(dev), y.to(dev)
            opt.zero_grad()
            with torch.autocast(device_type=dev.type, enabled=amp):
                loss = crit(model(x), y)
            scaler.scale(loss).backward()
            scaler.step(opt)
            scaler.update()
            tot += loss.item() * len(y)
            n += len(y)
        sched.step()

        pv, yv, _ = predict(model, vl, dev)
        vloss = F.nll_loss(torch.log(torch.tensor(pv) + 1e-8), torch.tensor(yv)).item()
        score = roc_auc_score(yv, pv[:, 1]) if a.task == "binary" else \
            cohen_kappa_score(yv, pv.argmax(1), weights="quadratic")
        hist.append(dict(epoch=ep, train_loss=tot / n, val_loss=vloss, val_score=float(score)))
        print(f"Epoch {ep:02d} | train_loss {tot / n:.4f} | val_loss {vloss:.4f} | {metric} {score:.4f}")

        if score > best:                       # on garde le meilleur modèle selon la VALIDATION
            best, bad = score, 0
            torch.save(model.state_dict(), out / "best.pt")
        else:
            bad += 1
            if bad >= a.patience:
                print("Arrêt anticipé (early stopping).")
                break

    cfg = dict(vars(a), name=name, num_classes=nc, seed=SEED, device=str(dev),
               train_class_counts=counts.tolist(), best_val_score=best, val_metric=metric,
               epochs_run=len(hist), seconds=round(time.time() - t0))
    (out / "config.json").write_text(json.dumps(cfg, indent=2))
    (out / "history.json").write_text(json.dumps(hist, indent=2))

    plt.figure(figsize=(8, 3.5))
    plt.subplot(1, 2, 1); plt.plot([h["train_loss"] for h in hist], label="train"); plt.plot([h["val_loss"] for h in hist], label="val")
    plt.title("Perte"); plt.legend()
    plt.subplot(1, 2, 2); plt.plot([h["val_score"] for h in hist]); plt.title(metric)
    plt.tight_layout(); plt.savefig(out / "history.png", dpi=130); plt.close()
    print(f"Terminé. Meilleur {metric} = {best:.4f} -> {out}")


if __name__ == "__main__":
    main()
