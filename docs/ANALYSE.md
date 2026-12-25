# Choix, métriques et analyse critique

Texte de base pour le rapport. Les chiffres viennent de l'entraînement complet sur Kaggle (Tesla T4, 256 × 256, 15 époques au plus, graine 42) et du test : 569 images jamais utilisées pour entraîner ni pour choisir. Tableaux et figures : `notebooks/resultats.ipynb`.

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

### Résultat binaire (malade ou non)

ResNet50 a été retenu pour son AUC de validation (0,9996). Les cinq modèles binaires vont de 0,9989 à 0,9996 : l'écart est trop faible pour conclure qu'une architecture est meilleure.

| Test | Valeur | Intervalle à 95 % |
|---|---|---|
| Sensibilité | 94,6 % (262 malades sur 277) | 91,7 à 97,1 % |
| Spécificité | 100 % (292 sains sur 292) | voir la remarque |
| AUC | 0,999 | 0,997 à 1,000 |
| F1 | 0,972 | 0,957 à 0,986 |

Remarque : le bootstrap donne « 100 à 100 % » pour la spécificité, car il ne peut pas créer d'erreur absente de l'échantillon. L'intervalle de Wilson, plus honnête ici, va de 98,7 à 100 %.

| Stade réel | Images | Malades détectés |
|---|---|---|
| 1, légère | 52 | 80,8 % |
| 2, modérée | 150 | 96,7 % |
| 3, sévère | 30 | 100 % |
| 4, proliférante | 45 | 100 % |

Aucun cas grave n'est raté dans ce test, mais les effectifs sont petits.

**Calibration** : les scores sont déjà fiables (ECE de 0,015 avant correction, 0,014 après).

### Discussion du seuil

La règle fixée avant de voir le test donne un seuil de **0,89**, donc plus sévère que 0,5. Sur le test :

| Seuil | Malades ratés | Sains alertés | Sensibilité | Spécificité |
|---|---|---|---|---|
| 0,89 (validation) | 15 | 0 | 94,6 % | 100 % |
| 0,5 | 6 | 2 | 97,8 % | 99,3 % |

Pour un dépistage, 0,5 semble préférable : 9 malades de moins sont ratés, pour 2 fausses alertes. Mais changer le seuil **après** avoir vu le test reviendrait à régler le modèle sur le test. Le résultat officiel reste donc celui de 0,89. La leçon : « le plus haut seuil gardant 95 % » est une mauvaise règle quand le modèle dépasse déjà largement 95 %. Une prochaine étude devrait fixer une règle plus prudente, puis la vérifier sur de nouvelles données.

**Double lecture.** L'application affiche « À vérifier » quand le modèle binaire et le modèle de stades se contredisent. Au seuil de 0,89, cela signale 9 des 15 malades ratés, avec 3 sujets sains à revérifier : 97,8 % des malades sont alors détectés ou signalés, et 99,0 % des sujets sains ne sont pas signalés. Cette mesure a été faite après coup, elle est à confirmer.

### Résultat par stades

Une seule chose change ici : la gestion du déséquilibre (EfficientNet-B0).

| Méthode | Kappa validation | Kappa test | F1 macro test | Exactitude test |
|---|---|---|---|---|
| **Focal loss (retenue)** | 0,901 | 0,899 [0,864 ; 0,928] | 0,662 | 82,6 % |
| Aucune | 0,894 | 0,893 | 0,671 | 84,2 % |
| Échantillonnage | 0,892 | 0,888 | 0,638 | 80,0 % |
| Poids de classe | 0,890 | 0,857 | 0,633 | 79,1 % |

Part des images de chaque stade reconnues exactement :

| Méthode | 0 | 1 | 2 | 3 | 4 |
|---|---|---|---|---|---|
| Focal loss | 0,99 | 0,63 | 0,73 | 0,33 | 0,62 |
| Aucune | 0,99 | 0,60 | 0,82 | 0,27 | 0,60 |
| Échantillonnage | 0,99 | 0,69 | 0,61 | 0,40 | 0,56 |
| Poids de classe | 0,98 | 0,79 | 0,57 | 0,47 | 0,49 |

- Aucune méthode ne gagne partout. Les poids aident les stades 1 et 3, mais dégradent les stades 2 et 4.
- Les intervalles se recouvrent : la focal loss n'est pas démontrée meilleure que l'absence de correction.
- **Le stade 3 est le point faible** : 10 images sur 30 reconnues. Les 20 autres sont classées en stade 2 (13) ou 4 (7), jamais en stade 0 ou 1.
- Le degré affiché est donc une aide au tri, pas un diagnostic.

## 3. Prétraitement

| Étape | Raison | Preuve à montrer |
|---|---|---|
| Recadrage, 256 × 256 | Bandes noires et tailles variables | `preprocessing/before_after.png` |
| Ben Graham ou CLAHE | Éclairage inégal, lésions peu contrastées | DenseNet121, AUC de validation : `ben` 0,9992, `clahe` 0,9991, `none` 0,9989 |
| Miroirs, rotations | Un fond d'œil n'a pas de sens privilégié pour ces lésions | `preprocessing/augmentation.png` |
| Zoom, luminosité | Appareils différents | idem |

**Le gain du prétraitement n'est pas démontré** : l'écart entre les trois versions est négligeable, et sur le test la sensibilité est même un peu plus haute sans prétraitement (94,6 % contre 93,5 % avec Ben Graham). Ben Graham est conservé parce que c'était le choix prévu, pas parce qu'il est prouvé meilleur.

Les images recadrées sont enregistrées une fois (`src.prepare`) puis lues par lots : la RAM reste faible.

## 4. Explicabilité

**Grad-CAM** (Selvaraju et al. 2017) est rapide et adapté aux CNN, mais sa carte est grossière. L'**occlusion** (Zeiler & Fergus 2014) mesure directement l'effet du masquage d'une zone, mais elle est lente et dépend de la taille du masque.

Une carte convaincante n'est pas forcément fidèle au modèle. `src.faithfulness` la teste : suppression et insertion de pixels (Petsiuk et al. 2018), comparaison au hasard, comparaison avec un modèle non entraîné (Adebayo et al. 2018).

- Si une méthode ne fait pas mieux que le hasard, il faut l'écrire.
- L'occlusion est légèrement avantagée : elle repose, comme le test, sur des modifications de l'image.
- Même fidèle, une carte montre où le modèle regarde, **pas** qu'une lésion s'y trouve.

Résultats sur 50 malades détectés :

| Méthode | Suppression (bas = mieux) | Insertion (haut = mieux) | Mieux que le hasard (suppression / insertion) |
|---|---|---|---|
| Grad-CAM | 0,654 | 0,959 | 100 % / 98 % des images |
| Occlusion | 0,693 | 0,959 | 100 % / 96 % des images |
| Hasard | 0,946 | 0,949 | |

- Les deux méthodes désignent des zones qui comptent vraiment pour le modèle. L'insertion les sépare peu du hasard (0,959 contre 0,949) : c'est surtout la suppression qui le montre.
- **Contrôle avec un modèle non entraîné : non concluant.** Aucune corrélation n'a pu être calculée (valeur NaN). Il ne faut donc pas écrire que ce contrôle est réussi.
- Grad-CAM et occlusion s'accordent assez bien sur les exemples bien classés (corrélation de 0,56 à 0,76) et beaucoup moins sur certaines erreurs (de 0,13 à 0,72).

## 5. Analyse des erreurs

Les 15 erreurs du test sont toutes des malades ratés : 10 au stade 1 et 5 au stade 2. Voici les 12 affichées dans `errors.png`.

**Cette lecture n'est pas celle d'un ophtalmologue** : elle décrit ce qui se voit sur l'image et doit être relue par un médecin.

| Image | Stade | Score | Lecture | Signalée « À vérifier » |
|---|---|---|---|---|
| 025a169a0bb0 | 2 | 0,002 | Taches rouges visibles près d'un vaisseau et sous le disque : vraie erreur du modèle | oui (stade 4) |
| 7ae69d22075a | 1 | 0,005 | Aucune lésion évidente : très petite, ou étiquette douteuse | non |
| eed4afc8ec83 | 1 | 0,013 | Aucune lésion évidente : même remarque | non |
| 25dc1b41ed9c | 2 | 0,185 | Image grisâtre, zone anormale à côté du disque | non |
| 3b73a3a4a734 | 1 | 0,238 | Signes très discrets | non |
| f9aa35187bf3 | 2 | 0,422 | Modèle hésitant | oui |
| 4e0656629d02 | 1 | 0,517 | Image sombre, avec reflets sur le bord | non |
| c102db7634d8 | 1 | 0,702 | Rejetée par le seuil de 0,89 | oui |
| 8bbd7835e9aa | 1 | 0,735 | Rejetée par le seuil de 0,89 | non |
| 3de8ad4151e1 | 1 | 0,783 | Rejetée par le seuil de 0,89 | oui |
| ae8472f8d310 | 1 | 0,829 | Proche du seuil | oui |
| 70f5caf5f305 | 2 | 0,859 | Taches pâles visibles, proche du seuil ; la décision change selon l'orientation (5 sur 8 d'accord) | oui |

Trois causes ressortent : un seuil trop sévère (9 des 15 malades ratés ont un score d'au moins 0,5), des signes de stade 1 très petits à 256 pixels, et quelques vraies erreurs. L'image 025a169a0bb0 est la plus instructive : le modèle est sûr de lui et se trompe, mais le second modèle le contredit.

## 6. Robustesse

| Image dégradée | Sensibilité | Spécificité | AUC |
|---|---|---|---|
| Originale | 94,6 % | 100 % | 0,999 |
| Flou léger | 93,5 % | 99,7 % | 0,998 |
| Flou fort | 76,2 % | 99,7 % | 0,973 |
| Sombre | 89,5 % | 100 % | 0,997 |
| Très sombre | 74,4 % | 100 % | 0,987 |
| Bruit | 70,4 % | 100 % | 0,984 |
| Contraste faible | 87,4 % | 100 % | 0,995 |
| **JPEG très compressé (qualité 10)** | 99,6 % | **5,5 %** | 0,657 |

- Flou, obscurité et bruit font **rater des malades** : l'application avertit donc quand l'image est floue ou sombre.
- Une forte compression JPEG fait l'inverse : presque tous les sujets sains sont déclarés malades. Il ne faut pas analyser une photo reçue par une messagerie qui compresse les images.

## 7. Biais de l'appareil photo

C'est la limite la plus importante du projet. Dans APTOS, la taille du fichier révèle l'appareil, et les appareils n'ont pas photographié les mêmes patients :

| Taille | Images | Part de malades |
|---|---|---|
| 1050 × 1050 | 974 | 7,5 % |
| 2416 × 1736 | 638 | 95,1 % |
| 2588 × 1958 | 533 | 56,7 % |
| 3216 × 2136 | 410 | 99,5 % |
| 2048 × 1536 | 351 | 0 % |

Un classifieur qui ne voit **que la largeur et la hauteur**, jamais l'image, atteint déjà une AUC de **0,956** sur le test (`src.check_bias`). Une partie du score de 0,999 pourrait donc venir de l'appareil et non des lésions.

À taille égale, où ce raccourci n'aide plus, l'AUC du modèle reste de **0,995** : il reconnaît donc bien autre chose que la taille. Mais pour les images 1050 × 1050, la sensibilité tombe à **66,7 %** (12 malades sur 18), contre 94,7 % en 2588 × 1958 (36 sur 38). Les stades ne l'expliquent pas : le stade 1 représente 5 malades sur 18 dans ce groupe, contre 32 sur 90 en 2416 × 1736, où la sensibilité est de 95,6 %. C'est le signe attendu d'un biais d'appareil (le modèle rate plus de malades là où l'appareil est « associé » aux sujets sains), même si 18 malades est un petit effectif.

Conclusion : les scores globaux sont probablement optimistes pour un nouvel hôpital. Seul un test externe peut le dire.

## 8. Limites

- **Biais d'appareil** : voir la partie 7.
- **Données** : un seul jeu public (APTOS 2019, Inde). Rien ne garantit les mêmes résultats sur des patients marocains ou d'autres appareils.
- **Doublons et étiquettes** : 134 paires de copies exactes et 61 paires ressemblantes, dont **45 paires avec deux diagnostics différents** : les étiquettes ne sont donc pas toujours fiables. Après regroupement, aucune image de test n'a de double dans les autres ensembles. La recherche par ressemblance groupe aussi des yeux différents, sans conséquence sur les scores.
- **Patients** : APTOS ne donne pas d'identifiant patient. Les deux yeux d'une même personne peuvent se trouver dans deux ensembles, sans qu'on puisse le vérifier.
- **Résolution** : à 256 pixels, les microanévrismes du stade 1 peuvent disparaître.
- **Périmètre** : œdème maculaire et autres maladies non recherchés.
- **Contrôle qualité** : règles simples ; une photo orangée peut passer pour un fond d'œil, et 4 % des vrais fonds d'œil sont signalés à tort (l'analyse n'est pas bloquée).
- **Accord IA / médecin** : le médecin voit l'avis de l'IA avant de décider, l'accord est donc surestimé.
- **Sécurité** : prototype local, sans HTTPS ni chiffrement de la base. Un vrai déploiement exigerait la conformité à la loi marocaine 09-08.

## 9. Perspectives

1. Avant tout, test externe sur un autre jeu (Messidor-2, IDRiD), sans réentraînement.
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
