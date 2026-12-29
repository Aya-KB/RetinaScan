"""Mise en ligne : cookies réservés au HTTPS, adresses de l'API cachées, réponses jamais gardées en cache."""
import os
import subprocess
import sys

CODE = """
from fastapi.testclient import TestClient
from api.main import app
c = TestClient(app, base_url="https://test")
r = c.get("/api/auth/status")
assert r.json()["first"] is True and r.headers["cache-control"] == "no-store"      # base vide : aucun compte créé d'avance
r = c.post("/api/auth/setup", json=dict(name="Admin Essai", username="admin.essai@gmail.com", password="motdepasse"))
assert r.status_code == 200 and "secure" in r.headers["set-cookie"].lower()
r = c.post("/api/portal/register", json=dict(username="essai@gmail.com", password="motdepasse", name="Essai"))
assert r.status_code == 200 and "secure" in r.headers["set-cookie"].lower(), r.text
assert [c.get(p).status_code for p in ("/docs", "/redoc", "/openapi.json")] == [404] * 3
"""


def test_online_mode(tmp_path):
    env = dict(os.environ, PFA_CLINIC_DIR=str(tmp_path), PFA_ONLINE="1")
    r = subprocess.run([sys.executable, "-c", CODE], env=env, capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
