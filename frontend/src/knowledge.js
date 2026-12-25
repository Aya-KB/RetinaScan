// Base de connaissances du chatbot : réponses rédigées à l'avance (pas d'IA générative).
// Le chatbot retrouve la fiche la plus proche de la question ; il ne peut pas répondre hors de ces sujets.
export const norm = (s) =>
  s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[’']/g, " ").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();

const STOP = new Set("le la les de des du un une et en a au aux que qui quel quelle quels quelles est sont ce cette ces pour par sur dans avec sans ou je tu il on nous vous mon ma mes ton ta tes se sa son ses y qu c d l s n m t es ai suis puis peut peux".split(" "));

const DEGREES = [
  "aucune lésion de rétinopathie n'est visible pour le modèle.",
  "stade léger : quelques microanévrismes (très petites dilatations des petits vaisseaux), sans autre lésion marquée.",
  "stade modéré : lésions plus nombreuses (microanévrismes, hémorragies, parfois exsudats), sans atteindre les critères de sévérité.",
  "stade sévère : hémorragies nombreuses dans toute la rétine ; le risque d'évolution vers le stade proliférant est élevé.",
  "stade proliférant : apparition de nouveaux vaisseaux fragiles qui peuvent saigner et provoquer un décollement de rétine ; c'est le stade le plus grave.",
];
const NAMES = ["Pas de rétinopathie", "Légère", "Modérée", "Sévère", "Proliférante"];

export const ENTRIES = [
  {
    id: "definition", title: "Qu'est-ce que la rétinopathie diabétique ?",
    keys: ["qu est ce que la retinopathie", "c est quoi la retinopathie", "definition", "definir", "expliquer la retinopathie", "retinopathie diabetique expliquee", "maladie des yeux"],
    text: "La rétinopathie diabétique est une complication du diabète qui touche la rétine, le tissu sensible à la lumière situé au fond de l'œil.\n\nQuand la glycémie reste élevée pendant des années, elle abîme les petits vaisseaux de la rétine : ils peuvent laisser fuir du sang ou du liquide, se boucher, ou être remplacés par de nouveaux vaisseaux fragiles.\n\nAu début, elle ne provoque souvent aucun symptôme, ce qui explique l'importance du dépistage. Non traitée, elle peut entraîner une baisse importante de la vision, voire la cécité.",
    next: ["stades", "risque", "suivi"],
  },
  {
    id: "stades", title: "Quels sont les stades de la maladie ?",
    keys: ["stades", "degres", "echelle", "classification", "niveaux", "gravite", "combien de stades", "les stades"],
    text: "Cette application utilise l'échelle internationale en cinq degrés :\n• 0 : pas de rétinopathie\n• 1 : légère\n• 2 : modérée\n• 3 : sévère\n• 4 : proliférante\n\nPlus le degré est élevé, plus les lésions sont nombreuses et plus le risque pour la vision est important. Seul un ophtalmologue peut établir le stade avec certitude.",
    next: ["leger_modere", "severe", "resultat"],
  },
  {
    id: "leger_modere", title: "Quelle est la différence entre le stade léger et modéré ?",
    keys: ["difference", "leger", "modere", "stade leger", "stade modere", "entre le stade leger et modere", "leger et modere"],
    text: "• Stade léger : on ne trouve en général que de très petites dilatations des vaisseaux, les microanévrismes. La vision est normale et le risque à court terme est faible.\n• Stade modéré : les lésions sont plus nombreuses. En plus des microanévrismes, on voit des hémorragies rétiniennes, parfois des exsudats (dépôts jaunes) ou d'autres anomalies, sans atteindre les critères du stade sévère.\n\nLe suivi est donc plus rapproché et l'avis d'un ophtalmologue plus important au stade modéré. La distinction se fait sur l'examen du fond d'œil par un spécialiste. Pour information, notre modèle distingue mal les cas légers : il n'en détecte qu'environ la moitié dans notre évaluation.",
    next: ["stades", "suivi", "lesions_types"],
  },
  {
    id: "severe", title: "Que signifient les stades sévère et proliférant ?",
    keys: ["severe", "proliferante", "proliferant", "neovaisseaux", "stade 3", "stade 4", "degre 3", "degre 4", "le plus grave"],
    text: "• Stade sévère : de nombreuses hémorragies et anomalies vasculaires sont présentes dans toute la rétine. Le risque d'évolution vers le stade proliférant à court terme est élevé.\n• Stade proliférant : de nouveaux vaisseaux fragiles se forment (néovascularisation). Ils peuvent saigner dans l'œil et provoquer un décollement de rétine.\n\nCes stades nécessitent une prise en charge spécialisée rapide : traitement au laser, injections dans l'œil ou parfois chirurgie, décidés par l'ophtalmologue.",
    next: ["traitements", "suivi", "symptomes"],
  },
  {
    id: "risque", title: "Quels sont les facteurs de risque ?",
    keys: ["facteurs de risque", "facteur de risque", "facteurs", "risque", "qui est a risque", "causes", "cause", "pourquoi ai je", "predispose"],
    text: "Les principaux facteurs de risque sont :\n• la durée du diabète (le risque augmente avec les années) ;\n• une glycémie mal contrôlée (HbA1c élevée) ;\n• l'hypertension artérielle ;\n• un taux élevé de cholestérol ou de triglycérides ;\n• le tabagisme ;\n• une atteinte rénale (néphropathie diabétique) ;\n• la grossesse, qui demande une surveillance plus rapprochée.\n\nLe diabète de type 1 comme de type 2 peut être concerné. Contrôler les facteurs modifiables (glycémie, tension, lipides, tabac) réduit nettement le risque.",
    next: ["prevention", "grossesse", "suivi"],
  },
  {
    id: "suivi", title: "Pourquoi un suivi ophtalmologique est-il important ?",
    keys: ["suivi", "suivi ophtalmologique", "important", "pourquoi surveiller", "depistage regulier", "ophtalmologue", "frequence", "combien de fois", "a quelle frequence", "pourquoi consulter", "controle"],
    text: "Parce que la rétinopathie diabétique évolue longtemps sans symptôme : on peut avoir une bonne vision alors que des lésions sont déjà présentes.\n\nUn suivi régulier permet :\n• de détecter la maladie tôt, quand elle est la plus facile à stabiliser ;\n• de traiter à temps (laser, injections, chirurgie) pour limiter le risque de perte de vision grave ;\n• d'ajuster la prise en charge du diabète et de la tension.\n\nEn général, un examen du fond d'œil est recommandé au moins une fois par an chez les personnes diabétiques, parfois plus souvent selon l'avis du médecin. Le rythme exact est décidé par votre médecin.",
    next: ["depistage", "prevention", "symptomes"],
  },
  {
    id: "prevention", title: "Comment prévenir les complications ?",
    keys: ["prevenir", "prevention", "complications", "eviter", "ralentir", "comment eviter", "mode de vie", "alimentation", "sport", "protéger", "proteger", "limiter"],
    text: "On ne peut pas toujours éviter la rétinopathie, mais on peut réduire fortement le risque et retarder son évolution :\n• équilibrer la glycémie, avec un objectif d'HbA1c fixé avec votre médecin ;\n• contrôler la tension artérielle et le cholestérol ;\n• arrêter le tabac ;\n• avoir une activité physique régulière et une alimentation équilibrée ;\n• prendre régulièrement les traitements prescrits ;\n• faire contrôler les yeux régulièrement, même sans symptôme ;\n• consulter vite en cas de changement de la vision.\n\nCes conseils sont généraux : votre médecin les adapte à votre situation.",
    next: ["risque", "suivi", "hba1c"],
  },
  {
    id: "symptomes", title: "Quels sont les symptômes ?",
    keys: ["symptomes", "symptome", "signes", "vision floue", "mouches volantes", "je vois", "voir flou", "comment savoir", "reconnaitre"],
    text: "Au début, il n'y a le plus souvent aucun symptôme. Plus tard, on peut observer :\n• une vision floue ou qui varie d'un jour à l'autre ;\n• des « mouches volantes » ou taches sombres qui flottent ;\n• des zones sombres ou manquantes dans le champ visuel ;\n• une difficulté à voir la nuit ou des couleurs ternes.\n\nUne baisse brutale de la vision, un voile ou rideau noir, des éclairs lumineux ou une douleur oculaire intense sont des urgences : consultez immédiatement.",
    next: ["suivi", "traitements", "oedeme"],
  },
  {
    id: "traitements", title: "Quels sont les traitements ?",
    keys: ["traitement", "traitements", "traiter", "laser", "injection", "injections", "chirurgie", "soigner", "soin", "operation", "anti vegf"],
    text: "Le traitement dépend du stade et de l'atteinte de la macula :\n• d'abord, un bon contrôle du diabète, de la tension et du cholestérol ;\n• une simple surveillance aux stades précoces ;\n• le laser (photocoagulation) pour limiter l'évolution aux stades avancés ;\n• des injections dans l'œil (anti-VEGF ou corticoïdes), notamment en cas d'œdème maculaire ;\n• la chirurgie (vitrectomie) dans les formes compliquées, par exemple en cas d'hémorragie dans l'œil.\n\nLe choix est fait par l'ophtalmologue après examen.",
    next: ["oedeme", "guerison", "suivi"],
  },
  {
    id: "guerison", title: "La rétinopathie diabétique peut-elle guérir ?",
    keys: ["guerir", "guerison", "reversible", "inverser", "disparait", "disparaitre", "on peut en guerir", "revenir"],
    text: "Aux stades précoces, un bon équilibre du diabète et de la tension peut stabiliser la maladie, et parfois les lésions légères régressent. En revanche, les dégâts déjà installés à des stades avancés ne sont pas toujours réversibles.\n\nL'objectif des traitements est surtout de stopper ou de ralentir l'évolution et de protéger la vision. D'où l'intérêt d'un dépistage précoce.",
    next: ["traitements", "prevention", "suivi"],
  },
  {
    id: "oedeme", title: "Qu'est-ce que l'œdème maculaire ?",
    keys: ["oedeme", "macula", "maculaire", "oedeme maculaire", "centre de la retine"],
    text: "La macula est la zone centrale de la rétine, qui permet de lire et de reconnaître les visages. L'œdème maculaire est un gonflement de cette zone causé par des vaisseaux qui laissent fuir du liquide.\n\nIl peut survenir à n'importe quel stade de la rétinopathie et reste une cause fréquente de baisse de vision chez les personnes diabétiques. Il se traite, notamment par injections dans l'œil ou par laser, et nécessite un examen spécialisé.",
    next: ["traitements", "symptomes", "suivi"],
  },
  {
    id: "depistage", title: "Comment se déroule le dépistage ?",
    keys: ["depistage", "depister", "examen", "fond d oeil", "retinographie", "photo", "comment se deroule", "dilatation", "ca fait mal", "douloureux"],
    text: "Le dépistage repose sur l'examen du fond d'œil. Le plus courant est la rétinographie : une photographie de la rétine, rapide et indolore, parfois après une dilatation des pupilles par des gouttes. Les images sont ensuite lues par un ophtalmologue ou analysées par des outils d'aide comme cette application, dont les résultats restent à valider par un médecin.\n\nEn cas d'anomalie, un examen complet chez l'ophtalmologue est proposé.",
    next: ["suivi", "app_fiable", "stades"],
  },
  {
    id: "lesions_types", title: "Que sont les microanévrismes, hémorragies et exsudats ?",
    keys: ["exsudats", "exsudat", "hemorragies", "hemorragie", "microanevrismes", "microanevrisme", "types de lesions", "quelles lesions", "lesions", "taches jaunes", "taches rouges"],
    text: "Ce sont les lésions typiques de la rétinopathie diabétique :\n• les microanévrismes : de minuscules renflements rouges sur les petits vaisseaux, souvent les premiers signes ;\n• les hémorragies rétiniennes : des saignements, sous forme de points ou de plaques rouges ;\n• les exsudats : des dépôts jaunâtres de graisses qui ont fui des vaisseaux ;\n• les nouveaux vaisseaux : fragiles, ils apparaissent au stade proliférant.\n\nSeul un spécialiste peut les identifier avec certitude sur l'examen du fond d'œil.",
    next: ["app_lesions", "stades", "leger_modere"],
  },
  {
    id: "grossesse", title: "Et pendant la grossesse ?",
    keys: ["grossesse", "enceinte", "enceintes", "bebe", "enfant a naitre"],
    text: "La grossesse peut aggraver une rétinopathie diabétique existante. Les femmes diabétiques qui prévoient une grossesse, ou qui sont enceintes, doivent faire contrôler leurs yeux avant ou au début de la grossesse, puis être surveillées plus souvent, selon l'avis de leur ophtalmologue et de leur diabétologue.",
    next: ["risque", "suivi", "prevention"],
  },
  {
    id: "hba1c", title: "Qu'est-ce que l'HbA1c ?",
    keys: ["hba1c", "hemoglobine glyquee", "glycemie", "taux de sucre", "sucre dans le sang", "diabete equilibre"],
    text: "L'HbA1c (hémoglobine glyquée) reflète la glycémie moyenne des deux à trois derniers mois. Elle sert à juger de l'équilibre du diabète : plus elle reste élevée, plus le risque de complications, dont la rétinopathie, augmente.\n\nL'objectif de HbA1c est fixé individuellement par le médecin selon votre âge, votre type de diabète et votre état de santé.",
    next: ["prevention", "risque", "suivi"],
  },
  // --- Questions sur l'application ---
  {
    id: "app_quoi", title: "À quoi sert cette application ?",
    keys: ["cette application", "cet outil", "a quoi sert", "application", "logiciel", "que fait", "comment ca marche", "comment fonctionne", "prototype"],
    text: "C'est un prototype d'aide au dépistage de la rétinopathie diabétique à partir d'une photo du fond d'œil. Deux modèles d'intelligence artificielle y travaillent :\n• un modèle qui détecte la présence d'une rétinopathie ;\n• un modèle qui estime le degré de gravité (0 à 4).\n\nL'application montre aussi où le modèle regarde (cartes Grad-CAM et Occlusion). L'espace médecin permet de conserver les examens par patient, de valider ou corriger les résultats et d'ajouter des commentaires.\n\nC'est un outil de recherche : il ne pose pas de diagnostic et ne remplace pas un ophtalmologue.",
    next: ["app_fiable", "app_score", "app_cartes"],
  },
  {
    id: "app_score", title: "Que signifie le score affiché ?",
    keys: ["score", "probabilite", "seuil", "pourcentage", "100", "que signifie le score", "pourquoi 100"],
    text: "Le score est la confiance du modèle de détection (de 0 à 100 %). Si le score dépasse le seuil de décision, l'application indique « signes de rétinopathie détectés ».\n\nAttention : ce n'est pas un risque réel calibré. Un score de 100 % ne veut pas dire que la maladie est certaine. Le seuil a été réglé sur un jeu de validation ; le mode expert permet de le modifier, mais seuls les réglages de référence ont été évalués.",
    next: ["app_fiable", "app_cartes", "resultat"],
  },
  {
    id: "app_cartes", title: "Comment lire les cartes Grad-CAM et Occlusion ?",
    keys: ["grad cam", "gradcam", "carte", "cartes", "occlusion", "zone chaude", "heatmap", "carte de chaleur", "ou le modele regarde", "explication", "explicabilite", "couleur"],
    text: "Ces cartes colorent les zones de l'image qui ont le plus influencé la décision du modèle : du bleu (peu d'influence) au rouge (forte influence).\n• Grad-CAM utilise les calculs internes du réseau ; il est rapide mais peu précis.\n• Occlusion masque des zones tour à tour et mesure l'effet sur le score.\n\nElles montrent ce qui influence le modèle, pas une preuve de lésion : les zones chaudes ne tombent pas toujours sur des lésions visibles. Vérifiez toujours l'image elle-même.",
    next: ["app_lesions", "app_fiable", "lesions_types"],
  },
  {
    id: "app_lesions", title: "Comment sont localisées les zones suspectes ?",
    keys: ["localisation", "localise", "localisees", "localiser", "detectees", "detecte", "detection", "detecter", "zones d attention", "zone suspecte", "zones suspectes", "candidats", "detection des lesions", "detecter les lesions", "ou sont les lesions"],
    text: "L'onglet « Lésions » propose deux choses différentes :\n• Les zones d'attention (cadres A1, A2…) : ce sont les régions les plus influentes pour le modèle (issues de Grad-CAM). Elles indiquent où il regarde, pas ce qu'il y voit.\n• Les candidats expérimentaux (cercles jaunes et cyan) : des taches claires ou sombres repérées par un traitement d'image classique. Cette méthode n'est pas validée : elle peut marquer des vaisseaux ou manquer de vraies lésions.\n\nIl ne s'agit donc pas d'une détection de lésions validée ; celle-ci demanderait un modèle entraîné sur des images annotées lésion par lésion.",
    next: ["lesions_types", "app_cartes", "app_fiable"],
  },
  {
    id: "app_fiable", title: "Peut-on se fier à l'IA ? Remplace-t-elle un médecin ?",
    keys: ["fiable", "fiabilite", "remplace", "remplacer", "confiance", "precision", "erreur", "erreurs", "limites", "limite", "se tromper", "medecin", "diagnostic", "sur de soi"],
    text: "Non, elle ne remplace pas un médecin. C'est une aide au tri et à la décision, qui doit être validée par un ophtalmologue.\n\nLimites connues de nos modèles :\n• ils détectent surtout bien les stades modérés à proliférants ; les cas légers (stade 1) sont les moins bien repérés (environ 8 sur 10 sur notre jeu de test) ;\n• le degré exact est moins fiable que la détection, surtout pour le stade 3 ;\n• leur performance chute sur les images floues, bruitées ou très compressées ;\n• ils ont été entraînés et testés sur un seul jeu de données (APTOS 2019), sans validation clinique ;\n• deux modèles peuvent se contredire : l'application le signale.",
    next: ["app_score", "app_priorite", "app_cartes"],
  },
  {
    id: "app_priorite", title: "Que signifient les niveaux de priorité ?",
    keys: ["priorite", "priorites", "triage", "urgent", "a surveiller", "routine", "a consulter", "a verifier", "tri"],
    text: "Les niveaux de priorité aident à classer les patients selon le degré estimé :\n• Routine (degré 0) ; • À surveiller (1) ; • À consulter (2) ; • Prioritaire (3) ; • Urgent (4) ;\n• À vérifier : les deux modèles ne concordent pas.\n\nC'est une aide au tri de démonstration, pas une règle clinique validée : la décision revient toujours au médecin.",
    next: ["app_fiable", "stades", "resultat"],
  },
  {
    id: "resultat", title: "Que signifie le résultat affiché ?",
    keys: ["mon resultat", "ce resultat", "resultat affiche", "que signifie le resultat", "mon degre", "ce degre", "mon score", "interpreter", "que veut dire mon", "analyse actuelle", "le resultat"],
    text: (ctx) => {
      if (!ctx) return "Aucune analyse n'est affichée pour le moment. Analysez une image (onglet « Analyse rapide ») ou ouvrez un examen dans l'espace médecin, puis reposez-moi la question.";
      const lines = [`Résultat affiché : ${ctx.detected ? "des signes de rétinopathie sont détectés" : "aucun signe de rétinopathie n'est détecté"} (score ${Math.round(ctx.score * 100)} %).`];
      if (ctx.idx == null) lines.push("Le degré de gravité n'est pas disponible.");
      else if (ctx.discordant) lines.push(`Les deux modèles ne concordent pas (détection « ${ctx.detected ? "malade" : "sain"} », stade estimé « ${NAMES[ctx.idx]} ») : le degré n'est pas déterminé et un avis spécialisé est nécessaire.`);
      else lines.push(`Degré estimé : ${ctx.idx} / 4 (${NAMES[ctx.idx]}), fiabilité du stade ${ctx.conf}. Cela correspond à : ${DEGREES[ctx.idx]}`);
      if (ctx.reviewed) lines.push(`Ce résultat a été ${ctx.reviewed} par un médecin.`);
      lines.push("Ce résultat est une aide à la décision : il doit être confirmé par un ophtalmologue.");
      return lines.join("\n\n");
    },
    next: ["stades", "app_fiable", "suivi"],
  },
];

const EMERGENCY = /(perte (soudaine|brutale|subite) de (la )?(vue|vision)|baisse (soudaine|brutale|subite) de (la )?(vue|vision)|je ne vois plus|rideau|voile noir|eclairs?|flash(s)? lumineux|douleur (forte |intense )?(a|dans|de) (l )?oeil|oeil rouge et douloureux)/;

export const SUGGESTED = [
  "Qu'est-ce que la rétinopathie diabétique ?",
  "Quelle est la différence entre le stade léger et modéré ?",
  "Quels sont les facteurs de risque ?",
  "Pourquoi un suivi ophtalmologique est-il important ?",
  "Comment prévenir les complications ?",
  "Que signifie le résultat affiché ?",
];

const prepared = ENTRIES.map((e) => ({ ...e, nkeys: e.keys.map(norm), ntitle: norm(e.title).split(" ").filter((w) => !STOP.has(w)) }));

function scoreOf(q, tokens, e) {
  const padded = ` ${q} `;
  let s = 0;
  for (const k of e.nkeys) if (padded.includes(` ${k} `)) s += k.split(" ").length * 2;
  for (const w of tokens) if (e.ntitle.includes(w)) s += 1;
  return s;
}

const link = (ids) => ids.map((id) => ENTRIES.find((e) => e.id === id)).filter(Boolean).map((e) => ({ id: e.id, title: e.title }));

export function reply(question, ctx = null) {
  const q = norm(question);
  if (!q) return { text: "Posez-moi une question sur la rétinopathie diabétique ou sur l'application.", suggestions: link(["definition", "stades", "app_quoi"]) };
  if (EMERGENCY.test(q)) {
    return { urgent: true, text: "Une baisse brutale de la vision, un voile ou rideau noir, des éclairs lumineux ou une douleur oculaire intense peuvent être une urgence. Consultez immédiatement un service d'urgences ophtalmologiques ou les urgences les plus proches. Je ne peux pas évaluer une situation d'urgence.", suggestions: [] };
  }
  if (/^(bonjour|salut|bonsoir|coucou|hello)\b/.test(q) || /^(merci|ok merci|super merci)\b/.test(q)) {
    return { text: /merci/.test(q) ? "Avec plaisir. N'hésitez pas si vous avez d'autres questions." : "Bonjour ! Je peux répondre à des questions générales sur la rétinopathie diabétique et sur l'utilisation de cette application. Par quoi voulez-vous commencer ?", suggestions: link(["definition", "stades", "app_quoi"]) };
  }
  const tokens = q.split(" ").filter((w) => !STOP.has(w) && w.length > 2);
  const ranked = prepared.map((e) => ({ e, s: scoreOf(q, tokens, e) })).sort((a, b) => b.s - a.s);
  let best = ranked[0];
  if (best.s < 2) {
    if (q.includes("retinopathie")) best = { e: prepared.find((x) => x.id === "definition"), s: 2 };
    else return { text: "Je n'ai pas de réponse précise à cette question. Je peux parler de la rétinopathie diabétique (définition, stades, facteurs de risque, suivi, prévention, traitements) et du fonctionnement de l'application. Pour toute question médicale personnelle, consultez un professionnel de santé.", suggestions: link(["definition", "stades", "risque", "app_quoi"]), unknown: true };
  }
  const e = best.e;
  return { id: e.id, text: typeof e.text === "function" ? e.text(ctx) : e.text, suggestions: link(e.next) };
}
