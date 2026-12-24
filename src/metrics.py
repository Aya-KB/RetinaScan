"""Métriques adaptées au contexte médical.
Rater un malade (faux négatif) est bien plus grave qu'une fausse alerte (faux positif) :
on suit donc surtout la SENSIBILITÉ, avec la spécificité, l'AUC et le F1 (robustes au déséquilibre)."""
import numpy as np
from sklearn.metrics import (accuracy_score, cohen_kappa_score, confusion_matrix, f1_score,
                             recall_score, roc_auc_score)


def binary_metrics(y, p, thr=0.5):
    pred = (p >= thr).astype(int)
    tn, fp, fn, tp = confusion_matrix(y, pred, labels=[0, 1]).ravel()
    return dict(threshold=float(thr), accuracy=float(accuracy_score(y, pred)),
                sensitivity=float(tp / max(tp + fn, 1)), specificity=float(tn / max(tn + fp, 1)),
                precision=float(tp / max(tp + fp, 1)), f1=float(f1_score(y, pred)),
                auc=float(roc_auc_score(y, p)), tn=int(tn), fp=int(fp), fn=int(fn), tp=int(tp))


def pick_threshold(y, p, target_sens=0.95):
    """Seuil choisi sur la VALIDATION : le plus haut seuil qui garde une sensibilité >= cible."""
    best = 0.01
    for t in np.linspace(0.01, 0.99, 99):
        pred = (p >= t).astype(int)
        sens = ((pred == 1) & (y == 1)).sum() / max((y == 1).sum(), 1)
        if sens >= target_sens:
            best = t
    return float(best)


def bootstrap_ci(fn, y, p, n=1000, seed=42):
    """Intervalles de confiance à 95 % par bootstrap (rééchantillonnage des images de test).
    fn(y, p) renvoie un dictionnaire de métriques ; les tirages où une métrique n'est pas définie sont ignorés."""
    rng, rows = np.random.default_rng(seed), []
    for _ in range(n):
        i = rng.integers(0, len(y), len(y))
        if len(np.unique(y[i])) > 1:
            rows.append(fn(y[i], p[i]))
    if not rows:
        return {}
    return {k: [float(v) for v in np.percentile([r[k] for r in rows], [2.5, 97.5])] for k in rows[0]}


def apply_temperature(p, T):
    """softmax(log p / T) = softmax(logits / T) : la constante de normalisation disparaît, les logits sont inutiles."""
    z = np.log(np.clip(p, 1e-12, 1)) / T
    z = np.exp(z - z.max(-1, keepdims=True))
    return z / z.sum(-1, keepdims=True)


def fit_temperature(p, y):
    """Température (Guo et al. 2017) minimisant la log-vraisemblance négative sur la VALIDATION."""
    from scipy.optimize import minimize_scalar
    nll = lambda t: -np.log(np.clip(apply_temperature(p, np.exp(t))[np.arange(len(y)), y], 1e-12, 1)).mean()
    return float(np.exp(minimize_scalar(nll, bounds=(-3, 3), method="bounded").x))


def reliability(y, p, bins=10):
    """Points du diagramme de fiabilité et erreur de calibration attendue (ECE) pour la probabilité de RD."""
    b = np.minimum((p * bins).astype(int), bins - 1)
    pts = [dict(predicted=float(p[b == k].mean()), observed=float(y[b == k].mean()), n=int((b == k).sum()))
           for k in range(bins) if (b == k).any()]
    return pts, float(sum(q["n"] * abs(q["predicted"] - q["observed"]) for q in pts) / len(y))


def multiclass_metrics(y, probs):
    pred = probs.argmax(1)
    labels = list(range(probs.shape[1]))
    return dict(accuracy=float(accuracy_score(y, pred)),
                macro_f1=float(f1_score(y, pred, average="macro")),
                qwk=float(cohen_kappa_score(y, pred, weights="quadratic")),
                recall_per_class=recall_score(y, pred, average=None, labels=labels, zero_division=0).tolist(),
                confusion=confusion_matrix(y, pred, labels=labels).tolist())
