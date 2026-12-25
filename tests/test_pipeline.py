"""Chaîne d'apprentissage : découpage, doublons, cache, calibration, évaluation, fiabilité des explications."""
import json
import sys

import numpy as np
import pandas as pd
import pytest
import torch

from tests.conftest import SIZE, fake_fundus


def run(module, *args):
    old, sys.argv = sys.argv, [module.__name__, *args]
    try:
        module.main()
    finally:
        sys.argv = old


def test_split_is_disjoint_and_stratified(dataset):
    from src.dataset import get_splits
    df = get_splits()
    assert df.id_code.is_unique and len(df) == 100
    assert df.split.value_counts().to_dict() == {"train": 70, "val": 15, "test": 15}
    assert (df[df.split == "test"].diagnosis.value_counts() == 3).all()


def test_duplicates_found_and_kept_together(dataset):
    from src import check_splits
    from src.config import OUT_DIR
    run(check_splits, "--max_dist", "0", "--regroup")
    d = pd.read_csv(OUT_DIR / "splits_check" / "duplicates.csv")
    assert {"im000", "im095"} == set(d[d.exact][["id_a", "id_b"]].iloc[0])
    split = pd.read_csv(OUT_DIR / "splits.csv").set_index("id_code").split
    assert split["im000"] == split["im095"]
    assert pd.read_csv(OUT_DIR / "splits_check" / "test_leaks.csv").empty


def test_cache_gives_identical_tensors(dataset):
    from src import prepare
    from src.config import CACHE_DIR
    from src.dataset import RetinaDataset, get_splits
    df = get_splits().head(5)
    before = [RetinaDataset(df, size=SIZE)[i][0] for i in range(5)]
    run(prepare, "--size", str(SIZE))
    assert len(list(CACHE_DIR.rglob("*.png"))) == 100
    ds = RetinaDataset(df, size=SIZE)
    assert all(p.exists() for p in ds.cache)
    assert all(torch.equal(a, ds[i][0]) for i, a in enumerate(before))


def test_augmentation_is_reproducible(dataset):
    from src.dataset import RetinaDataset, get_splits
    ds = RetinaDataset(get_splits().head(1), train=True, size=SIZE)
    torch.manual_seed(1); a, b = ds[0][0], ds[0][0]
    torch.manual_seed(1); c = ds[0][0]
    assert torch.equal(a, c) and not torch.equal(a, b)


def test_temperature_recovers_overconfidence():
    from src.metrics import apply_temperature, fit_temperature, reliability
    rng = np.random.default_rng(0)
    true = rng.uniform(0.05, 0.95, 5000)
    y = (rng.random(5000) < true).astype(int)
    p = apply_temperature(np.c_[1 - true, true], 1 / 3)          # scores trop sûrs d'eux (logits x 3)
    T = fit_temperature(p, y)
    assert T == pytest.approx(3, rel=0.1)
    assert reliability(y, apply_temperature(p, T)[:, 1])[1] < reliability(y, p[:, 1])[1]


def test_fundus_check():
    from src.quality import looks_like_fundus
    assert looks_like_fundus(fake_fundus(1))
    assert not looks_like_fundus(np.full((200, 200, 3), 240, np.uint8))                       # document blanc
    assert not looks_like_fundus(np.random.default_rng(0).integers(0, 255, (200, 200, 3), np.uint8))


def test_train_evaluate_explain(dataset):
    from src import check_bias, check_splits, compare, evaluate, explain, explore, faithfulness, robustness, show_preprocessing, train
    from src.config import OUT_DIR, RUNS_DIR
    run(explore)
    run(check_splits)
    run(show_preprocessing)
    assert (OUT_DIR / "preprocessing" / "before_after.png").exists()
    for task in ("binary", "multiclass"):
        run(train, "--task", task, "--arch", "resnet50", "--epochs", "1", "--size", str(SIZE), "--workers", "0", "--no_pretrained")
        name = f"{task}_resnet50_none_ben"
        run(evaluate, "--run", name, "--workers", "0")
        m = json.loads((RUNS_DIR / name / "metrics.json").read_text())
        assert set(m["ci95"]) == set(m["summary"]) and "test_without_duplicates" in m
        assert (RUNS_DIR / name / "errors.csv").exists()
    # un modèle à peine entraîné peut ne détecter personne : on fixe les prédictions pour tester les explications
    out = RUNS_DIR / "binary_resnet50_none_ben"
    pr = pd.read_csv(out / "predictions.csv")
    pr["y_pred"] = 1
    pr.to_csv(out / "predictions.csv", index=False)
    run(explain, "--run", out.name, "--n", "2")
    run(faithfulness, "--run", out.name, "--n", "2")
    assert set(pd.read_csv(out / "faithfulness.csv").method) == {"Grad-CAM", "Occlusion", "Hasard"}
    run(robustness, "--run", out.name)
    run(check_bias, "--run", out.name)
    assert 0 <= json.loads((out / "bias.json").read_text())["auc_size_only"] <= 1
    run(compare)


def test_regroup_refused_after_training(dataset, models):
    from src import check_splits
    with pytest.raises(SystemExit):
        run(check_splits, "--regroup")
