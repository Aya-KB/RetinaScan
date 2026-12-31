# RetinaScan : dépistage de la rétinopathie diabétique par IA explicable (PFA)

Prototype complet : exploration des données, prétraitement, classification binaire (RD / normal) et par stades (0 à 4),
évaluation médicale, analyse d'erreurs, explicabilité (Grad-CAM + Occlusion), test de robustesse, API FastAPI et interface React.

> Outil de recherche. Ne remplace pas l'avis d'un ophtalmologue.

## Structure
```
data/aptos/            <- à remplir : train.csv + train_images/ (APTOS 2019, Kaggle)
src/config.py          chemins, graine (42), noms des stades
src/dataset.py         découpage 70/15/15 stratifié, prétraitement, augmentation       (R2, R3)
src/model.py           ResNet50 / EfficientNet-B0 / DenseNet121 (transfer learning)     (R4, R8, R9)
src/train.py           entraînement + gestion du déséquilibre (none/weighted/sampler/focal) (R10)
src/metrics.py         sensibilité, spécificité, AUC, F1, kappa quadratique              (R5)
src/explore.py         exploration du dataset                                           (R1)
src/check_splits.py    proportions, doublons entre ensembles, découpage sans fuite      (R2)
src/prepare.py         prétraitement une seule fois, rangé par ensemble et par stade    (R3)
src/show_preprocessing.py  images avant / après et exemples d'augmentation              (R3)
src/quality.py         netteté, luminosité, « est-ce bien un fond d'oeil ? »
src/evaluate.py        évaluation sur le TEST + 12 erreurs commentables                 (R5, R6)
src/compare.py         tableau comparatif des expériences                               (R9, R10)
src/explain.py         Grad-CAM vs Occlusion sur exemples bien/mal classés              (R7, R11)
src/faithfulness.py    fiabilité des explications : suppression, insertion, hasard      (R7, R11)
src/robustness.py      flou, obscurité, bruit, JPEG, faible contraste                   (R13)
src/check_bias.py      la taille d'image (donc l'appareil) suffit-elle à deviner ?     (R13)
api/main.py            API FastAPI (prédiction + explications)                          (R12)
api/accounts.py        modifier et supprimer un compte (patient, médecin, admin)
api/admin.py           espace admin : comptes, journal, sauvegarde et restauration
api/insight.py         règles lisibles : incertitude, priorité, macula, évolution, facteurs
api/smart.py           assistant, recherche, alertes, mesures, notifications
api/vault.py           chiffrement des sauvegardes (AES-256-GCM)
api/chat.py            conversations de l'assistant (patient et médecin)
api/smalltalk.py       politesse, résumé court, questions hors du domaine
api/corpus.py          fiches de l'assistant, avec leurs sources (fr, en, ar)
src/feedback.py        réentraînement à partir des corrections des médecins
api/followup.py        prochains contrôles
api/appointments.py    horaires du médecin et rendez-vous
frontend/              interface React (Vite)                                           (R12)
outputs/               résultats générés (graphiques, métriques, modèles)
notebooks/resultats.ipynb         résultats obtenus, avec leurs sorties (n'entraîne rien)
notebooks/kaggle_pipeline.ipynb   toutes les expériences, dans VS Code (ce PC ou serveur Kaggle)
docs/ANALYSE.md        justification des choix, réflexion, limites, sources
tests/                 tests automatiques (images synthétiques, sans APTOS)
```

## Résultats
569 images de test, jamais utilisées pour l'entraînement ni pour les choix (intervalles de confiance à 95 %) :

| Tâche | Modèle retenu | Résultat |
|---|---|---|
| Malade ou non | ResNet50 | sensibilité 94,6 % [91,7 ; 97,1], spécificité 100 % (292 sujets sains sur 292), AUC 0,999 |
| Stade 0 à 4 | EfficientNet-B0, focal loss | kappa quadratique 0,899 [0,864 ; 0,928], exactitude 82,6 % |

**À lire avec prudence** : la seule taille des images permet déjà de deviner la maladie (AUC 0,956), car les appareils diffèrent entre malades et
sujets sains. Le stade 3 n'est reconnu exactement que 10 fois sur 30. Détails : `docs/ANALYSE.md` et `notebooks/resultats.ipynb`.

## Installation
```powershell
# Windows PowerShell (macOS/Linux : source .venv/bin/activate)
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
```
GPU NVIDIA : installez d'abord PyTorch CUDA depuis https://pytorch.org, puis le reste.

## Données
Téléchargez APTOS 2019 (https://www.kaggle.com/c/aptos2019-blindness-detection) et placez :
`data/aptos/train.csv` et `data/aptos/train_images/*.png`.

## Pipeline
```bash
python -m src.explore                                                        # R1
python -m src.check_splits --regroup                                         # R2, AVANT le premier entraînement
python -m src.check_splits                                                   # vérifie le découpage obtenu
python -m src.prepare --size 256                                             # une seule fois : accélère la suite
python -m src.show_preprocessing                                             # R3
python -m src.train --task binary --arch efficientnet_b0 --imbalance none
python -m src.train --task binary --arch efficientnet_b0 --imbalance weighted
python -m src.train --task binary --arch resnet50 --imbalance weighted       # comparaison d'architectures
python -m src.train --task multiclass --arch efficientnet_b0 --imbalance none
python -m src.train --task multiclass --arch efficientnet_b0 --imbalance weighted
python -m src.train --task multiclass --arch efficientnet_b0 --imbalance sampler
python -m src.evaluate --run binary_efficientnet_b0_weighted_ben             # une fois par run
python -m src.compare
python -m src.explain --run binary_efficientnet_b0_weighted_ben --n 4
python -m src.faithfulness --run binary_efficientnet_b0_weighted_ben --n 50
python -m src.robustness --run binary_efficientnet_b0_weighted_ben
python -m src.check_bias --run binary_efficientnet_b0_weighted_ben
```
**Modèles déjà entraînés ?** N'utilisez pas `--regroup` (le script refuse) : lancez `check_splits` seul, puis relancez `evaluate`
pour obtenir les intervalles de confiance, la calibration et les résultats sans doublons, sans réentraîner.

### Notebook dans VS Code (sorties enregistrées)
Extensions *Python* et *Jupyter*, puis `pip install -r requirements-dev.txt`. Ouvrez `notebooks/kaggle_pipeline.ipynb`,
choisissez un noyau (en haut à droite), *Run All*, puis **Ctrl+S**.
- **Ce PC** : noyau `.venv`, données dans `data/aptos/`. Sans GPU, le mode rapide vérifie la chaîne, sans chiffres pour le rapport.
- **GPU Kaggle** : *Select Kernel > Existing Jupyter Server*, avec l'adresse du serveur Jupyter fournie par votre session Kaggle.

Chemins modifiables : `PFA_DATA_DIR`, `PFA_OUT_DIR`, `PFA_CACHE_DIR`.

Le nom d'un run est `{task}_{arch}_{imbalance}_{preprocess}` (dossier `outputs/runs/`).

## Application
Sous Windows, `.\demarrer.ps1` lance l'API et l'interface, puis ouvre le navigateur. À la main :
```bash
# terminal 1 (racine du projet, venv activé)
uvicorn api.main:app --port 8000
# terminal 2
cd frontend && npm install && npm run dev      # http://localhost:5173
```
Choisir les modèles servis : variables `PFA_BINARY_RUN` et `PFA_MULTICLASS_RUN` (nom du run), sinon celui qui a le meilleur score de validation.

### Mise en ligne (démonstration)
Le site est hébergé par Vercel. L'API reste sur ce PC, derrière un tunnel Cloudflare : Vercel ne peut héberger ni PyTorch à cette taille, ni une base SQLite.
```powershell
winget install --id Cloudflare.cloudflared      # une seule fois
.\mettre_en_ligne.ps1                           # la première fois, demande la connexion à Vercel
```
- L'adresse du tunnel change à chaque lancement : le script renvoie alors le site, et l'adresse Vercel reste la même.
- Le PC doit rester allumé, fenêtre ouverte. `Ctrl+C` coupe l'accès : le site s'affiche encore, mais ne répond plus.
- La base est séparée (`outputs/clinic_demo`) et vide au départ. Créez le compte administrateur dès la première mise en ligne : le premier visiteur qui le fait devient administrateur. **Ne pas y mettre de vrais patients.**
- Cloudflare met parfois plusieurs minutes à publier cette adresse : le script l'attend avant d'envoyer le site.
- `-SansVercel` ouvre seulement le tunnel.

## Fonctions de l'application
- **Interface** : rétine animée qui illustre les cinq stades, balayage pendant l'analyse, jauge du score, cartes d'explication.
  Les animations se coupent si le système demande moins de mouvement ; la police est incluse, sans connexion nécessaire.
- **Résultat de l'IA, puis avis du médecin** : le patient envoie une image et reçoit tout de suite le résultat, présenté comme une analyse automatique non vérifiée. S'il le veut, il demande la vérification ; l'examen entre alors dans la file du médecin, qui valide ou corrige. Un examen ajouté par le médecin reste masqué jusqu'à sa validation.
- **Archives** : un examen, ou un dossier qui contient des examens ou des mesures, n'est jamais supprimé : il est archivé avec ses images et peut être restauré (par le médecin, ou par l'admin pour un dossier).
- **Inscription du patient** : nom, année de naissance, diabète, adresse Gmail et mot de passe ; ces informations remplissent son profil. Il les corrige lui-même dans « Mon compte » ; le médecin les voit mais ne les modifie pas.
- **Numéro de dossier** : l'application l'attribue à l'inscription du patient (P-0001, P-0002…). Il apparaît sur les comptes rendus à la place de l'adresse Gmail.
- **Modifier et supprimer un compte** : chacun peut le faire dans « Mon compte » (mot de passe demandé pour supprimer). L'admin peut voir et supprimer les comptes, mais pas les ajouter ni les modifier ; il peut aussi remplacer un mot de passe oublié et restaurer un dossier archivé. Un compte sans trace médicale est effacé ; sinon l'accès est effacé, les comptes rendus signés gardent le nom du médecin et le dossier du patient est archivé. Le compte de l'admin ne peut pas être supprimé. Un médecin qui change de nom, de spécialité ou de numéro d'Ordre est à vérifier de nouveau.
- **Prudence** : décision vérifiée sous 8 orientations, score proche du seuil, image floue ou qui n'est pas un fond d'oeil.
- **Compte rendu détaillé** : conclusion, images, évolution, conduite à tenir, observations du médecin et signature. Le médecin enregistre sa signature et son cachet une seule fois (dessin ou photo, menu « Mon compte ») ; ils sont placés sur les comptes rendus qu'il a vérifiés, jamais sur un examen non vérifié. C'est une image, pas une signature électronique certifiée. Celui du médecin ajoute l'analyse détaillée (score, fiabilité, répartition par degré) ; celui du patient la remplace par une phrase simple si le résultat est peu fiable. À imprimer ou enregistrer en PDF.
- **Un seul espace connecté** : passer du patient au médecin ou à l'admin ferme la session et redemande une connexion.
- **Suivi des contrôles** : date proposée selon le degré validé (ICO 2017), patients en retard, rappel dans l'espace patient.
- **Rendez-vous** : le médecin fixe ses horaires et ses absences ; le patient demande un créneau libre (60 jours), réservé dès la demande ; le médecin confirme ou refuse avec un message. Notifications dans l'application et fichier d'agenda.
- **Mon dossier médical** : le patient lit et imprime sur une page ses informations, son suivi, l'état de ses yeux, ses examens, ses mesures et les avis du médecin.
- **Aide à la relecture** : examens classés par priorité avec les raisons, niveau d'incertitude, taches claires et sombres contournées et mesurées,
  doute sur la macula, comparaison avec l'examen précédent.
- **Données cliniques** : HbA1c, glycémie, tension et durée du diabète dans le temps, réunies avec le degré de l'image.
- **Alertes** : aggravation, degré élevé, HbA1c en hausse. Elles s'affichent dans l'application (ni SMS ni courriel).
- **Recherche en langage naturel** : « patients avec aggravation et sans rendez-vous ». Les critères compris sont toujours affichés.
- **Un seul assistant pour le patient et le médecin** : un bouton ouvre la même fenêtre dans les deux espaces. Conversations enregistrées, à chercher, épingler, renommer ou supprimer ;
  import par bouton, glisser-déposer ou coller ; question écrite ou dictée ; réponse à copier ou à écouter ; grand écran ; page « À propos ».
  Patient : résultat, Grad-CAM, comparaison, évolution, résumé et rapport PDF. Médecin : recherche dans les dossiers, sources cliniques, analyse d'une image.
  Les questions sont reconnues par des mots-clés, et les passages retrouvés affichent leur source.
- **Apprentissage des corrections** : export sans identité à l'adresse `/api/learning/export.zip` (médecin connecté), puis `python -m src.feedback --zip corrections.zip --run <run>` là où sont les images APTOS.
- **Mon compte** (trois espaces) : menu en haut à droite avec profil, paramètres (langue, mode sombre, assistant), changement de mot de passe et déconnexion.
- **Langues** : français, anglais ou arabe dans les trois espaces (patient, médecin, admin) ; darija dans l'espace patient (ailleurs, l'arabe la remplace). RetinaIA répond dans la langue de chaque message, quelle que soit celle de l'interface ; « réponds en anglais » redonne la dernière réponse dans cette langue (`api/language.py`). Ses fiches médicales n'existent pas en darija : elle les donne en arabe.
- **Voix** : question dictée (le navigateur envoie alors la voix à son service, après accord) et réponse lue par une voix installée sur l'appareil.
- **Mode clair ou sombre** dans les trois espaces.
- **Un patient, un médecin** : un médecin ne voit que les patients qui l'ont choisi (listes, recherche, alertes, statistiques, exports, archives). Le patient crée lui-même son compte, choisit son médecin et peut en changer. Le médecin n'ajoute pas de patient et ne touche ni à son identité ni à son mot de passe : un mot de passe oublié est remplacé par l'admin.
- **Accord du patient** : demandé à la première connexion, avant toute analyse, et retirable. « Vos données » explique leur usage et montre quels médecins ont ouvert le dossier.
- **Suivi du patient** : rappels, notifications, fichier d'agenda, mesures, évolution, comptes rendus.
- **Conversation simple** : l'assistant répond à « salut, ça va ? », raccourcit sa réponse (« résume-moi ça »), dit quand il n'a pas l'information et rappelle sa spécialité si la question est hors du domaine ;
- **Suivi de l'assistant** : chaque réponse peut recevoir « J'aime » ou « Je n'aime pas ». L'admin voit le nombre de conversations, de questions et d'avis par patient et par médecin, jamais leur contenu.
- **Historique des opérations** : qui a fait quoi et quand, filtrable par type de compte ou par personne.
- **Espace admin** : comptes des médecins et des patients, suivi des examens, version des modèles, notifications, journal,
  sauvegarde chiffrée par mot de passe et restauration. Un médecin n'est accepté que sur preuves : spécialité, numéro d'Ordre, lieu d'exercice, contact et justificatif (photo ou PDF), avec trois points à contrôler ; un refus est motivé et le demandeur lit le motif. L'application ne confirme pas elle-même le numéro auprès de l'Ordre. Il gère l'identité et les accès, jamais les données médicales. Connexion par identifiant (adresse Gmail) et mot de passe ; un ancien compte sans identifiant garde son nom pour se connecter. Chaque notification s'ouvre d'un clic sur la page concernée. Comptes médecin et administrateur séparés : chacun n'ouvre que son espace. Il n'y a qu'un seul administrateur : le premier compte créé. Il examine ensuite les demandes faites avec « Créer un compte » sur l'écran de connexion médecin ; la réponse s'affiche sur l'écran de connexion du navigateur qui a fait la demande. Seuls des totaux anonymes y figurent.

**Limites de ces aides** : ce sont des règles choisies pour le projet, sans validation clinique. L'application ne calcule pas de probabilité
personnelle d'aggravation : le projet n'a pas de données de suivi. L'œdème maculaire n'est pas diagnostiqué. La mesure des lésions n'a pas été comparée à des annotations d'experts : elle
confond parfois des cicatrices de laser avec des lésions et manque les microanévrismes. Les traductions sont à relire.

## Tests
```bash
pip install -r requirements-dev.txt
python -m pytest
```

## Choix de conception (à justifier avec VOS résultats dans le rapport)
- **Recadrage + redimensionnement** : supprime les bandes noires, uniformise les caméras.
- **Ben Graham / CLAHE** : renforce le contraste des lésions (comparez `--preprocess ben|clahe|none`).
- **Augmentation** : flips, rotation libre, zoom, luminosité (le fond d'œil n'a pas d'orientation).
- **Métriques** : sensibilité prioritaire (un malade raté coûte plus cher qu'une fausse alerte) ; seuil choisi sur la VALIDATION (sensibilité >= 95 %) ; QWK pour les stades (ordinal).
- **Test** : jamais utilisé pour l'entraînement, le choix du modèle ni du seuil.
- **Limites à discuter** : un seul dataset (pas de test externe), doublons possibles, déséquilibre des stades, qualité d'image variable, cartes XAI qualitatives (comparer Grad-CAM/Occlusion, ne pas sur-interpréter).

## Références à citer
APTOS 2019 (Kaggle) ; He et al. 2016 (ResNet) ; Tan & Le 2019 (EfficientNet) ; Huang et al. 2017 (DenseNet) ;
Selvaraju et al. 2017 (Grad-CAM) ; Zeiler & Fergus 2014 (occlusion) ; Graham 2015 (prétraitement Kaggle DR) ; PyTorch, torchvision, FastAPI, React.

## Auteurs
Projet de Aya-KB, à partir d'une première version réalisée avec Hiba (https://github.com/hiba-mkt/pfa-retinopathie).
