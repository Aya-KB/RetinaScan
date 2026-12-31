"""Conversation simple et limites de l'assistant : politesse, demande de résumé court, question hors du domaine, information absente.
Règles écrites, en français, anglais, arabe et darija : rien n'est inventé. Le texte affiché est dans l'interface (Replies.jsx)."""
import re

from api.corpus import FICHES
from api.smart import fold

rx = lambda s: re.compile(fold(s))      # fold() met en minuscules : écrire [^\w], jamais la classe en majuscule

# Politesse, dans l'ordre de priorité. Un message n'est « poli » que s'il ne contient rien d'autre.
POLITE = [(kind, rx(s)) for kind, s in [
    ("ai", r"^[^\w]*((c'est quoi|qu'est[- ]ce que? (c'est )?(que )?|what is|what's|que (veut|signifie) (dire )?|definition( de)?|explique[- ]moi) ?)?(l'|une |un |la |an )?(ia|intelligence artificielle|ai|artificial intelligence)[^\w]*$"
           r"|^[^\w]*((ما (هو|هي)|شنو (هو|هي)?|اشنو (هو|هي)?) ?)?(ال)?ذكاء (ال)?اصطناعي[^\w]*$"),
    ("bad", r"\b((ca|sa) (ne )?va (pas|mal)( bien| tres bien| du tout)?|(je )?(ne )?(me sens|vais|suis) (pas bien|tres mal|mal|triste|malade|fatiguee?|stressee?|inquiete?)|j'ai peur|not (good|well|fine)|i('m| am) (sad|sick|scared|worried)|i feel (bad|sick))\b"
            r"|لست بخير|انا (خائفة?|حزينة?|مريضة?)|ماشي بخير|ما ?لاباس(ش)?|خايفة?"),
    ("how", r"\b(comment (ca|sa) va|comment (vas[- ]tu|allez[- ]vous|tu vas|vous allez)|(tu vas|vous allez|ca va|sa va) bien (et (toi|vous)|\?)|(ca|sa) va( bien)?,? et (toi|vous)|(tu vas|vous allez) bien|et (toi|vous)|quoi de neuf"
            r"|how are (you|u)|how('s| is) it going|(and|what about) you|what's up|labas|la bas|kidayra?|ki dayra?|kif dayra?|cava|cv)\b|كيف (حالك|الحال)|كيفك|و ?(انت|نت)ي?(\s|$)|كيداير(ة)?|كي ?داير(ة)?|لاباس( عليك)?|واش لاباس"),
    ("good", r"\b((ca|sa|je|tout) (va|vais) (tres )?bien|(tres )?bien merci|i('m| am) (fine|good|ok)|(fine|good) thanks|hamdoullah|hamdullah|lhamdolilah)\b|الحمد لله|(انا )?بخير"),
    ("how", r"\b(ca|sa) va\b"),
    ("bye", r"\b(au revoir|a bientot|a plus|bye|goodbye|good night|bonne (nuit|soiree|journee)|see you|bslama|beslama)\b|مع السلامة|الى اللقاء|بسلامة|تصبح على خير"),
    ("who", r"\b((tu es|t'es|vous etes) (qui|quoi|ki)|qui (es[- ]tu|etes[- ]vous|tu es)|c'est qui toi|(quel est )?(ton|votre) nom|comment tu t'appelles?|presente[- ]toi|(tu es|es[- ]tu) (une ia|un robot|un humain|un medecin|humain)|(que|quoi) (peux[- ]tu|sais[- ]tu) faire|qu'est[- ]ce que tu (peux|sais) faire|qui (t'a|t'as|ta) (cree|fait|concu)|comment (ca|tu) (marche|marches|fonctionnes?)|tu (peux|sais) faire quoi"
            r"|(peux[- ]tu|tu peux) m'aider|aide[- ]moi|a quoi (tu sers|sers[- ]tu)|who are you|what('s| is) your name|what can you do|are you (a robot|human|an ai|a doctor)|(can you )?help me|chkoun nta|chkon nta)\b|من (انت|تكون)|ما اسمك|ماذا (يمكنك|تستطيع) ان تفعل|شكون (نت|انت)[اي]?|شنو (سميتك|كدير|تقدر دير)|ساعدني|عاوني"),
    ("thanks", r"\b(merci|je (te|vous) remercie|thanks?( you)?|thx|chokran|choukran|choukrane)\b|شكرا"),
    ("ok", r"^[^\w]*(ok(ay)?|d'accord|dac|compris|j'ai compris|c'est compris|parfait|super|tres bien|bien|genial|cool|great|perfect|got it|i see|wakha|واخا|حسنا|فهمت|مزيان|تمام)[^\w]*$"),
    ("ask", r"^[^\w]*(oui|non|pourquoi|comment|quoi|et alors|explique(z)?([- ]moi)?|c'est quoi( ca)?|dis[- ]moi|j'ai une question|yes|no|why|how|what|explain|i have a question|نعم|لا|لماذا|علاش|كيفاش|اه|عندي سؤال)[^\w]*$"),
    ("hello", r"\b(bonjour|bonsoir|salut|coucou|hello|hi|hey|salam|slm|salam alaykoum|salam aleykoum|good (morning|evening))\b|السلام( عليكم)?|سلام|مرحبا|اهلا|صباح الخير|مساء الخير"),
]]
FILLER = rx(r"\b(beaucoup|bien|bcp|a tous|tout le monde|mon ami|docteur|retina ?ia|assistant|merci|aujourd'hui|alors|et|very much|so much|a lot|3lik|3likom|alik|today|there|stp|svp|s'il (te|vous) plait|please|bezaf)\b|جزيلا|بزاف|ورحمة الله( وبركاته)?|و(?=\s|$)")
WHAT = rx(r"\b(c'est quoi|qu'est[- ]ce que? (c'est )?(que )?|what is|what's)\b|ما (هو|هي)|شنو (هو|هي)")      # « c'est quoi » ressemblerait à toute fiche de définition
GREETING = rx(r"^[^\w]*(bonjour|bonsoir|salut|coucou|hello|hi|hey|salam|slm|السلام عليكم|السلام|سلام|مرحبا)\b([^\w]*(ca va|cava|labas|لاباس)\b(?=[^\w]*[?!.,]))?[^\w]*")


def polite(q):
    """Type de politesse, ou None si le message contient une vraie question."""
    t, found = norm(q), None
    for kind, pattern in POLITE:
        t, n = pattern.subn(" ", t)
        found = found or (kind if n else None)
    return found if found and not re.search(r"\w", FILLER.sub(" ", t)) else None


def bare(q):
    """La question sans la salutation du début."""
    t = norm(q)
    return WHAT.sub(" ", GREETING.sub("", t)).strip() or t


# « Résume-moi ça », « plus court » : la réponse précédente, en bref
BRIEF = rx(r"^[^\w]*(?:(?:peux[- ]tu|tu peux|pouvez[- ]vous|stp|svp|can you|please|alors|et|ok)[^\w]+)*(?:"
           r"(?:(?:me|moi) )?(?:resum\w*|racourci\w*|raccourci\w*|simplifi\w*|summari[sz]e|summary|shorten|simplify)(?:[- ](?:moi|nous|me))?(?: (?:ca|sa|cela|ceci|tout ca|le tout|(?:la|ta|cette) (?:derniere )?reponse|ce texte|le texte|this|that|it|(?:the|your) answer))?(?: (?:en bref|en court|plus court|stp|svp|s'il (?:te|vous) plait|please|en (?:une|deux|1|2|quelques) (?:phrases?|mots?|lignes?)))*"
           r"|(?:(?:une?|la|en|fais|sois|plus|trop|encore|reponse|version|c'est|make it|be|too|a) )*(?:courte?s?|court|brefs?|breve|long(?:ue)?|short(?:er)?|brief|bref|concise?)(?: (?:reponse|answer|stp|svp|please|version))*"
           r"|en (?:une|deux|1|2|quelques) (?:phrases?|mots?|lignes?)|in (?:short|brief|one sentence)"
           r"|(?:desole[^\w]+)?(?:je (?:n'ai|ai) (?:pas|rien) compris|j'ai (?:pas|rien) compris|je (?:ne )?comprends? (?:pas|rien)|i (?:don't|do not|didn't) understand|ما ?فهمتش|لم افهم)(?: (?:ca|ta reponse|la reponse))?"
           r"|(?:لخص|اختصر|لخصي)\w*(?: (?:لي|ليا|هذا|ذلك|هاد الشي|الجواب))*|(?:باختصار|جواب قصير|قصير|قصر)(?: (?:ليا|من فضلك|عفاك))*"
           r")[^\w]*$")
SHORT = rx(r"\b(resum\w*|en bref|brievement|en court|courte?|en (une|deux|1|2|quelques) (phrases?|mots?|lignes?)|briefly|in short|short|summari[sz]e)\b|باختصار|لخص|اختصر")

# Écriture rapide des messages (« slt », « c koi », « mrc ») ramenée au français courant
SLANG = [(rx(a), b) for a, b in [(r"\bslt\b", "salut"), (r"\bbjr\b", "bonjour"), (r"\bbsr\b", "bonsoir"), (r"\bcc\b", "coucou"), (r"\b(mrc|mrci|mci|mersi)\b", "merci"), (r"\b(sava|cava|cv|sa va)\b", "ca va"), (r"\btu va\b", "tu vas"), (r"\b(t|te|tes) (?=(qui|ki|quoi|koi)\b)", "t'es "),
    (r"\b(koi|qoi|kwa)\b", "quoi"), (r"\b(c|cest|s'est|ces) (?=quoi|qui|grave|normal)", "c'est "), (r"\b(pk|pq|pkoi|prq)\b", "pourquoi"), (r"\b(cmt|cmnt|coment)\b", "comment"), (r"\b(wach|wesh) (?=labas)", ""), (r"\bbcp\b", "beaucoup"),
    # darija en lettres latines : les mots utiles à la recherche
    (r"\b(a?chno|chnou|chnu|chnowa|chnahiya|chnahowa)( (hiya|howa|huwa|hia))?\b", "c'est quoi"), (r"\b(kifach|kifash)\b", "comment"), (r"\b(3lach|3lash)\b", "pourquoi"), (r"\b(l?3in(ia|iya|ya|i|in|iyya)?|l?3aynin)\b", "yeux"),
    (r"\bl?ma?rd\b", "maladie"), (r"\b(l?dwa|l?3ilaj)\b", "traitement"), (r"\b(n|t|k)?7mi\b", "proteger"), (r"\b(l|t)?tbib\b", "medecin"), (r"\b(l|s)?(sokar|soukar|sokkar|skar)\b", "sucre diabete"), (r"\b(dyali|dyawli)\b", "dyali"), (r"\bl?a3rad\b", "symptomes"), (r"\bkhatira?\b", "grave"), (r"\b(m?dabab|mdebbeb|mdbab)\b", "flou"), (r"\b(kan|n)ch(ou|o)f\b", "vois"), (r"\b(smitk|smitek)\b", "ton nom"), (r"\b(wach|wash|kayna?|dyal|had|hadchi) (?!labas)", "")]]


def norm(q):
    t = " ".join(fold(q).split())
    for a, b in SLANG:
        t = a.sub(b, t)
    return t


# Domaine. CORE : l'œil et le diabète. WIDE : mots médicaux ou de l'application, qui ne suffisent pas seuls (« risque de pluie »).
CORE = rx(r"\b(retin\w*|oeil|yeux|ocul\w*|ophta\w*|ophtha\w*|vues?|vision|visuel\w*|vois|voit|aveugle|cecite|flou\w*|macula\w*|oedeme|exsudat\w*|vitre\w*|diabet\w*|glyc\w*|hba1c|hemoglobine|insuline|fenofibrate|anti-?vegf|laser|grad[- ]?cam|occlusion|retinascan"
          r"|eyes?|eyesight|sight|blind\w*|blurr?\w*|floaters?|insulin|sokar|soukar|3in\w*)\b|عين|عيون|شبكي|بصر|رؤية|النظر|نشوف|الشوف|عمى|سكر|ليزر|وذمة|الفينوفيبرات")
WIDE = rx(r"\b(taches?|vaisseau\w*|hemorragi\w*|sucre|tension|pression|cholesterol|tabac|fumer|sport|aliment\w*|mang\w+|regime|enceinte|grossesse|maladies?|symptom\w*|signes?|stades?|degres?|grades?|graves?|gravite|sever\w*|legere?|moderee?|proliferante?"
          r"|aggrav\w*|empir\w*|amelior\w*|evolu\w*|risques?|facteurs?|heredit\w*|genetique|preven\w*|proteg\w*|depist\w*|controles?|suivi|consult\w*|urgen\w*|trait\w*|soign\w*|guer\w*|injections?|operation|chirurgie|medecins?|docteur|medicaments?|examens?|resultats?|diagnostic\w*|analys\w*|images?|photos?"
          r"|ia|modeles?|incertitude|calibr\w*|seuils?|scores?|prevalence|intervalles?|surveillance|application|patients?|dossiers?|donnees|rendez-vous|confidential\w*"
          r"|spots?|flashes|sugar|blood|smok\w*|pregnan\w*|disease|stages?|severe|mild|moderate|signs?|treat\w*|cure\w*|surgery|screen\w*|check\w*|doctors?|results?|exams?|appointments?|ai|model|app|monitoring|follow-?up|limits?|limites?|risk|food|diet|exercise|tbib)\b"
          r"|ضغط|حمل|حامل|مرض|اعراض|مراحل|درج|خطر|عوامل|وقاية|حماية|نحمي|علاج|يعالج|حقن|جراحة|طبيب|فحص|فحوص|موعد|نتيج|تحليل|صورة|بقعة|وعائ|تدخين|تغذية|نموذج|الذكاء|التطبيق|مستعجل|طوارئ|دوا|انتشار|فواصل|فترات|متابعة|مراقبة|مريض|مرضى|بيانات")
OTHER = rx(r"\b(grippe|rhume|covid\w*|cancer|dos|ventre|genou|dents?|mal de tete|asthme|flu|cold|toothache|football|foot|match|film|musique|recette|symptomes? de (la )?grossesse|siecle|cuisine|meteo|bourse|voiture|telephone|capitale|president|poeme|blague|devoirs?|maths?|python|traduis|translate|weather|recipe|movie|capital|joke|poem)\b|عاصمة|طقس|وصفة|كرة|فيلم|زكام|سرطان|نكتة|رئيس")
ABSENT = rx(r"\b(glaucome|glaucoma|cataractes?|dmla|myop\w*|presbyt\w*|astigmat\w*|conjonctivite|lentilles?|lunettes?|gouttes?|secs?|contact lens\w*|glasses|eye drops?|prix|tarifs?|cout\w*|coute\w*|rembours\w*|assurance|price|cost\w*|insurance|conduire|driv\w+|ramadan|jeuner|le jeune|fasting|coeur|cardiaque|reins?|foie|pieds?|heart|kidneys?|feet|mes donnees|quoi (le |du )?diabete[^\w]*$|my data|confidential\w*|vie privee|privacy)\b|المياه البيضاء|المياه الزرقاء|الجلالة|عدسات|نظارات|نظاظر|قطرة|ثمن|سعر|تكلفة|بشحال|رمضان|صيام|سياقة")


EXPERT = rx(r"grad[- ]?cam|occlusion|fenofibrate|prevalence|calibr")      # sujets des fiches réservées au médecin


# Mots de liaison et de question : ils ne disent rien du sujet
EMPTY = set(fold("""avec avoir ayant autre autres aussi alors apres avant bien besoin cette cela celui chaque chez combien comment comme contre depuis dites dois doit donc donne donner elle elles encore entre etre explique expliquer
    expliquez faire fais fait faut frequence important information leur leurs lors mais meme moins montre notre nous parle parler parlez pendant peut peux peuvent plus pour pourquoi pouvez puis quand quel quelle quelles quels quoi savoir sans selon sera
    serait sont sous suis souvent toujours tous tout toute toutes tres trop veux veut vers votre vous voulez resume resumer resumez moi bref court courte normal vrai dire definition svp salut bonjour merci question questions
    aller vais joue role existe existent possible vraiment normalement
    about after also been before could does from give have more should tell that their them there these they this what when where which will with would your explain please know mean
    كاين كاينة كيف كيفاش ماذا لماذا علاش شنو شنوا واش هل متى فوقاش هذا هذه هاد هادي التي الذي اللي ديال ديالي ديالك على عند عندي يمكن يجب خاصني اشرح ليا بين حسب""").split())
PREFIX = re.compile("^(?:وال|بال|لل|فال|كال|ال|و|ب|ل|ف|ك)(?=.{3})")


def _stem(w):
    return PREFIX.sub("", w)[:4] if "\u0600" <= w[0] <= "\u06ff" else w[:5]


def _words(t):
    return {w for w in re.findall(r"[^\W\d_]{4,}", t) if w not in EMPTY}


VOCAB = {_stem(w) for f in FICHES for w in _words(fold(" ".join([*f["fr"], *f["en"], *f["ar"], f["q"]])))}


# « C'est quoi … » : seuls ces termes ont une définition dans les fiches. Sinon on le dit, au lieu de montrer une fiche voisine.
DEFINED = rx(r"\b(retin\w*|maladies?|stades?|degres?|grades?|gravite|symptom\w*|signes?|facteurs?|risques|hba1c|hemoglobine|oedeme|macula\w*|depist\w*|preven\w*|trait\w*|laser|anti-?vegf|injections?|retinascan|application|app"
             r"|exsudat\w*|incertitude|seuils?|limites?|tension|modeles?|disease|stages?|symptoms|signs|risk factors?|edema|screening|treatments?|limits?|uncertainty|threshold)\b|شبكي|مرض|مراحل|درج|اعراض|عوامل|وذمة|وقاية|علاج|ليزر|فحص|التطبيق|تطبيق|السكر التراكمي|عتبة|حدود")


def limit(q, role="doctor"):
    """« off » : hors du domaine ; « unknown » : dans le domaine, mais aucune fiche n'en parle ; None : on peut chercher."""
    t = norm(q)
    core = CORE.search(t)
    if ABSENT.search(t) or (role == "patient" and EXPERT.search(t)):
        return "unknown"
    if OTHER.search(t) or not (core or WIDE.search(t)):
        return "off"
    if WHAT.search(t) and len(re.findall(r"\w+", bare(q))) <= 3 and not DEFINED.search(t) and not EXPERT.search(t):
        return "unknown"
    words = _words(t)
    strange = [w for w in words if _stem(w) not in VOCAB and not WIDE.fullmatch(w)]      # mots dont aucune fiche ne parle
    if core:
        return "unknown" if len(strange) * 2 > len(words) else None
    return "off" if strange else None
