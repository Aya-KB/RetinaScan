"""Les tests tournent dans un dossier temporaire, avec des images SYNTHÉTIQUES et des modèles aux poids ALÉATOIRES :
ils vérifient que le code fonctionne, jamais la qualité médicale des prédictions."""
import json
import os
import sys
import tempfile
from pathlib import Path

import cv2
import numpy as np
import pandas as pd
import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
TMP = Path(tempfile.mkdtemp(prefix="pfa_tests_"))
# à définir avant tout import de src ou api : jamais les vraies données ni la vraie base de patients
os.environ.update(PFA_DATA_DIR=str(TMP / "data"), PFA_OUT_DIR=str(TMP / "out"), PFA_CACHE_DIR=str(TMP / "cache"),
                  PFA_CLINIC_DIR=str(TMP / "clinic"))
for k in ("PFA_BINARY_RUN", "PFA_MULTICLASS_RUN"):
    os.environ.pop(k, None)
SIZE = 96


def fake_fundus(seed, stage=0):
    rng = np.random.default_rng(seed)
    img = np.zeros((240, 300, 3), np.uint8)
    cv2.circle(img, (150, 120), 112, (190, 95, 40), -1)
    cv2.circle(img, (int(rng.integers(80, 220)), int(rng.integers(90, 150))), 16, (245, 200, 120), -1)
    for _ in range(9):
        a, b = rng.integers(50, 200, 2), rng.integers(50, 200, 2)
        cv2.line(img, tuple(map(int, a)), tuple(map(int, b)), (120, 40, 25), 2)
    for _ in range(stage * 8):
        cv2.circle(img, tuple(int(v) for v in rng.integers(70, 180, 2)), 3, (90, 15, 15), -1)
    return img


def png(rgb):
    return cv2.imencode(".png", cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR))[1].tobytes()


@pytest.fixture(scope="session")
def dataset():
    """100 images, dont une copie exacte sous un autre nom."""
    folder = TMP / "data" / "train_images"
    folder.mkdir(parents=True)
    rows = []
    for i in range(100):
        stage = i % 5
        raw = png(fake_fundus(0 if i == 95 else i, stage))          # 95 est la copie de 0 (même stade)
        (folder / f"im{i:03d}.png").write_bytes(raw)
        rows.append((f"im{i:03d}", stage))
    pd.DataFrame(rows, columns=["id_code", "diagnosis"]).to_csv(TMP / "data" / "train.csv", index=False)
    return TMP


@pytest.fixture(scope="session")
def models():
    """Deux modèles non entraînés, au format produit par src.train."""
    import torch
    from src.config import RUNS_DIR
    from src.model import build_model
    torch.manual_seed(0)
    for task, n in (("binary", 2), ("multiclass", 5)):
        run = RUNS_DIR / f"{task}_efficientnet_b0_none_ben"
        run.mkdir(parents=True, exist_ok=True)
        torch.save(build_model("efficientnet_b0", n, pretrained=False).state_dict(), run / "best.pt")
        (run / "config.json").write_text(json.dumps(dict(task=task, arch="efficientnet_b0", num_classes=n, size=SIZE,
                                                         preprocess="ben", imbalance="none")))
    return RUNS_DIR


@pytest.fixture(scope="module")
def client(models):
    """Navigateur connecté dans les deux espaces, avec un compte médecin et un compte administrateur distincts."""
    from fastapi.testclient import TestClient
    from api.main import app
    with TestClient(app) as c:
        login_both(c)
        yield c


PRO = dict(specialty="Ophtalmologie", workplace="Clinique Test", city="Rabat", contact="05 00 00 00 00")


def gmail(name):
    """Identifiant de test tiré du nom : « Dr Nadia Élan » donne nadia.elan@gmail.com."""
    from api.clinic import name_key
    return name_key(name).replace(" ", ".") + "@gmail.com"


def open_doctor(admin, browser, name, number, password):
    """Le médecin demande son compte avec un justificatif, l'administrateur l'accepte, puis le médecin se connecte."""
    data = dict(PRO, name=name, username=gmail(name), order_number=number, password=password)
    assert browser.post("/api/auth/register", data=data, files=dict(proof=("carte.png", png(fake_fundus(1)), "image/png"))).status_code == 200
    did = next(d["id"] for d in admin.get("/api/admin/doctors").json() if d["name"] == name)
    assert admin.post(f"/api/admin/doctors/{did}/accept", json=dict(name_ok=True, order_ok=True, document_ok=True)).status_code == 200
    assert browser.post("/api/auth/login", json=dict(name=gmail(name), password=password)).status_code == 200
    return did


def new_patient(code=None, name=None, diabetes=None, doctor="Dr Test"):
    """Dossier d'un patient suivi par ce médecin. Dans l'application, seul le patient crée son dossier, en s'inscrivant."""
    from api.clinic import db, next_code, now
    with db() as c:
        c.execute("BEGIN IMMEDIATE")
        did = c.execute("SELECT id FROM doctors WHERE name = ?", (doctor,)).fetchone()[0]
        return c.execute("INSERT INTO patients(code, name, diabetes, created_at, doctor_id) VALUES (?,?,?,?,?)", (code or next_code(c), name, diabetes, now(), did)).lastrowid


def give_access(pid):
    """Accès d'un patient, avec un mot de passe provisoire."""
    from api.clinic import db
    from api.portal import create_access
    with db() as c:
        boss = c.execute("SELECT * FROM doctors WHERE is_admin = 1 AND closed_at IS NULL").fetchone()
    return create_access(pid, boss)


def agree(p, doctor="Dr Test"):
    """Le patient donne son accord et choisit son médecin."""
    did = next(d["id"] for d in p.get("/api/portal/doctors").json() if d["name"] == doctor)
    assert p.post("/api/portal/consent", json=dict(accept=True, doctor_id=did)).status_code == 200


def login_both(c):
    boss, doc = dict(name="Admin Test", password="motdepasse"), dict(name="Dr Test", password="motdepasse")
    if c.post("/api/auth/setup", json=dict(boss, username=gmail(boss["name"]))).status_code == 200:
        open_doctor(c, c, doc["name"], "TEST-0001", doc["password"])
    else:
        assert c.post("/api/auth/login?space=admin", json=boss).status_code == 200 and c.post("/api/auth/login", json=doc).status_code == 200


def pytest_collection_modifyitems(items):
    """Le découpage des données d'abord : il est refusé (exprès) dès que des modèles existent, or les tests de l'API en créent."""
    items.sort(key=lambda t: t.path.name != "test_pipeline.py")
