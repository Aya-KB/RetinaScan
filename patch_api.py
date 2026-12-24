"""Met à jour api/main.py : points d'accès /api/model-info et /api/threshold-info, et montage de l'espace médecin.
Sans risque : peut être relancé plusieurs fois (ce qui est déjà en place n'est pas dupliqué).
Usage (à la racine du projet, venv activé) :  python patch_api.py"""
import pathlib
import sys

p = pathlib.Path("api/main.py")
if not p.exists():
    sys.exit("Lancez ce script depuis la racine du projet (le dossier qui contient api/).")
s = p.read_text(encoding="utf-8")

MODEL_INFO = '''

@app.get("/api/model-info")
def model_info():
    """Modèles servis et leurs métriques de test (lues dans metrics.json)."""
    import json
    from src.config import RUNS_DIR
    out = {}
    for task, m in MODELS.items():
        mp = RUNS_DIR / m["name"] / "metrics.json"
        summary = json.loads(mp.read_text()).get("summary") if mp.exists() else None
        out[task] = dict(name=m["name"], arch=m["cfg"]["arch"], threshold=m["thr"], metrics=summary)
    return out
'''
THRESHOLD_INFO = '''

@app.get("/api/threshold-info")
def threshold_info():
    """Sensibilité / spécificité mesurées sur le test pour le seuil de validation et pour le seuil standard 0,5."""
    import json
    from src.config import RUNS_DIR
    b = MODELS.get("binary")
    if b is None:
        return {}
    mp = RUNS_DIR / b["name"] / "metrics.json"
    m = json.loads(mp.read_text()) if mp.exists() else {}
    pick = lambda d: {k: d[k] for k in ("threshold", "sensitivity", "specificity")} if d else None
    return dict(validation=pick(m.get("test_operating")), standard=pick(m.get("test_thr_0.5")))
'''
ROUTER = '''

# Espace médecin (comptes, patients, examens, validation, commentaires, localisation)
from api.clinic import router as clinic_router
app.include_router(clinic_router)
'''

todo = []
if "/api/model-info" not in s:
    todo.append(("point d'accès /api/model-info", MODEL_INFO))
if "/api/threshold-info" not in s:
    todo.append(("point d'accès /api/threshold-info", THRESHOLD_INFO))
if "include_router(clinic_router)" not in s:
    todo.append(("espace médecin", ROUTER))

if todo:
    p.write_text(s.rstrip() + "\n" + "".join(t for _, t in todo), encoding="utf-8")
for name, _ in todo:
    print("ajouté :", name)
if not todo:
    print("api/main.py est déjà à jour.")

# Les dossiers de patients ne doivent jamais être versionnés (GitHub, etc.)
g = pathlib.Path(".gitignore")
if g.exists() and "outputs/clinic" not in g.read_text(encoding="utf-8"):
    g.write_text(g.read_text(encoding="utf-8").rstrip() + "\noutputs/clinic/\n", encoding="utf-8")
    print("ajouté à .gitignore : outputs/clinic/ (données de patients)")
