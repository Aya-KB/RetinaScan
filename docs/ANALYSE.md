# Choix, métriques et analyse critique

Texte de base pour le rapport. Les cases **[à compléter]** attendent vos propres résultats : aucun chiffre n'est donné ici à votre place.

## 1. Quelle erreur est la plus grave ?

Dans un dépistage, **rater un malade** est l'erreur la plus grave. La rétinopathie évolue longtemps sans symptôme : un patient faussement rassuré ne consulte pas et peut perdre la vue alors qu'un traitement existait. **Alerter un sujet sain** a aussi un coût (inquiétude, consultation inutile, spécialistes déjà peu nombreux), mais l'examen suivant corrige l'erreur.

Conséquences pour l'évaluation :

- la **sensibilité** passe avant l'exactitude, trompeuse quand les classes sont déséquilibrées ;
- le seuil de décision n'est pas 0,5 : c'est le plus haut seuil gardant au moins 95 % de sensibilité **sur la validation** ;
- la **spécificité** reste surveillée : un outil qui alerte tout le monde a 100 % de sensibilité et ne sert à rien ;
- la sensibilité est donnée **par stade** : rater un stade 4 est plus grave que rater un stade 1.

## 2. Métriques

| Métrique | Pourquoi |
|---|---|
| Sensibilité, spécificité | Coût différent des deux erreurs |
| AUC | Qualité du classement, indépendante du seuil |
| Kappa quadratique | Stades ordonnés : confondre 0 et 4 est puni bien plus que confondre 1 et 2 |
| F1 macro | Chaque stade compte autant, même rare |
| Intervalle à 95 % (bootstrap) | Le test est petit : deux modèles dont les intervalles se recouvrent largement ne sont pas clairement départagés |
| ECE et température | « 80 % » doit vouloir dire environ 80 cas sur 100 |

## 3. Prétraitement

| Étape | Raison | Preuve à montrer |
|---|---|---|
| Recadrage, 256 × 256 | Bandes noires et tailles variables | `preprocessing/before_after.png` |
| Ben Graham ou CLAHE | Éclairage inégal, lésions peu contrastées | runs `ben`, `clahe`, `none` : **[à compléter]** |
| Miroirs, rotations | Un fond d'œil n'a pas de sens privilégié pour ces lésions | `preprocessing/augmentation.png` |
| Zoom, luminosité | Appareils différents | idem |

Les images recadrées sont enregistrées une fois (`src.prepare`) puis lues par lots : la RAM reste faible.

## 4. Explicabilité

**Grad-CAM** (Selvaraju et al. 2017) est rapide et adapté aux CNN, mais sa carte est grossière. L'**occlusion** (Zeiler & Fergus 2014) mesure directement l'effet du masquage d'une zone, mais elle est lente et dépend de la taille du masque.

Une carte convaincante n'est pas forcément fidèle au modèle. `src.faithfulness` la teste : suppression et insertion de pixels (Petsiuk et al. 2018), comparaison au hasard, comparaison avec un modèle non entraîné (Adebayo et al. 2018).

- Si une méthode ne fait pas mieux que le hasard, il faut l'écrire.
- L'occlusion est légèrement avantagée : elle repose, comme le test, sur des modifications de l'image.
- Même fidèle, une carte montre où le modèle regarde, **pas** qu'une lésion s'y trouve.

Résultats : **[à compléter avec `faithfulness.csv`]**

## 5. Analyse des erreurs

`errors.csv` décrit 12 erreurs : stade réel, score, netteté, luminosité et pistes mesurables. Ajoutez votre lecture de chaque image (lésions visibles ? image ambiguë ? étiquette douteuse ?). **[à compléter]**

## 6. Limites

- **Données** : un seul jeu public (APTOS 2019, Inde). Rien ne garantit les mêmes résultats sur des patients marocains ou d'autres appareils.
- **Doublons et étiquettes** : `src.check_splits` les compte, ainsi que les paires à diagnostics contradictoires. **[à compléter]**
- **Patients** : APTOS ne donne pas d'identifiant patient. Les deux yeux d'une même personne peuvent se trouver dans deux ensembles, sans qu'on puisse le vérifier.
- **Résolution** : à 256 pixels, les microanévrismes du stade 1 peuvent disparaître.
- **Périmètre** : œdème maculaire et autres maladies non recherchés.
- **Contrôle qualité** : règles simples ; une photo orangée peut passer pour un fond d'œil.
- **Accord IA / médecin** : le médecin voit l'avis de l'IA avant de décider, l'accord est donc surestimé.
- **Sécurité** : prototype local, sans HTTPS ni chiffrement de la base. Un vrai déploiement exigerait la conformité à la loi marocaine 09-08.

## 7. Perspectives

1. Test externe sur un autre jeu (Messidor-2, IDRiD), sans réentraînement.
2. Résolution de 512 pixels ; perte ordinale pour les stades.
3. Vraie détection de lésions avec les annotations d'IDRiD.
4. Étude en aveugle avec un ophtalmologue marocain.
5. Réentraînement avec les corrections des médecins (`ia_vs_medecin.csv`), après accord éthique.

## Sources

- APTOS 2019 Blindness Detection, Kaggle
- He et al. 2016, *Deep Residual Learning* ; Huang et al. 2017, *DenseNet* ; Tan & Le 2019, *EfficientNet*
- Lin et al. 2017, *Focal Loss* ; Guo et al. 2017, *On Calibration of Modern Neural Networks*
- Selvaraju et al. 2017, *Grad-CAM* ; Zeiler & Fergus 2014 ; Petsiuk et al. 2018, *RISE* ; Adebayo et al. 2018, *Sanity Checks for Saliency Maps*
- Graham 2015, prétraitement, concours Kaggle Diabetic Retinopathy
- International Council of Ophthalmology 2017, *Guidelines for Diabetic Eye Care* (délais de contrôle : vérifiez le tableau dans le document original avant de le citer)
