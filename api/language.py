"""Langue d'un message : français, anglais, arabe ou darija (écrite en arabe ou en lettres latines). L'assistant répond dans la langue de la question,
quelle que soit celle de l'interface. Un message trop court pour décider (« ok », « HbA1c ») garde la langue de la conversation."""
import re

from api.smart import fold

rx = lambda s: re.compile(fold(s))
words = lambda s: set(fold(s).split())

KNOWN = {
    "fr": words("""le les un une des du de est et que quoi koi qui comment pourquoi quand quel quelle quels quelles mon ma mes je tu vous nous moi toi suis sont avec sans pour dans sur au aux ce cette ca il elle ils pas plus bonjour bonsoir salut coucou slt bjr
        merci mrc oui non peut peux dois faut fait faire est-ce explique resume montre compare-moi oeil yeux rein vue maladie traitement stade stades degre resultat resultats dossier examen examens medecin docteur retinopathie retine diabete risque risques aveugle
        analyse capitale envoyer proteger sucre taches rendez contrôle superieure"""),
    "en": words("""the is are was what how why when where which who can could do does did my your i i'm you we it its of to and with without for not no yes hello hi hey thanks thank please good morning evening bye eye eyes retina retinal retinopathy diabetic
        disease treatment stage blind blindness result explain compare summarize summarise show doctor risk should have has get will protect cure cured record last sugar spots blurry pressure high above about capital weather english stages symptoms signs treatments risks dangerous"""),
    "ma": words("""chno chnou chnu chnowa achno ach wach wash kifach kifash kifach 3lach 3lash fo9ach dyal dyali dyalk dyalek ana nta nti bghit bghyt khas khasni khassni 3ndi 3andi labas bezaf bzaf chokran choukran choukrane hamdoullah lhamdolilah hiya howa huwa kayn kayna
        mzyan safi wakha daba tbib mrd lmrd lmard 3inia 3ini 3inin 3iniya 3inya sokar soukar natija chkoun chkon kidayra kidayr chhal ch7al lia liya smitk smitek bslama beslama kanchouf kanchof nchouf 3afak 3afek had hadchi maghrib dwa lmaghrib kif"""),
}
# Langues que l'assistant reconnaît sans savoir y répondre : il le dit, au lieu de répondre à côté
OTHERS = [words(s) for s in ("hola que es como cual ojo ojos gracias buenos dias esta estas puedo tengo mi mis enfermedad retinopatia diabetica el los las por una tratamiento", "ich ist wie der das und nicht hallo danke mein meine augen krankheit guten eine diabetische",
                             "ciao grazie che cosa sono occhi malattia della retinopatia diabetica buongiorno mio miei", "ola obrigado obrigada voce nao sao olhos doenca minha meu retinopatia diabetica", "merhaba nasilsin nedir goz gozum tesekkurler hastalik")]
SCRIPT = re.compile("[\u0400-\u04ff\u0590-\u05ff\u0900-\u097f\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]")
ARABIC = re.compile("[\u0600-\u06ff]")
DARIJA = rx(r"\b(شنو|شنوا|اشنو|واش|كيفاش|علاش|فوقاش|ليا|بغيت|خاصني|خاص|كاين|كاينة|هاد|هادي|هادشي|نتا|نتي|لاباس|بزاف|مزيان|دابا|اللي|عينيا|عفاك|شكون|واخا|الدوسي|رونديفو|تصويرة|بشحال|شحال|كيداير|كيدايرة|كنشوف|تزادت|سميتك|فين|هضر|جاوبني)\b|ديال|ما ?بقيتش|\bكن(شوف|حس)")
CLASSIC = rx(r"\b(ما (هو|هي|هذا|هذه)|ماذا|لماذا|هل|كيف|متى|التي|الذي|يجب|اريد|ارجو|من فضلك|ليس|نتيجتي|ملفي|حالتي)\b")
MIXED = re.compile(r"\b[a-z]+[379][a-z]+\b")      # « k7el », « sa7a » : darija écrite en lettres latines


def detect(text, default="fr"):
    """fr, en, ar, ma, ou « other » pour une langue que l'assistant ne parle pas."""
    t = fold(text)
    if SCRIPT.search(text):
        return "other"
    if ARABIC.search(text):
        if DARIJA.search(t):
            return "ma"
        return "ar" if CLASSIC.search(t) or default != "ma" else "ma"
    found = re.findall(r"[a-z0-9]+(?:'m)?", t)
    score = {k: sum(w in v for w in found) for k, v in KNOWN.items()}
    score["ma"] += len(MIXED.findall(t))
    if score["ma"] and score["ma"] >= max(score["fr"], score["en"]):
        return "ma"
    best = max(score["fr"], score["en"])
    if max(sum(w in o for w in found) for o in OTHERS) > best:
        return "other"
    return default if score["fr"] == score["en"] else "fr" if score["fr"] > score["en"] else "en"


# « Réponds en anglais », « translate to Arabic », « بالدارجة » : la dernière réponse est redonnée dans cette langue
NAMES = [(k, rx(s)) for k, s in [
    ("ma", r"\b(darija|marocain)\b|(بال|ال)?دارجة|بالمغربية"), ("fr", r"\b(francais|french|fransais)\b|(بال|ال)?فرنسية"), ("en", r"\b(anglais|english)\b|(بال|ال)?(انجليزية|انكليزية)"), ("ar", r"\b(arabe|arabic)\b|(بال|ال)?عربية"),
    ("other", r"\b(espagnol|spanish|allemand|german|italien|italian|portugais|portuguese|turc|turkish|chinois|chinese|russe|russian|tamazight|amazigh|berbere)\b|(بال|ال)?(امازيغية|اسبانية)")]]
AROUND = words("""en in into to vers le la l les reponds repond repondre repondez reponse parle parles parler parlez traduis traduit traduire traduisez traduction moi me ca cela ce texte derniere dernier explique expliquer dis redis ecris translate answer reply speak say write
    it this that please stp svp s'il te plait peux tu pouvez vous est que can you could do the last ok et and now maintenant again encore جاوب جاوبني اجب اجبني ترجم ترجمها ترجمه ترجملي تكلم هضر اكتب اشرح لي ليا من فضلك عفاك هذا هل يمكنك ان""")
LIST = rx(r"\b(quelles?|combien de|which|what|how many) (autres? |other )?(langues?|languages?)\b|\b(langues?|languages?)\b.*\b(parl\w*|compren\w*|speak|understand|suppor\w*)|\b(parl\w*|speak)\b.*\b(langues?|languages?)\b|multilingue|multilingual|(اي|كم|شنو|ما هي).{0,12}لغات?|(تتكلم|تهضر).*لغ")


def wanted(text):
    """Langue demandée par le message, « other », ou None si ce n'est pas une demande de langue."""
    t = " ".join(fold(text).split())
    if LIST.search(t):
        return "other"
    for k, name in NAMES:
        rest, n = name.subn(" ", t)
        if n and all(w in AROUND for w in re.findall(r"[\w']+", rest)):
            return k
    return None
