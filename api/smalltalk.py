"""Conversation simple et limites de l'assistant : politesse, demande de résumé court, question hors du domaine, information absente.
Règles écrites, en français, anglais, arabe et darija : rien n'est inventé. Le texte affiché est dans l'interface (Replies.jsx)."""
import re

from api.smart import fold

rx = lambda s: re.compile(fold(s))      # fold() met en minuscules : écrire [^\w], jamais la classe en majuscule

# Politesse, dans l'ordre de priorité. Un message n'est « poli » que s'il ne contient rien d'autre.
POLITE = [(kind, rx(s)) for kind, s in [
    ("bad", r"\b((ca|sa) (ne )?va (pas|mal)( bien| tres bien| du tout)?|(je )?(ne )?(me sens|vais|suis) (pas bien|tres mal|mal|triste|malade|fatiguee?|stressee?|inquiete?)|j'ai peur|not (good|well|fine)|i('m| am) (sad|sick|scared|worried)|i feel (bad|sick))\b"
            r"|لست بخير|انا (خائفة?|حزينة?|مريضة?)|ماشي بخير|ما ?لاباس(ش)?|خايفة?"),
    ("how", r"\b(comment (ca|sa) va|comment (vas[- ]tu|allez[- ]vous|tu vas|vous allez)|(tu vas|vous allez|ca va|sa va) bien (et (toi|vous)|\?)|(ca|sa) va( bien)?,? et (toi|vous)|(tu vas|vous allez) bien|et (toi|vous)|quoi de neuf"
            r"|how are (you|u)|how('s| is) it going|(and|what about) you|what's up|labas|la bas|kidayra?|ki dayra?|kif dayra?|cava|cv)\b|كيف (حالك|الحال)|كيفك|و ?(انت|نت)ي?(\s|$)|كيداير(ة)?|كي ?داير(ة)?|لاباس( عليك)?|واش لاباس"),
    ("good", r"\b((ca|sa|je|tout) (va|vais) (tres )?bien|(tres )?bien merci|i('m| am) (fine|good|ok)|(fine|good) thanks|hamdoullah|hamdullah|lhamdolilah)\b|الحمد لله|(انا )?بخير"),
    ("how", r"\b(ca|sa) va\b"),
    ("bye", r"\b(au revoir|a bientot|a plus|bye|goodbye|good night|bonne (nuit|soiree|journee)|see you|bslama|beslama)\b|مع السلامة|الى اللقاء|بسلامة|تصبح على خير"),
    ("who", r"\b((tu es|t'es|vous etes) (qui|quoi)|qui (es[- ]tu|etes[- ]vous|tu es)|c'est qui toi|(quel est )?(ton|votre) nom|comment tu t'appelles?|presente[- ]toi|(tu es|es[- ]tu) (une ia|un robot|un humain|un medecin|humain)|(que|quoi) (peux[- ]tu|sais[- ]tu) faire|qu'est[- ]ce que tu (peux|sais) faire|tu (peux|sais) faire quoi"
            r"|(peux[- ]tu|tu peux) m'aider|aide[- ]moi|a quoi (tu sers|sers[- ]tu)|who are you|what('s| is) your name|what can you do|are you (a robot|human|an ai|a doctor)|(can you )?help me|chkoun nta|chkon nta)\b|من (انت|تكون)|ما اسمك|ماذا (يمكنك|تستطيع) ان تفعل|شكون (نت|انت)[اي]?|شنو (سميتك|كدير|تقدر دير)|ساعدني|عاوني"),
    ("thanks", r"\b(merci|je (te|vous) remercie|thanks?( you)?|thx|chokran|choukran|choukrane)\b|شكرا"),
    ("ok", r"^[^\w]*(ok(ay)?|d'accord|dac|compris|j'ai compris|c'est compris|parfait|super|tres bien|bien|genial|cool|great|perfect|got it|i see|wakha|واخا|حسنا|فهمت|مزيان|تمام)[^\w]*$"),
    ("ask", r"^[^\w]*(oui|non|pourquoi|comment|quoi|et alors|explique(z)?([- ]moi)?|dis[- ]moi|j'ai une question|yes|no|why|how|what|explain|i have a question|نعم|لا|لماذا|علاش|كيفاش|اه|عندي سؤال)[^\w]*$"),
    ("hello", r"\b(bonjour|bonsoir|salut|coucou|hello|hi|hey|salam|slm|salam alaykoum|salam aleykoum|good (morning|evening))\b|السلام( عليكم)?|سلام|مرحبا|اهلا|صباح الخير|مساء الخير"),
]]
FILLER = rx(r"\b(beaucoup|bien|bcp|a tous|tout le monde|mon ami|docteur|retina ?ia|assistant|merci|aujourd'hui|alors|et|very much|so much|a lot|3lik|3likom|alik|today|there|stp|svp|s'il (te|vous) plait|please|bezaf)\b|جزيلا|بزاف|ورحمة الله( وبركاته)?|و(?=\s|$)")
GREETING = rx(r"^[^\w]*(bonjour|bonsoir|salut|coucou|hello|hi|hey|salam|slm|السلام عليكم|السلام|سلام|مرحبا)\b([^\w]*(ca va|cava|labas|لاباس)\b(?=[^\w]*[?!.,]))?[^\w]*")


def polite(q):
    """Type de politesse, ou None si le message contient une vraie question."""
    t, found = " ".join(fold(q).split()), None
    for kind, pattern in POLITE:
        t, n = pattern.subn(" ", t)
        found = found or (kind if n else None)
    return found if found and not re.search(r"\w", FILLER.sub(" ", t)) else None


def bare(q):
    """La question sans la salutation du début."""
    return GREETING.sub("", fold(q)) or fold(q)


# « Résume-moi ça », « plus court » : la réponse précédente, en bref
BRIEF = rx(r"^[^\w]*(?:(?:peux[- ]tu|tu peux|pouvez[- ]vous|stp|svp|can you|please|alors|et|ok)[^\w]+)*(?:"
           r"(?:(?:me|moi) )?(?:resum\w*|racourci\w*|raccourci\w*|simplifi\w*|summari[sz]e|summary|shorten|simplify)(?:[- ](?:moi|nous|me))?(?: (?:ca|sa|cela|ceci|tout ca|le tout|(?:la|ta|cette) (?:derniere )?reponse|ce texte|le texte|this|that|it|(?:the|your) answer))?(?: (?:en bref|en court|plus court|stp|svp|s'il (?:te|vous) plait|please|en (?:une|deux|1|2|quelques) (?:phrases?|mots?|lignes?)))*"
           r"|(?:(?:une?|la|en|fais|sois|plus|trop|encore|reponse|version|c'est|make it|be|too|a) )*(?:courte?s?|court|brefs?|breve|long(?:ue)?|short(?:er)?|brief|bref|concise?)(?: (?:reponse|answer|stp|svp|please|version))*"
           r"|en (?:une|deux|1|2|quelques) (?:phrases?|mots?|lignes?)|in (?:short|brief|one sentence)"
           r"|(?:desole[^\w]+)?(?:je (?:n'ai|ai) (?:pas|rien) compris|j'ai (?:pas|rien) compris|je (?:ne )?comprends? (?:pas|rien)|i (?:don't|do not|didn't) understand|ما ?فهمتش|لم افهم)(?: (?:ca|ta reponse|la reponse))?"
           r"|(?:لخص|اختصر|لخصي)\w*(?: (?:لي|ليا|هذا|ذلك|هاد الشي|الجواب))*|(?:باختصار|جواب قصير|قصير|قصر)(?: (?:ليا|من فضلك|عفاك))*"
           r")[^\w]*$")
SHORT = rx(r"\b(resum\w*|en bref|brievement|en court|courte?|en (une|deux|1|2|quelques) (phrases?|mots?|lignes?)|briefly|in short|short|summari[sz]e)\b|باختصار|لخص|اختصر")

# Domaine : œil, diabète, examens, application. « ABSENT » : sujets proches dont aucune fiche ne parle.
DOMAIN = rx(r"\b(retin\w*|oeil|yeux|ocul\w*|oculaire|ophta\w*|ophtha\w*|vues?|vision|visuel\w*|voir|vois|voit|aveugle|cecite|flou\w*|taches?|macula\w*|oedeme|vaisseau\w*|exsudat\w*|hemorragi\w*|vitre\w*"
            r"|diabet\w*|glyc\w*|hba1c|hemoglobine|sucre|insuline|tension|pression|cholesterol|fenofibrate|tabac|fumer|sport|aliment\w*|mang\w+|regime|enceinte|grossesse"
            r"|maladies?|symptom\w*|signes?|stades?|degres?|grades?|graves?|gravite|sever\w*|legere?|moderee?|proliferante?|aggrav\w*|empir\w*|amelior\w*|evolu\w*|risques?|facteurs?|heredit\w*|genetique|preven\w*|proteg\w*|depist\w*|controles?|suivi|consult\w*|urgen\w*"
            r"|trait\w*|soign\w*|guer\w*|laser|injections?|operation|chirurgie|anti-?vegf|medecins?|docteur|medicaments?|examens?|resultats?|diagnostic\w*|analys\w*|images?|photos?"
            r"|ia|modeles?|grad[- ]?cam|occlusion|incertitude|calibr\w*|seuils?|scores?|prevalence|intervalles?|surveillance|retinascan|application|patients?|dossiers?|donnees|rendez-vous|confidential\w*"
            r"|eyes?|sight|see|blind\w*|blur\w*|spots?|floaters?|flashes|sugar|insulin|blood|smok\w*|pregnan\w*|disease|stages?|severe|mild|moderate|signs?|treat\w*|cure\w*|surgery|screen\w*|check\w*|doctors?|results?|exams?|appointments?|ai|model|app|monitoring|follow-?up|limits?|limites?|risk|food|diet|exercise"
            r"|3in\w*|sokar|soukar|tbib)\b|عين|عيون|عيني|شبكي|بصر|رؤية|نظر|نشوف|عمى|سكر|سكّر|ضغط|حمل|حامل|مرض|اعراض|مراحل|درج|خطر|عوامل|وقاية|حماية|نحمي|علاج|يعالج|ليزر|حقن|جراحة|طبيب|فحص|فحوص|فحوصات|موعد|نتيج|تحليل|صورة|وذمة|بقعة|وعائ|تدخين|تغذية|نموذج|الذكاء|التطبيق|مستعجل|طوارئ|كنحمي|دوا|الفينوفيبرات|انتشار|فواصل|فترات|متابعة|مراقبة|مريض|مرضى|بيانات|retinascan|hba1c|grad-cam")
OTHER = rx(r"\b(grippe|rhume|covid\w*|cancer|dos|ventre|genou|dents?|mal de tete|asthme|flu|cold|toothache|football|foot|match|film|musique|recette|cuisine|meteo|bourse|voiture|telephone|capitale|president|poeme|blague|devoirs?|maths?|python|traduis|translate|weather|recipe|movie|capital|joke|poem)\b|عاصمة|طقس|وصفة|كرة|فيلم|زكام|سرطان|نكتة|رئيس")
ABSENT = rx(r"\b(glaucome|glaucoma|cataractes?|dmla|myop\w*|presbyt\w*|astigmat\w*|conjonctivite|lentilles?|lunettes?|gouttes?|secs?|contact lens\w*|glasses|eye drops?|prix|tarifs?|cout\w*|coute\w*|rembours\w*|assurance|price|cost\w*|insurance|conduire|driv\w+|ramadan|jeuner|le jeune|fasting|coeur|cardiaque|reins?|foie|pieds?|heart|kidneys?|feet|mes donnees|my data|confidential\w*|vie privee|privacy)\b|المياه البيضاء|المياه الزرقاء|الجلالة|عدسات|نظارات|نظاظر|قطرة|ثمن|سعر|تكلفة|بشحال|رمضان|صيام|سياقة")


EXPERT = rx(r"grad[- ]?cam|occlusion|fenofibrate|prevalence|calibr")      # sujets des fiches réservées au médecin


def limit(q, role="doctor"):
    """« off » : hors du domaine ; « unknown » : dans le domaine, mais aucune fiche n'en parle ; None : on peut chercher."""
    t = fold(q)
    if ABSENT.search(t) or (role == "patient" and EXPERT.search(t)):
        return "unknown"
    return "off" if OTHER.search(t) or not DOMAIN.search(t) else None
