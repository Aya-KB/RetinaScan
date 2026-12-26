"""Localisation de zones suspectes sur une image de fond d'oeil (aucune dépendance à PyTorch).

1) ZONES D'ATTENTION DU MODÈLE : régions les plus chaudes de la carte Grad-CAM. Elles montrent OÙ le modèle regarde,
   pas ce qu'il y voit : ce n'est pas une détection de lésions.
2) CANDIDATS DE LÉSIONS (EXPÉRIMENTAL, méthode classique non validée sur des annotations) :
   - taches claires (exsudats possibles, mais aussi cicatrices de laser ou reflets) ; - taches sombres (hémorragies possibles ; les microanévrismes, trop petits, sont manqués).
   Les contours donnent une segmentation approximative. Cette méthode produit des faux positifs et des oublis. Une vraie détection demande un modèle entraîné sur des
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


def _components(mask, contrast, amin, amax, peak, max_ratio):
    """Composantes connexes filtrées : taille, contraste maximal suffisant, forme pas trop allongée (sinon, bord de vaisseau)."""
    n, lab, st, cen = cv2.connectedComponentsWithStats(mask.astype(np.uint8), connectivity=8)
    out = []
    for i in range(1, n):
        x0, y0, bw, bh, a = st[i]
        if a < amin or a > amax:
            continue
        sub = (lab[y0:y0 + bh, x0:x0 + bw] == i).astype(np.uint8)
        score = float(contrast[y0:y0 + bh, x0:x0 + bw][sub > 0].max())
        if score < peak:
            continue
        cnts, _ = cv2.findContours(sub, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        cnt = max(cnts, key=cv2.contourArea)
        (_, (sw, sh), _) = cv2.minAreaRect(cnt)
        if max(sw, sh) + 1 > max_ratio * (min(sw, sh) + 1):
            continue
        step = max(1, len(cnt) // 60)
        out.append(dict(x=float(cen[i][0]), y=float(cen[i][1]), r=float(np.sqrt(a / np.pi)), area=int(a),
                        poly=[(int(p[0][0] + x0), int(p[0][1] + y0)) for p in cnt[::step]], score=score))
    out.sort(key=lambda d: -d["score"])
    return out


DISC_FOVEA = 0.34           # distance disque optique - fovéa, en fraction de la largeur, sur un cliché d'environ 45 degrés


def candidates(rgb, max_each=80):
    """Segmentation des taches claires et sombres d'une image RGB recadrée (carrée), par contraste local :
    chaque pixel du canal vert est comparé au fond de la rétine autour de lui."""
    h, w = rgb.shape[:2]
    s = h / 384.0
    ell = lambda v: cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (_odd(v),) * 2)
    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
    fov = cv2.morphologyEx((gray > 18).astype(np.uint8), cv2.MORPH_CLOSE, np.ones((_odd(9 * s),) * 2, np.uint8))
    fov[[0, -1]] = 0
    fov[:, [0, -1]] = 0
    inner = cv2.erode(fov, ell(35 * s))

    # disque optique : zone la plus lumineuse (très floutée), exclue des candidats
    yellow = rgb[..., 0].astype(np.float32) - rgb[..., 2].astype(np.float32)      # le disque est jaune-orangé, pas blanchâtre
    blur = cv2.GaussianBlur(np.clip(gray.astype(np.float32) * 0.5 + yellow, 0, None), (0, 0), 0.05 * h)
    blur[fov == 0] = 0
    dy, dx = (int(v) for v in np.unravel_index(int(blur.argmax()), blur.shape))
    disc = np.zeros_like(fov)
    cv2.circle(disc, (dx, dy), int(0.12 * h), 1, -1)
    ok = (inner > 0) & (disc == 0)
    if ok.sum() < 100:
        return dict(bright=[], dark=[], disc=(dx, dy), fovea=None)

    green = rgb[..., 1].copy()
    green[fov == 0] = np.median(green[fov > 0])
    back = cv2.GaussianBlur(cv2.medianBlur(green, _odd(51 * s)).astype(np.float32), (0, 0), 8 * s)
    contrast = (cv2.GaussianBlur(green.astype(np.float32), (0, 0), s) - back) / np.maximum(back, 20)

    # fovéa : point sombre attendu à distance connue du disque ; position ambiguë si le disque est au centre
    fovea = None
    if not 0.38 < dx / w < 0.62:
        fx, fy = dx + (DISC_FOVEA if dx < w / 2 else -DISC_FOVEA) * w, min(0.75 * h, max(0.25 * h, dy + 0.04 * h))
        near = np.zeros_like(fov)
        cv2.circle(near, (int(fx), int(fy)), int(0.10 * h), 1, -1)
        smooth = cv2.GaussianBlur(contrast, (0, 0), 5 * s)
        smooth[(near == 0) | ~ok] = 1
        ky, kx = np.unravel_index(int(smooth.argmin()), smooth.shape)
        fovea = (int(kx), int(ky)) if smooth[ky, kx] < -0.05 else (int(fx), int(fy))

    bright = cv2.morphologyEx(((contrast > 0.15) & ok).astype(np.uint8), cv2.MORPH_OPEN, ell(3 * s))
    dark_ok = ok.copy()
    if fovea:                                    # la fovéa est sombre naturellement : ce n'est pas une lésion
        m = np.zeros_like(fov)
        cv2.circle(m, fovea, int(0.06 * h), 1, -1)
        dark_ok &= m == 0
    # l'ouverture efface les vaisseaux (minces) et garde les taches
    dark = cv2.morphologyEx(((contrast < -0.18) & dark_ok).astype(np.uint8), cv2.MORPH_OPEN, ell(6 * s))
    amin = max(8, int(12 * s * s))
    return dict(bright=_components(bright, contrast, amin, int(2500 * s * s), 0.22, 4)[:max_each],
                dark=_components(dark, -contrast, 2 * amin, int(2500 * s * s), 0.25, 2.6)[:max_each], disc=(dx, dy), fovea=fovea)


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


def _spot(c, w, h):
    return dict(x=c["x"] / w, y=c["y"] / h, r=c["r"] / w, area=c["area"] / (w * h), where=_where(c["x"], c["y"], w, h),
                poly=[(round(x / w, 4), round(y / h, 4)) for x, y in c["poly"]])


def summarize(rgb, cam=None):
    """Retourne (image annotée RGB, dictionnaire JSON des résultats)."""
    cand = candidates(rgb)
    att = attention_zones(cam) if cam is not None else []
    h, w = rgb.shape[:2]
    info = dict(
        attention=att,
        bright_count=len(cand["bright"]), dark_count=len(cand["dark"]),
        bright=[_spot(c, w, h) for c in cand["bright"]], dark=[_spot(c, w, h) for c in cand["dark"]],
        disc=(round(cand["disc"][0] / w, 4), round(cand["disc"][1] / h, 4)),
        fovea=cand["fovea"] and (round(cand["fovea"][0] / w, 4), round(cand["fovea"][1] / h, 4)),
    )
    return render(rgb, att, cand), info
