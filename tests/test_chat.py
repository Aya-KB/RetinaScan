"""Conversations du patient : demandes comprises, résultat de l'IA puis du médecin, chacun ses conversations."""
import datetime as dt

import pytest
from fastapi.testclient import TestClient

from tests.conftest import agree, fake_fundus, new_patient, png

DAY = dt.date.today()


def account(c, name):
    from api.main import app
    p = TestClient(app)
    assert p.post("/api/portal/register", json=dict(name=name, username=name.lower() + "@gmail.com", password="motdepasse")).status_code == 200
    agree(p)
    return p


def send_image(p, seed, day):
    r = p.post("/api/portal/timeline", files=dict(file=("i.png", png(fake_fundus(seed)), "image/png")), data=dict(eye="Œil droit", exam_date=day.isoformat()))
    assert r.status_code == 200
    return r.json()["id"]


def say(p, text, **more):
    r = p.post("/api/portal/chats", json=dict(text=text, **more))
    assert r.status_code == 200, r.text
    return r.json()


def validate(client, eid, grade):
    e = client.get(f"/api/exams/{eid}").json()
    same = e["ai_detected"] == (grade > 0) and e["ai_grade"] == grade
    assert client.post(f"/api/exams/{eid}/review", json=dict(action="validate" if same else "correct", final_detected=grade > 0, final_grade=grade, comment="vu")).status_code == 200


@pytest.mark.parametrize("kind,questions", [
    ("send", ["Analyse mon image rétinienne.", "Analyse my retinal image", "حلل صورة شبكيتي", "حلل ليا تصويرة ديال عيني"]),
    ("result", ["Explique-moi mon résultat.", "Explain my result", "اشرح لي نتيجتي", "شرح ليا النتيجة ديالي"]),
    ("compare", ["Compare mon dernier examen avec le précédent.", "Est-ce que ma situation s’est aggravée ?", "Has my condition got worse?", "هل تفاقمت حالتي؟", "واش الحالة ديالي تزادت؟"]),
    ("summary", ["Résume mon dossier médical.", "Summarise my medical record", "لخص ملفي الطبي", "لخص ليا الدوسي ديالي"]),
    ("next", ["Quels examens dois-je effectuer ?", "Which exams should I have?", "ما هي الفحوص التي يجب علي إجراؤها؟", "شنو الفحوصات اللي خاصني ندير؟"]),
    ("urgent", ["Je ne vois plus d'un œil", "ما بقيتش كنشوف بعيني"]),
    ("answer", ["Comment évolue la maladie ?", "Comment protéger mes yeux ?", "Quels sont les stades de la maladie ?", "كيفاش نحمي عينيا؟"])])
def test_intents(client, kind, questions):
    from api.chat import intent
    assert [intent(q) for q in questions] == [kind] * len(questions)


def test_conversation_shows_ai_result_then_doctor_result(client):
    p = account(client, "ChatUn")
    first = send_image(p, 3, DAY - dt.timedelta(60))
    r = say(p, "", exam=first)
    cid = r["chat"]["id"]
    assert r["messages"][1]["kind"] == "sent" and r["messages"][1]["data"] == dict(exam=first, lang="fr")      # le résultat vient du dossier, pas du message
    assert say(p, "Explique-moi mon résultat", chat=cid)["messages"][1]["data"] == dict(exam=first, lang="fr")
    assert p.get(f"/api/portal/exams/{first}/gradcam").status_code == 200
    validate(client, first, 1)
    assert say(p, "Explique-moi mon résultat", chat=cid)["messages"][1]["data"] == dict(exam=first, lang="fr")
    assert p.get(f"/api/portal/exams/{first}/gradcam").status_code == 200
    assert say(p, "Est-ce que ma situation s'est aggravée ?", chat=cid)["messages"][1]["kind"] == "nocompare"
    second = send_image(p, 4, DAY)
    validate(client, second, 2)
    assert say(p, "Compare mes examens", chat=cid)["messages"][1]["data"]["pairs"] == [[first, second]]      # l'ancien d'abord
    assert len(p.get(f"/api/portal/chats/{cid}").json()["messages"]) == 10


def test_conversations_are_private_and_can_be_renamed_and_deleted(client):
    p, other = account(client, "ChatDeux"), account(client, "ChatTrois")
    r = say(p, "Comment protéger mes yeux ?", lang="ma")
    cid = r["chat"]["id"]
    assert r["chat"]["title"] == "Comment protéger mes yeux ?" and r["messages"][1]["data"]["parts"][0]["sources"]
    assert other.get(f"/api/portal/chats/{cid}").status_code == 404 and other.delete(f"/api/portal/chats/{cid}").status_code == 404
    assert other.post("/api/portal/chats", json=dict(chat=cid, text="bonjour")).status_code == 404 and other.get("/api/portal/chats").json() == []
    assert client.get(f"/api/portal/chats/{cid}").status_code == 401      # ni le médecin ni l'admin
    assert p.patch(f"/api/portal/chats/{cid}", json=dict(title="  Mes   yeux ")).json()["title"] == "Mes yeux"
    assert p.patch(f"/api/portal/chats/{cid}", json=dict(title="   ")).status_code == 422
    assert p.delete(f"/api/portal/chats/{cid}").status_code == 200 and p.get("/api/portal/chats").json() == []
    assert p.post("/api/portal/chats", json=dict(text=" ")).status_code == 422


def test_pinned_conversations_come_first(client):
    p = account(client, "ChatQuatre")
    first, second = say(p, "Comment protéger mes yeux ?")["chat"]["id"], say(p, "Quels sont les stades de la maladie ?")["chat"]["id"]
    assert [x["id"] for x in p.get("/api/portal/chats").json()] == [second, first]
    r = p.patch(f"/api/portal/chats/{first}", json=dict(pinned=True)).json()
    assert r["pinned"] and r["title"] == "Comment protéger mes yeux ?"
    assert [x["id"] for x in p.get("/api/portal/chats").json()] == [first, second]


def test_doctor_conversations(client):
    def ask(text="", **more):
        r = client.post("/api/chats", json=dict(text=text, **more))
        assert r.status_code == 200, r.text
        return r.json()
    pid = new_patient(code="CHAT-MED", diabetes="Type 2")
    r = ask("patients de type 2")
    cid, found = r["chat"]["id"], r["messages"][1]
    assert found["kind"] == "records" and pid in [x["patient_id"] for x in found["data"]["rows"]]
    client.post(f"/api/patients/{pid}/archive")
    again = client.get(f"/api/chats/{cid}").json()["messages"][1]["data"]
    assert pid not in [x["patient_id"] for x in again["rows"]]      # la liste suit les dossiers
    assert ask("Intervalles de contrôle selon le degré", chat=cid)["messages"][1]["data"]["parts"][0]["sources"]
    assert client.post("/api/chats", json=dict(exam=99999)).status_code == 404 and client.post("/api/chats", json=dict(text=" ")).status_code == 422
    p = account(client, "ChatCinq")
    assert p.get("/api/chats").status_code == 401 and p.get(f"/api/chats/{cid}").status_code == 401      # un patient ne lit pas le médecin
    assert client.patch(f"/api/chats/{cid}", json=dict(pinned=True, title="Type 2")).json()["title"] == "Type 2"
    assert client.delete(f"/api/chats/{cid}").status_code == 200 and client.get(f"/api/chats/{cid}").status_code == 404


@pytest.mark.parametrize("kind,questions", [
    ("hello", ["Salut", "Bonjour docteur", "السلام عليكم"]), ("how", ["Salut ça va ?", "ça va et toi", "et toi ?", "how are you?", "كيف حالك؟", "لاباس عليك"]),
    ("good", ["ça va bien merci"]), ("bad", ["ça va pas"]), ("thanks", ["merci beaucoup", "شكرا بزاف"]), ("who", ["tu es qui ?", "que peux-tu faire"]),
    ("brief", ["résume-moi ça", "Résume moi", "plus court", "réponse courte", "summarize this", "لخص ليا هاد الشي"]),
    ("summary", ["résume mon dossier"]), ("answer", ["Salut ça va ? Comment protéger mes yeux ?", "résume-moi la rétinopathie"]), ("urgent", ["salut, je ne vois plus d'un œil"])])
def test_small_talk(client, kind, questions):
    from api.chat import intent
    assert [intent(q) for q in questions] == [kind] * len(questions)


def test_limits_and_short_answers(client):
    from api.corpus import FICHES
    from api.smalltalk import limit
    assert not [f["id"] for f in FICHES for lang in ("fr", "en", "ar") if limit(f[lang][0])]      # aucune fiche n'est rendue inaccessible
    p = account(client, "ChatSix")
    last = lambda r: (r["messages"][1]["kind"], r["messages"][1]["data"])
    assert last(say(p, "résume-moi ça"))[0] == "nobrief"
    for q in ("Quelle est la capitale de la France ?", "Donne-moi une recette de tajine", "Combien font 12 fois 8 ?", "Comment soigner une grippe ?"):
        assert last(say(p, q)) == ("off", {"lang": "fr"})
    for q in ("C'est quoi le glaucome ?", "Quel est le prix du laser ?", "C'est héréditaire ?"):
        assert last(say(p, q)) == ("unknown", {"lang": "fr"})
    r = say(p, "Quels sont les traitements ?")
    cid, full = r["chat"]["id"], r["messages"][1]["data"]
    say(p, "merci", chat=cid)                                                                      # la politesse ne compte pas comme réponse
    kind, data = last(say(p, "résume-moi ça", chat=cid))
    assert kind == "brief" and data["of"] == "answer" and data["n"] == 2 and data["parts"] == full["parts"]
    assert last(say(p, "plus court", chat=cid))[1]["n"] == 1
    ask = lambda text, **k: last(client.post("/api/chats", json=dict(text=text, **k)).json())
    assert ask("salut ça va")[0] == "how" and ask("raconte une blague")[0] == "off" and ask("résume-moi ça")[0] == "nobrief"
    for q in ("Intervalles de contrôle selon le degré", "Prévalence selon l'HbA1c", "Quelles sont les limites du modèle ?"):
        assert ask(q)[0] == "answer"


def test_quick_writing_and_no_forced_answer(client):
    """Conversation signalée le 30/12/2026 : « capital du maroc » recevait la définition de la maladie."""
    from api.chat import intent, look
    p = account(client, "ChatSept")
    kinds = lambda *qs: [say(p, q)["messages"][1]["kind"] for q in qs]
    assert kinds("salut", "ca va", "merci", "c quoi capital du maroc") == ["hello", "how", "thanks", "off"]
    assert [intent(q) for q in ("slt", "slt cv", "bjr", "mrc", "tu va bien", "qui t'a créé ?")] == ["hello", "how", "hello", "thanks", "how", "who"]
    for q in ("quel est le risque de pluie", "traitement de texte", "premier signe du zodiaque", "sport au maroc", "résultat du match", "la maladie du siècle", "شنو هي عاصمة المغرب"):
        assert look("patient", q, "fr") == ("off", {}), q
    for q in ("c quoi le diabete", "c quoi un oeil", "couleur des yeux de messi", "mon oeil est rouge"):
        assert look("patient", q, "fr") == ("unknown", {}), q
    # Deuxième conversation signalée le 30/12/2026
    assert kinds("tu es qui", "capital du maroc", "c quoi ia") == ["who", "off", "ai"]
    assert [intent(q) for q in ("t ki", "c'est quoi l'intelligence artificielle ?", "what is AI?", "شنو هو الذكاء الاصطناعي", "c quoi")] == ["who", "ai", "ai", "ai", "ask"]
    for q in ("c quoi docteur", "c quoi sucre", "c quoi le cholesterol", "c quoi examen", "c quoi analyse"):      # pas de fiche voisine à la place d'une définition
        assert look("patient", q, "fr") == look("doctor", q, "fr") == ("unknown", {}), q
    for q, fiche in (("c quoi retinopathie", "definition"), ("c quoi le stade 2", "stages"), ("c'est quoi l'HbA1c", "hba1c"), ("c quoi un oedeme", "dme")):
        assert look("patient", q, "fr")[1]["parts"][0]["id"] == fiche, q
    assert intent("j'ai mal aux yeux") == intent("mes yeux me font mal") == "urgent"
    for q, lang, fiche in (("c koi la retinopathie", "fr", "definition"), ("je vais devenir aveugle ?", "fr", "definition"), ("quels aliments eviter", "fr", "prevention"), ("can it be cured", "en", "treatment"),
                           ("كيفاش نحمي عينيا؟", "ma", "prevention"), ("واش كاين دوا لهاد المرض", "ma", "treatment")):
        kind, data = look("patient", q, lang)
        assert kind == "answer" and data["parts"][0]["id"] == fiche, q


def test_answers_in_the_language_of_the_message(client):
    from api.language import detect, wanted
    p = account(client, "ChatLangue")
    r = say(p, "what is diabetic retinopathy?")            # interface en français, question en anglais
    cid, bot = r["chat"]["id"], r["messages"][1]
    assert bot["data"]["lang"] == "en" and bot["data"]["parts"][0]["title"] == "What is diabetic retinopathy?"
    ask = lambda q, lang="fr": say(p, q, chat=cid, lang=lang)["messages"][1]
    first = lambda m: (m["data"]["lang"], m["data"]["parts"][0]["id"], m["data"]["parts"][0]["title"][:2])
    assert first(ask("réponds en arabe")) == ("ar", "definition", "ما")                     # même réponse, autre langue
    assert first(ask("résume-moi ça")) == ("fr", "definition", "Qu")
    assert first(ask("chno hiya retinopathie")) == ("ma", "definition", "ما")               # darija en lettres latines
    assert first(ask("كيفاش نحمي عينيا؟"))[:2] == ("ma", "prevention")
    assert ask("ok", "en")["data"]["lang"] == "en"                                          # trop court : langue de la conversation
    for q in ("hola", "was ist diabetische retinopathie", "привет", "tu parles quelles langues ?"):
        assert ask(q)["kind"] == "languages", q
    for q, lang in (("slt", "fr"), ("thank you", "en"), ("شكرا", "ar"), ("واش كاين دوا", "ma"), ("labas", "ma"), ("HbA1c", "fr"), ("Je vois flou", "fr")):
        assert detect(q) == lang, q
    assert [wanted(q) for q in ("translate to French please", "بالدارجة", "le risque en anglais c'est quoi", "bonjour")] == ["fr", "ma", None, None]
    v = say(p, "كيف احمي عيني", lang="ma", voice=True)["messages"][1]                         # dictée : la langue choisie au micro est gardée
    assert v["data"]["lang"] == "ma" and v["data"]["parts"][0]["id"] == "prevention"
    d = client.post("/api/chats", json=dict(text="what are the limits of the model?")).json()["messages"][1]
    assert d["data"]["lang"] == "en" and d["kind"] == "answer"
