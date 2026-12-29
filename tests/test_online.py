"""Mise en ligne : cookies réservés au HTTPS, adresses de l'API cachées, base de démonstration séparée."""
import os
import subprocess
import sys

CODE = """
from fastapi.testclient import TestClient
from api.demo import seed
from api.main import app
accounts = {s: (n, p) for s, n, p in seed()}
assert seed() is None                                       # une base déjà remplie n'est pas modifiée
c = TestClient(app, base_url="https://test")
for space, key in (("doctor", "Espace médecin"), ("admin", "Espace admin")):
    name, password = accounts[key]
    r = c.post(f"/api/auth/login?space={space}", json=dict(name=name, password=password))
    assert r.status_code == 200 and "secure" in r.headers["set-cookie"].lower()
name, password = accounts["Espace patient"]
r = c.post("/api/portal/login", json=dict(username=name, password=password))
assert r.status_code == 200 and "secure" in r.headers["set-cookie"].lower()
r = c.get("/api/patients")
assert len(r.json()) == 3 and r.headers["cache-control"] == "no-store"
assert [c.get(p).status_code for p in ("/docs", "/redoc", "/openapi.json")] == [404] * 3
"""


def test_online_mode(tmp_path):
    env = dict(os.environ, PFA_CLINIC_DIR=str(tmp_path), PFA_ONLINE="1")
    r = subprocess.run([sys.executable, "-c", CODE], env=env, capture_output=True, text=True)
    assert r.returncode == 0, r.stderr


def test_demo_needs_its_own_folder():
    env = {k: v for k, v in os.environ.items() if k != "PFA_CLINIC_DIR"}
    assert subprocess.run([sys.executable, "-m", "api.demo"], env=env, capture_output=True).returncode != 0
