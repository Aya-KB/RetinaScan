"""Règles d'aide au médecin : incertitude, priorité, œdème maculaire possible, évolution, facteurs de risque, alertes.
Tout est calculé par des règles LISIBLES, avec leurs raisons. Ce ne sont pas des modèles entraînés ni des scores cliniques
validés : les seuils de points sont des choix du projet, à faire discuter par un ophtalmologue."""
import datetime as dt
import json
import math

LEVELS = ((80, "Urgent"), (50, "Prioritaire"), (25, "À surveiller"), (0, "Routine"))
GRADE_POINTS = {0: 0, 1: 10, 2: 30, 3: 60, 4: 80}
NAMES = ("pas de rétinopathie", "légère", "modérée", "sévère", "proliférante")


def grade_of(e):
    """Degré de référence : celui du médecin s'il existe, sinon celui de l'IA."""
    if e["status"] == "pending":
        return e["ai_grade"]
    return e["final_grade"] if e["final_grade"] is not None else (None if e["final_detected"] else 0)


def uncertainty(ai):
    """Niveau d'incertitude d'une prédiction et ses raisons, à partir de signaux déjà mesurés."""
    high, mid = [], []
    probs = [s["p"] for s in ai["stage"]["probs"]] if ai.get("stage") else None
    entropy = None
    if probs:
        top, idx = max(probs), probs.index(max(probs))
        entropy = -sum(p * math.log(p) for p in probs if p > 0) / math.log(len(probs))
        if (ai["dr_detected"] and idx == 0) or (not ai["dr_detected"] and idx > 0):
            high.append("Les deux modèles se contredisent")
        if top < 0.5:
            high.append(f"Aucun degré ne se détache ({100 * top:.0f} % pour le premier)")
        elif top < 0.7:
            mid.append(f"Degré peu tranché ({100 * top:.0f} % pour le premier)")
    s = ai.get("stability")
    if s and s["agree"] < s["n"]:
        high.append(f"La décision change quand on tourne l'image ({s['agree']} fois sur {s['n']})")
    if abs(ai["probability"] - ai["threshold"]) < 0.05:
        mid.append("Score très proche du seuil de décision")
    if ai.get("quality", {}).get("warnings"):
        mid.append("Qualité d'image à vérifier")
    return dict(level="élevée" if high else "moyenne" if mid else "faible", reasons=high + mid, entropy=None if entropy is None else round(entropy, 3))


# ------------------------------------------------------------------ lésions candidates
def lesion_stats(info):
    """Quantifie les candidats : nombre, surface (en % de l'image) et répartition par quart d'image."""
    if not info or "bright" not in info:
        return None
    out = {}
    for kind in ("bright", "dark"):
        spots = info[kind]
        area = sum(c.get("area", math.pi * c["r"] ** 2) for c in spots)
        quarters = [0, 0, 0, 0]              # haut-gauche, haut-droite, bas-gauche, bas-droite
        for c in spots:
            quarters[(c["x"] > 0.5) + 2 * (c["y"] > 0.5)] += 1
        out[kind] = dict(count=len(spots), area=round(100 * area, 3), quarters=quarters)
    return out


DISC_DIAMETER = 0.14                         # en fraction de la largeur, pour un cliché d'environ 45 degrés


def macula(info):
    """Suspicion d'œdème maculaire : taches claires (exsudats possibles) à moins d'un diamètre papillaire de la fovéa ESTIMÉE.
    L'œdème est un épaississement de la rétine : une photo ne le mesure pas, seul un examen spécialisé (OCT) le confirme."""
    if not info or not info.get("fovea"):
        return None
    fx, fy = info["fovea"]
    near = [c for c in info["bright"] if min(math.hypot(x - fx, y - fy) for x, y in c.get("poly") or [(c["x"], c["y"])]) <= DISC_DIAMETER]
    return dict(x=fx, y=fy, r=DISC_DIAMETER, count=len(near), suspected=len(near) >= 2)


# ------------------------------------------------------------------ évolution
def progression(exams):
    """Dernier changement de degré pour chaque œil (examens du plus ancien au plus récent)."""
    out = []
    for eye in sorted({e["eye"] for e in exams}):
        known = [e for e in exams if e["eye"] == eye and grade_of(e) is not None]
        if len(known) < 2:
            continue
        old, new = known[-2], known[-1]
        days = (dt.date.fromisoformat(new["exam_date"]) - dt.date.fromisoformat(old["exam_date"])).days
        a, b = json.loads(old["lesions_json"] or "null"), json.loads(new["lesions_json"] or "null")
        sa, sb = lesion_stats(a), lesion_stats(b)
        out.append(dict(eye=eye, old_id=old["id"], new_id=new["id"], old_date=old["exam_date"], new_date=new["exam_date"], days=days,
                        old_grade=grade_of(old), new_grade=grade_of(new), change=grade_of(new) - grade_of(old),
                        reviewed=old["status"] != "pending" and new["status"] != "pending",
                        lesions=dict(old=sa, new=sb) if sa and sb else None))
    return out


# ------------------------------------------------------------------ risque de progression : chiffres publiés, par degré
# Part des yeux passés au stade proliférant en 5 ans selon le degré de départ : cohorte de 50 254 yeux, 19 hôpitaux britanniques.
# Lee CS et al., American Journal of Ophthalmology, 2017, doi 10.1016/j.ajo.2017.05.020. C'est une moyenne de groupe, pas une
# probabilité personnelle : le projet n'a pas de données de suivi pour entraîner ou vérifier un modèle individuel.
FIVE_YEARS = {0: 2.2, 1: 13.0, 2: 27.2, 3: 45.5}
FIVE_YEARS_SOURCE = dict(name="Lee et al., American Journal of Ophthalmology, 2017", url="https://doi.org/10.1016/j.ajo.2017.05.020")


def prognosis(exams):
    """Œil le plus atteint au dernier examen connu, et risque observé dans la cohorte pour ce degré."""
    last = {e["eye"]: e for e in exams if grade_of(e) is not None}
    if not last:
        return None
    e = max(last.values(), key=grade_of)
    g = grade_of(e)
    return dict(grade=g, name=NAMES[g], eye=e["eye"], reviewed=e["status"] != "pending", percent=FIVE_YEARS.get(g),
                scale=[dict(grade=k, percent=v) for k, v in FIVE_YEARS.items()], source=FIVE_YEARS_SOURCE)


# ------------------------------------------------------------------ données cliniques
def factors(patient, measures, exams):
    """Facteurs associés à la rétinopathie présents dans le dossier. On les COMPTE ; on n'annonce aucune probabilité."""
    last = lambda *keys: next((m for m in reversed(measures) if all(m[k] is not None for k in keys)), None)
    rows = []
    since = patient["diabetes_since"]
    years = dt.date.today().year - since if since else None
    rows.append(dict(key="duration", label="Durée du diabète", value=None if years is None else f"{years} an{'s' if years > 1 else ''}", present=None if years is None else years >= 10,
                     why="Prévalence de la rétinopathie : 21 % avant 10 ans de diabète, 76 % après 20 ans (Yau 2012)."))
    h = last("hba1c")
    rows.append(dict(key="hba1c", label="HbA1c", value=h and f"{h['hba1c']:g} %".replace(".", ","), date=h and h["day"], present=h and h["hba1c"] > 7,
                     why="Prévalence : 18 % quand l'HbA1c est à 7 % ou moins, 51 % au-dessus de 9 % (Yau 2012)."))
    b = last("systolic", "diastolic")
    rows.append(dict(key="pressure", label="Tension artérielle", value=b and f"{b['systolic']}/{b['diastolic']} mmHg", date=b and b["day"],
                     present=b and (b["systolic"] > 140 or b["diastolic"] > 90),
                     why="Prévalence : 40 % au-dessus de 140/90, 31 % en dessous (Yau 2012)."))
    grades = [grade_of(e) for e in exams if grade_of(e) is not None]
    worst = max((grade_of(e) for e in {e["eye"]: e for e in exams if grade_of(e) is not None}.values()), default=None)
    rows.append(dict(key="grade", label="Degré actuel (œil le plus atteint)", value=None if worst is None else f"{worst} · {NAMES[worst]}", present=None if worst is None else worst >= 2,
                     why="Un degré plus avancé demande un contrôle plus rapproché (intervalles ICO et NICE)."))
    prog = progression(exams)
    rows.append(dict(key="worse", label="Aggravation récente", value=None if not prog else "oui" if any(p["change"] > 0 for p in prog) else "non",
                     present=None if not prog else any(p["change"] > 0 for p in prog), why="Comparaison des deux derniers examens du même œil."))
    known = [r for r in rows if r["present"] is not None]
    n = sum(bool(r["present"]) for r in known)
    level = None if len(known) < 3 else "surveillance renforcée" if n >= 3 else "surveillance attentive" if n >= 1 else "surveillance habituelle"
    for r in rows:
        r["present"] = None if r["present"] is None else bool(r["present"])
    return dict(rows=rows, present=n, known=len(known), total=len(rows), level=level, has_grade=bool(grades))


# ------------------------------------------------------------------ priorité de relecture
def priority(e, ai, info, worse=False, hba1c=None):
    """Score de 0 à 100 pour ordonner la file de relecture. Chaque point ajouté est expliqué."""
    parts = []
    g = e["ai_grade"]
    if g is not None:
        if GRADE_POINTS[g]:
            parts.append((GRADE_POINTS[g], f"degré {g} estimé par l'IA"))
    elif e["ai_detected"] or e["ai_discordant"]:
        parts.append((40, "degré indéterminé"))
    m = macula(info)
    if m and m["suspected"]:
        parts.append((20, "taches claires près de la macula"))
    if uncertainty(ai)["level"] == "élevée":
        parts.append((15, "incertitude élevée"))
    if worse:
        parts.append((15, "aggravation depuis l'examen précédent"))
    if hba1c is not None and hba1c >= 9:
        parts.append((5, "HbA1c à 9 % ou plus"))
    wait = min(10, max(0, (dt.date.today() - dt.date.fromisoformat((e["asked_at"] or e["created_at"])[:10])).days))
    if wait:
        parts.append((wait, f"en attente depuis {wait} jour(s) ou plus" if wait == 10 else f"en attente depuis {wait} jour(s)"))
    score = min(100, sum(p for p, _ in parts))
    return dict(score=score, level=next(l for s, l in LEVELS if score >= s), reasons=[f"{t} (+{p})" for p, t in parts])
