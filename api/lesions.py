"""Localisation de zones suspectes sur une image de fond d'oeil (aucune dépendance à PyTorch).

1) ZONES D'ATTENTION DU MODÈLE : régions les plus chaudes de la carte Grad-CAM. Elles montrent OÙ le modèle regarde,
   pas ce qu'il y voit : ce n'est pas une détection de lésions.
2) CANDIDATS DE LÉSIONS (EXPÉRIMENTAL, méthode classique non validée sur des annotations) :
   - taches claires isolées (exsudats possibles) ; - petites taches sombres arrondies (hémorragies ou microanévrismes possibles).
   Cette méthode produit des faux positifs et des oublis. Une vraie détection demande un modèle entraîné sur des
   images dont les lésions sont annotées (ce projet n'en dispose pas)."""
import cv2
import numpy as np


def _odd(v):
    return int(max(3, round(v))) | 1


def _where(cx, cy, w, h):
    v = "haut" if cy < h / 3 else "bas" if cy > 2 * h / 3 else "centre"
    hz = "gauche" if cx < w / 3 else "droite" if cx > 2 * w / 3 else "centre"
    if v == "centre" and hz == "centre":
        return "centre"
    return v if hz == "centre" else hz if v == "centre" else f"{v}-{hz}"


def _components(mask, resp, amin, amax, round_only):
    """Composantes connexes filtrées par taille ; pour les taches sombres on écarte les formes allongées (vaisseaux)."""
    n, lab, st, cen = cv2.connectedComponentsWithStats(mask.astype(np.uint8), connectivity=8)
    out = []
    for i in range(1, n):
        x0, y0, bw, bh, a = st[i]
        if a < amin or a > amax:
            continue
        sub = (lab[y0:y0 + bh, x0:x0 + bw] == i).astype(np.uint8)
        if round_only:
            m = cv2.moments(sub, binaryImage=True)
            if m["m00"] <= 0:
                continue
            mu20, mu02, mu11 = m["mu20"] / m["m00"], m["mu02"] / m["m00"], m["mu11"] / m["m00"]
            common = np.sqrt(4 * mu11 ** 2 + (mu20 - mu02) ** 2)
            l1, l2 = (mu20 + mu02 + common) / 2, (mu20 + mu02 - common) / 2
            if np.sqrt(l1 / max(l2, 1e-6)) > 2.6:                     # allongé : probablement un vaisseau
                continue
            cnts, _ = cv2.findContours(sub, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
            hull = cv2.contourArea(cv2.convexHull(cnts[0])) if cnts else 0
            if hull <= 0 or a / hull < 0.6:                           # forme irrégulière
                continue
        score = float(resp[y0:y0 + bh, x0:x0 + bw][sub > 0].mean())
        out.append(dict(x=float(cen[i][0]), y=float(cen[i][1]), r=float(np.sqrt(a / np.pi)), score=score))
    out.sort(key=lambda d: -d["score"])
    return out


def candidates(rgb, max_each=40):
    """Candidats de lésions claires et sombres sur une image RGB recadrée (carrée)."""
    h, w = rgb.shape[:2]
    s = h / 384.0
    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
    fov = (gray > 12).astype(np.uint8)
    fov = cv2.morphologyEx(fov, cv2.MORPH_CLOSE, np.ones((_odd(9 * s),) * 2, np.uint8))
    inner = cv2.erode(fov, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (_odd(0.10 * h),) * 2))

    # disque optique : zone la plus lumineuse (très floutée), exclue des candidats
    yellow = rgb[..., 0].astype(np.float32) - rgb[..., 2].astype(np.float32)      # le disque est jaune-orangé, pas blanchâtre
    blur = cv2.GaussianBlur(np.clip(gray.astype(np.float32) * 0.5 + yellow, 0, None), (0, 0), 0.05 * h)
    blur[fov == 0] = 0
    dy, dx = np.unravel_index(int(blur.argmax()), blur.shape)
    disc = np.zeros_like(fov)
    cv2.circle(disc, (int(dx), int(dy)), int(0.11 * h), 1, -1)
    ok = (inner > 0) & (disc == 0)
    if ok.sum() < 100:
        return dict(bright=[], dark=[], disc=(int(dx), int(dy)))

    g = cv2.createCLAHE(2.0, (8, 8)).apply(rgb[..., 1])
    g = cv2.GaussianBlur(g, (0, 0), max(0.8, 0.8 * s))

    # masque des vaisseaux : structures sombres et allongées (fermeture de grande taille), puis dilatation
    vessel_resp = cv2.morphologyEx(g, cv2.MORPH_BLACKHAT, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (_odd(25 * s),) * 2)).astype(np.float32)
    vv = vessel_resp[ok]
    vessels = ((vessel_resp > vv.mean() + 0.8 * vv.std()) & ok).astype(np.uint8)
    vessels = cv2.dilate(vessels, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (_odd(5 * s),) * 2))

    top = cv2.morphologyEx(g, cv2.MORPH_TOPHAT, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (_odd(21 * s),) * 2)).astype(np.float32)
    v = top[ok]
    bright = (top > max(v.mean() + 4.5 * v.std(), 35)) & ok & (vessels == 0)
    bright = cv2.morphologyEx(bright.astype(np.uint8), cv2.MORPH_OPEN, np.ones((2, 2), np.uint8))

    bh_ = cv2.morphologyEx(g, cv2.MORPH_BLACKHAT, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (_odd(13 * s),) * 2)).astype(np.float32)
    v = bh_[ok]
    dark = (bh_ > max(v.mean() + 3.5 * v.std(), 24)) & ok
    dark = cv2.morphologyEx(dark.astype(np.uint8), cv2.MORPH_OPEN, np.ones((2, 2), np.uint8))

    amin, amax = max(5, int(6 * s * s)), int(450 * s * s)
    return dict(
        bright=_components(bright, top, amin, amax, True)[:max_each],
        dark=_components(dark, bh_, amin, int(250 * s * s), True)[:max_each],
        disc=(int(dx), int(dy)),
    )


def attention_zones(cam, top=3, rel=0.6):
    """Régions les plus chaudes d'une carte Grad-CAM normalisée (0 à 1)."""
    h, w = cam.shape
    if cam.max() <= 0:
        return []
    mask = (cam >= rel * cam.max()).astype(np.uint8)
    n, lab, st, _ = cv2.connectedComponentsWithStats(mask, connectivity=8)
    total = float(cam.sum()) + 1e-9
    comps = sorted(((float(cam[lab == i].sum()), *st[i][:4]) for i in range(1, n) if st[i][4] >= 0.004 * h * w), reverse=True)[:top]
    return [dict(label=f"A{k + 1}", x=x / w, y=y / h, w=bw / w, h=bh / h, share=sc / total,
                 where=_where(x + bw / 2, y + bh / 2, w, h)) for k, (sc, x, y, bw, bh) in enumerate(comps)]


def render(rgb, att, cand):
    """Image annotée : cadres blancs = zones d'attention, cercles jaunes = taches claires, cyan = taches sombres."""
    img = rgb.copy()
    h, w = img.shape[:2]
    for c in cand["bright"]:
        cv2.circle(img, (int(c["x"]), int(c["y"])), int(c["r"]) + 4, (255, 225, 0), 1, cv2.LINE_AA)
    for c in cand["dark"]:
        cv2.circle(img, (int(c["x"]), int(c["y"])), int(c["r"]) + 4, (0, 230, 255), 1, cv2.LINE_AA)
    for z in att:
        p1, p2 = (int(z["x"] * w), int(z["y"] * h)), (int((z["x"] + z["w"]) * w), int((z["y"] + z["h"]) * h))
        cv2.rectangle(img, p1, p2, (255, 255, 255), 2)
        cv2.putText(img, z["label"], (p1[0] + 3, max(p1[1] - 5, 12)), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (255, 255, 255), 1, cv2.LINE_AA)
    return img


def summarize(rgb, cam=None):
    """Retourne (image annotée RGB, dictionnaire JSON des résultats)."""
    cand = candidates(rgb)
    att = attention_zones(cam) if cam is not None else []
    h, w = rgb.shape[:2]
    info = dict(
        attention=att,
        bright_count=len(cand["bright"]), dark_count=len(cand["dark"]),
        bright=[dict(x=c["x"] / w, y=c["y"] / h, r=c["r"] / w, where=_where(c["x"], c["y"], w, h)) for c in cand["bright"]],
        dark=[dict(x=c["x"] / w, y=c["y"] / h, r=c["r"] / w, where=_where(c["x"], c["y"], w, h)) for c in cand["dark"]],
    )
    return render(rgb, att, cand), info
