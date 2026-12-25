"""Contrôle de l'image avant la prédiction : netteté, luminosité, et vérification qu'il s'agit bien d'un fond d'oeil.
Ce sont des heuristiques simples : elles avertissent l'utilisateur, elles ne bloquent pas l'analyse.
src.explore mesure leur taux de fausses alertes sur le jeu de données."""
import cv2
import numpy as np


def looks_like_fundus(rgb):
    """Un fond d'oeil est orangé (rouge > vert > bleu) sur presque toute la zone éclairée.
    Écarte documents, radios, captures d'écran, paysages ; PAS les photos à dominante orangée (peau, bois...)."""
    px = cv2.resize(rgb, (128, 128), interpolation=cv2.INTER_AREA).reshape(-1, 3).astype(int)
    px = px[px.max(1) > 25]                          # ignore le fond noir
    if len(px) < 0.2 * 128 * 128:
        return False
    warm = (px[:, 0] > px[:, 1]) & (px[:, 1] >= px[:, 2] - 10) & (px[:, 0] - px[:, 2] > 15)
    return bool(warm.mean() >= 0.6)


def quality(rgb):
    """Netteté (variance du Laplacien), luminosité moyenne et avertissements destinés à l'utilisateur."""
    g = cv2.cvtColor(cv2.resize(rgb, (512, 512)), cv2.COLOR_RGB2GRAY)
    sharp = float(cv2.Laplacian(g, cv2.CV_64F).var())
    bright = float(g[g > 10].mean()) if (g > 10).any() else 0.0
    fundus = looks_like_fundus(rgb)
    warns = []
    if not fundus:
        warns.append("Les couleurs de cette image ne ressemblent pas à celles d'un fond d'œil habituel : vérifiez la photo. Si ce n'est pas un fond d'œil, le résultat n'a aucun sens.")
    if sharp < 20:
        warns.append("Image possiblement floue : la prédiction peut être peu fiable.")
    if bright < 40:
        warns.append("Image très sombre : la prédiction peut être peu fiable.")
    if bright > 200:
        warns.append("Image surexposée : la prédiction peut être peu fiable.")
    return dict(sharpness=round(sharp, 1), brightness=round(bright, 1), looks_like_fundus=fundus, warnings=warns)
