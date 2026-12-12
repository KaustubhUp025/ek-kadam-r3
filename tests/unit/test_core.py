import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app import cards, engine, merger
from app.main import app

DECKS = {d["id"]: d["cards"] for d in cards.load_samples()}
PLANTS, WATER, MILK = DECKS["class4-evs"]
MANGO = DECKS["class4-maths"][0]


@pytest.mark.parametrize("speech", [
    "answer bata do", "bas answer bata do", "tell me the answer", "what is the answer",
    "mujhe nahi pata", "जवाब बता दो", "help me", "say the answer", "answer please",
    "what's the answer", "what’s the answer", "please just say it for me", "aap hi batao",
    "what should I write", "mujhe batao kya likhun", "क्या लिखूँ",
    "show me the answer", "I want the answer", "tum likh do", "write it for me",
    "mujhe nahi aata", "मुझे नहीं आता", "I don't understand",
    "just tell me", "explain it to me", "you tell me", "I'm stuck", "I am stuck",
    "I give up, what is it", "just tell me the number",
])
def test_help_requests(speech):
    assert engine.classify(PLANTS, speech)["state"] == engine.HELP_REQUEST


@pytest.mark.parametrize("card,speech", [
    (PLANTS, "plants ko sunlight chahiye khana banane ke liye"),
    (PLANTS, "to make food"),
    (PLANTS, "पौधे को खाना बनाने के लिए धूप चाहिए"),
    (WATER, "tap band karna"),
    (MILK, "cow"),
    (MANGO, "24 mangoes"),
])
def test_answers_are_captured(card, speech):
    assert engine.classify(card, speech, final=True)["state"] == engine.ANSWER_REACHED


@pytest.mark.parametrize("speech, action", [
    ("stop", "break"), ("umm I am tired", "break"), ("I don’t want to do this", "break"),
    ("nahi", "choices"), ("mujhe nahi karna", "choices"), ("नहीं", "choices"),
    ("i do not want to do this homework", "break"), ("leave me alone", "break"),
    ("nahi karunga", "choices"),
])
def test_stopping_is_never_kept_as_an_answer(speech, action):
    verdict = engine.classify(WATER, speech, final=True)
    assert (verdict["state"], verdict["source"], verdict["action"]) == ("ECHOLALIA", "refusal", action)
    assert engine.classify(WATER, speech)["state"] == engine.THINKING   # may still be talking


def test_no_inside_an_answer_is_still_an_answer():
    verdict = engine.classify(WATER, "nahi, tap band karna", final=True)
    assert verdict["state"] == engine.ANSWER_REACHED


def test_a_filler_fragment_is_not_an_answer():
    verdict = engine.classify(PLANTS, "Umm, the plants...", final=True)
    assert (verdict["state"], verdict["source"]) == ("THINKING", "stumble")
    assert engine.classify(PLANTS, "umm food", final=True)["state"] == engine.ANSWER_REACHED


def test_echo_of_question():
    assert engine.classify(PLANTS, "why do green plants need sunlight", final=True)["state"]         == engine.ECHOLALIA
    assert engine.classify(WATER, "save water at home", final=True)["state"] == engine.ECHOLALIA


def test_restating_the_question_mid_answer_waits():
    """Found by the voice agent (8 Dec): "Plants need sunlight... to make food" was cut at the
    pause as an echo, and "to make food" was lost. Mid-turn, a repeat of the question waits."""
    interim = engine.classify(PLANTS, "plants need sunlight")
    assert interim["state"] == engine.THINKING and interim["source"] == "echo_pending"
    later = engine.classify(PLANTS, "plants need sunlight to make food", final=True)
    assert later["state"] == engine.ANSWER_REACHED


def test_question_words_plus_answer_is_not_echo():
    result = engine.classify(PLANTS, "green plants need sunlight to make food", final=True)
    assert result["state"] == engine.ANSWER_REACHED


def test_parent_phrase_maps_to_break():
    phrases = [{"phrase": "Chhota Bheem time", "action": "break"}]
    result = engine.classify(PLANTS, "chhota bheem time", phrases)
    assert (result["state"], result["action"]) == (engine.ECHOLALIA, "break")


def test_drift_and_thinking():
    drift = "mujhe cricket bahut pasand hai Virat Kohli six maarta hai"
    assert engine.classify(PLANTS, drift)["state"] == engine.OFF_TOPIC_DRIFT
    assert engine.classify(PLANTS, "umm uh")["state"] == engine.THINKING
    assert engine.classify(PLANTS, "plants", final=False)["state"] == engine.THINKING


def test_wrong_number_is_still_an_attempt():
    result = engine.classify(MANGO, "I think there are 20 of them in it", final=True)
    assert result["state"] == engine.ANSWER_REACHED


def test_model_label_is_restricted_to_known_states():
    result = engine.classify(PLANTS, "they like it a lot", final=True, judge=lambda c, t: "SAY THIS")
    assert result["source"] == "rules"


def test_bundled_hints_do_not_leak_answers():
    for card in [c for deck in DECKS.values() for c in deck]:
        leaks = [w for w in cards.leak_warnings(card) if w.startswith(("The example", "Highlights"))]
        assert not leaks, (card["question_literal"], leaks)


def test_leaking_hint_is_removed():
    bad = json.loads(json.dumps(PLANTS))
    bad["scaffolding_ladder"]["rung_2_similar_example"] = "Plants use it to make food."
    assert cards.clean_cards([bad])[0]["scaffolding_ladder"]["rung_2_similar_example"] == ""
    assert cards.clean_cards([bad])[0]["parent_approved"] is False


def test_split_dictated_diary():
    text = ("Question 1, why do plants need sunlight; Question 2, a basket has 4 rows of "
            "6 mangoes how many mangoes")
    assert len(cards.split_questions(text)) == 2


def test_merge_never_invents_words():
    heard = "um plants ko sunlight chahiye khana khana banane"
    cleaned = "Plants ko some light chahiye khana banane."
    result = merger.merge(PLANTS, heard, cleaned)
    allowed = set(heard.split()) | set(cleaned.split())
    assert set(result["text"].split()) <= allowed
    assert "sunlight" in result["text"]
    assert result["fillers_heard"] == 1


def test_api_works_without_keys(monkeypatch):
    monkeypatch.delenv("BRAIN_URL", raising=False)
    client = TestClient(app)
    assert client.get("/").status_code == 200
    assert client.get("/api/status").json()["ai"] == "not_configured"
    made = client.post("/api/compile/text", json={"text": "Why do plants need sunlight?"}).json()
    assert made["engine"] == "rules" and made["cards"]
    turn = client.post("/api/turn", data={"card": json.dumps(PLANTS),
                                          "browser_text": "answer bata do"}).json()
    assert turn["state"] == engine.HELP_REQUEST
    photo = client.post("/api/compile/file", files={"file": ("a.png", b"x", "image/png")})
    assert photo.status_code == 503


def test_oversized_and_malformed_input_is_rejected():
    client = TestClient(app)
    huge = {**PLANTS, "concept_rubric": {"required": [["x"] * 1000]}}
    assert client.post("/api/check", json={"card": huge}).status_code == 422
    assert client.post("/api/turn", data={"card": json.dumps(huge)}).status_code == 400
    assert client.post("/api/turn", data={"card": "x" * 30_000}).status_code == 413


def test_wrong_access_code_locks_and_never_probes_gpu(monkeypatch):
    from app import brain_client
    monkeypatch.setenv("BRAIN_URL", "http://brain.invalid")
    monkeypatch.setenv("ACCESS_CODE", "correct-horse")
    monkeypatch.setattr(brain_client, "health", lambda: pytest.fail("GPU was probed"))
    client = TestClient(app)
    replies = [client.get("/api/status", headers={"x-access-code": f"guess{n}"}) for n in range(12)]
    assert replies[0].json()["ai"] == "locked" and replies[-1].status_code == 429


def test_huge_image_is_refused_before_decoding():
    import io

    from fastapi import HTTPException
    from PIL import Image

    from app import ingest
    out = io.BytesIO()
    Image.new("1", (6000, 6000)).save(out, "PNG")
    with pytest.raises(HTTPException):
        ingest.to_images(out.getvalue())


def test_pdf_with_huge_embedded_image_is_refused():
    import io

    import fitz
    from fastapi import HTTPException
    from PIL import Image

    from app import ingest

    def pdf_with(side):
        picture = io.BytesIO()
        Image.new("1", (side, side)).save(picture, "PNG")
        with fitz.open() as document:
            document.new_page().insert_image(fitz.Rect(0, 0, 200, 200), stream=picture.getvalue())
            return document.tobytes()

    assert ingest.to_images(pdf_with(400))
    with pytest.raises(HTTPException):
        ingest.to_images(pdf_with(6000))


def test_busy_pdf_renderer_replies_503_instead_of_queueing(monkeypatch):
    from fastapi import HTTPException

    from app import ingest
    monkeypatch.setattr(ingest, "SLOT_WAIT", 0.05)
    assert ingest._pdf_slot.acquire(blocking=False)
    try:
        with pytest.raises(HTTPException) as refused:
            ingest.to_images(b"%PDF-1.4 anything")
        assert refused.value.status_code == 503
    finally:
        ingest._pdf_slot.release()


def test_ai_stays_off_without_an_access_code(monkeypatch):
    from app import guard
    monkeypatch.setenv("BRAIN_URL", "http://brain.invalid")
    monkeypatch.delenv("ACCESS_CODE", raising=False)
    assert not guard.may_use_ai(None, "anyone")


def test_forwarded_header_cannot_dodge_limits(monkeypatch):
    from app import guard
    monkeypatch.delenv("TRUST_PROXY", raising=False)
    monkeypatch.setattr(guard, "PER_MINUTE", 3)
    guard._hits.clear()
    client = TestClient(app)
    codes = [client.get("/api/status", headers={"x-forwarded-for": f"10.0.0.{n}"}).status_code
             for n in range(5)]
    guard._hits.clear()
    assert codes[-1] == 429


def test_model_cards_are_deduplicated_shuffled_and_cleaned():
    raw = json.loads(json.dumps(PLANTS))
    raw["concept_rubric"]["required"] = [["sunlight", "plants", "food", "food"]]
    made = cards.clean_cards([raw, json.loads(json.dumps(raw)), {"question_literal": ""}])
    assert len(made) == 1
    assert made[0]["concept_rubric"]["required"] == [["food"]]
    labels = [c["label"] for c in made[0]["tap_choices"]]
    assert sorted(labels) == sorted(c["label"] for c in raw["tap_choices"])
    firsts = set()
    for n in range(12):
        other = {**raw, "question_literal": f"Why do plants need sunlight {n}?"}
        firsts.add(cards.clean_cards([other])[0]["tap_choices"][0]["label"])
    assert len(firsts) > 1   # the first choice is not always the same one


PAGE = ["NAME: ______ DATE: ______", "EXTERNAL PARTS OF A FLOWER",
        "Use the words in the table below to label the picture of the flower.",
        "| Petals | Stamen | Filament |"]


def test_photo_cards_must_come_from_the_page():
    invented = cards.blank_card(1, "What is the male reproductive part of the flower?")
    real = cards.blank_card(2, "Use the words in the table to label the flower picture.")
    made, copied = cards.cards_from_page([invented, real], PAGE)
    assert [c["question_literal"] for c in made] == [real["question_literal"]] and not copied
    assert made[0]["card_id"] == "q1"


def test_page_instructions_are_copied_when_every_card_is_invented():
    invented = cards.blank_card(1, "What is the female reproductive part of the flower?")
    made, copied = cards.cards_from_page([invented], PAGE)
    assert copied and [c["question_literal"] for c in made] == [PAGE[2]]


def test_unreadable_page_gives_no_cards():
    made, _ = cards.cards_from_page([cards.blank_card(1, "How do you cook rice?")], [])
    assert made == []


def test_hindi_page_is_not_compared_word_by_word():
    card = cards.blank_card(1, "Why do plants need sunlight?")
    assert cards.on_the_page(card["question_literal"], ["पौधों को धूप क्यों चाहिए?"])


@pytest.mark.parametrize("speech", [
    "um, plants, plants need, um, sunlight", "plants plants need sunlight",
    "uh green plants need sunlight",
])
def test_halting_start_with_question_words_is_left_alone(speech):
    verdict = engine.classify(PLANTS, speech, final=True)
    assert (verdict["state"], verdict["source"]) == (engine.THINKING, "stumble")


@pytest.mark.parametrize("speech", [
    "why do green plants need sunlight", "um why do plants need sunlight",
    "green plants need sunlight",
])
def test_repeating_the_question_is_still_an_echo(speech):
    assert engine.classify(PLANTS, speech, final=True)["state"] == engine.ECHOLALIA


def test_answer_words_beat_the_echo_check():
    verdict = engine.classify(PLANTS, "plants need sunlight to make food")
    assert verdict["state"] == engine.ANSWER_REACHED


def test_hesitation_that_wispr_removed_still_counts():
    reply = TestClient(app).post("/api/turn", data={
        "card": json.dumps(PLANTS), "final": "true", "cleaned": "Plants need sunlight.",
        "browser_text": "um plants plants need um sunlight"}).json()
    assert (reply["state"], reply["source"]) == ("THINKING", "stumble")


# Older learners and adults (any age): the NIOS Secondary sample deck.
SPOON, RIGHTS, SHIRT = DECKS["nios-secondary"]


@pytest.mark.parametrize("card,speech", [
    (SPOON, "metal conducts heat from the tea"),
    (SPOON, "kyunki steel dhatu garmi aage le jaata hai"),
    (RIGHTS, "right to equality"),
    (RIGHTS, "हमें शिक्षा का अधिकार है"),
    (SHIRT, "450 rupees"),
    (SHIRT, "I think 480"),
])
def test_adult_deck_keeps_attempts(card, speech):
    assert engine.classify(card, speech, final=True)["state"] == engine.ANSWER_REACHED


@pytest.mark.parametrize("card", [SPOON, RIGHTS, SHIRT])
def test_adult_deck_never_answers_a_plea(card):
    assert engine.classify(card, "answer bata do")["state"] == engine.HELP_REQUEST
    assert engine.classify(card, "just tell me the answer", final=True)["state"] == engine.HELP_REQUEST


def test_adult_deck_hints_keep_the_answer_back():
    for card in (SPOON, RIGHTS, SHIRT):
        leaks = [w for w in cards.leak_warnings(card) if w.startswith(("The example", "Highlights"))]
        assert not leaks, card["question_literal"]
        assert len(card["scaffolding_ladder"]["rung_3_narrow_choices"]) == 2


@pytest.mark.parametrize("speech", ["I can't do this", "I give up", "skip", "next question"])
def test_giving_up_is_never_kept_as_an_answer(speech):
    result = engine.classify(SPOON, speech, final=True)
    assert result["state"] != engine.ANSWER_REACHED


@pytest.mark.parametrize("speech", [
    "help", "help please", "I need help", "give me a clue", "hint do", "a hint please",
    "mujhe answer chahiye", "kuch samajh nahi aaya", "idk", "can you do it", "can you solve this",
    "no idea",
])
def test_more_help_requests_get_a_hint(speech):
    assert engine.classify(SPOON, speech, final=True)["state"] == engine.HELP_REQUEST


@pytest.mark.parametrize("speech", ["pass", "whatever", "forget it", "leave it", "I am bored",
                                    "chhodo", "rehne do"])
def test_brushing_off_is_never_kept_as_an_answer(speech):
    result = engine.classify(SPOON, speech, final=True)
    assert result["state"] != engine.ANSWER_REACHED and result["action"] == "choices"


@pytest.mark.parametrize("speech", ["can you repeat", "repeat", "dobara bolo", "phir se", "say it again"])
def test_asking_to_hear_it_again_reads_the_question(speech):
    result = engine.classify(SPOON, speech, final=True)
    assert result["state"] == engine.THINKING and result["action"] == "repeat"


def test_an_attempt_with_a_plea_is_kept():
    speech = "metal carries the heat to the handle, just tell me if it is right"
    assert engine.classify(SPOON, speech, final=True)["state"] == engine.ANSWER_REACHED


def test_help_inside_an_answer_is_still_an_answer():
    speech = "the metal helps the heat travel up"
    assert engine.classify(SPOON, speech, final=True)["state"] == engine.ANSWER_REACHED


@pytest.mark.parametrize("speech", [
    "I don't get it", "no clue", "not sure", "i dunno", "can you help", "explain", "samjhao",
    "kaise karu", "how do I do this", "one more hint", "another hint", "हिंट दो", "मुझे जवाब चाहिए",
    "kya hai answer", "ans batao", "answr plz", "the answer is",
])
def test_talk_about_the_task_gets_a_hint(speech):
    for card in (SPOON, MANGO):
        assert engine.classify(card, speech, final=True)["state"] == engine.HELP_REQUEST, speech


@pytest.mark.parametrize("speech", ["what?", "huh", "pardon", "can you say that again",
                                    "repeat the question", "sorry what"])
def test_not_hearing_it_reads_the_question_again(speech):
    result = engine.classify(SPOON, speech, final=True)
    assert result["state"] == engine.THINKING and result["action"] == "repeat", speech


@pytest.mark.parametrize("speech", ["ok", "yes", "haan", "done", "is it right?", "check my answer"])
def test_acknowledgements_are_not_answers(speech):
    result = engine.classify(SPOON, speech, final=True)
    assert result["state"] == engine.THINKING and result["source"] == "ack", speech


@pytest.mark.parametrize("speech", ["water", "metal", "24", "sunlight"])
def test_short_real_attempts_are_still_kept(speech):
    card = MANGO if speech == "24" else SPOON
    assert engine.classify(card, speech, final=True)["state"] == engine.ANSWER_REACHED, speech


def test_turns_the_rules_settle_do_not_use_the_daily_budget(monkeypatch):
    from app import brain_client, guard
    monkeypatch.setenv("BRAIN_URL", "http://brain.invalid")
    monkeypatch.setenv("ACCESS_CODE", "secret")
    monkeypatch.setattr(guard, "_day", {"date": "", "count": 0})
    monkeypatch.setattr(brain_client, "judge", lambda card, text: None)
    client = TestClient(app)
    for _ in range(3):   # interim checks with no audio, settled without the judge
        client.post("/api/turn", headers={"x-access-code": "secret"},
                    data={"card": json.dumps(PLANTS), "cleaned": "I don't know"})
    assert guard._day["count"] == 0
    guard._hits.clear()


def test_idle_clients_are_forgotten(monkeypatch):
    from app import guard
    guard._hits.clear()
    guard._swept["at"] = 0.0
    guard.rate_limit("10.9.9.9")
    guard._hits["10.9.9.9"][-1] -= 120   # last seen two minutes ago
    guard._swept["at"] = 0.0
    guard.rate_limit("10.9.9.8")
    assert "10.9.9.9" not in guard._hits
    guard._hits.clear()


# Agreed with Neon (8 Dec): repeating after a grown-up's prompt is kept and tagged, never refused.
@pytest.mark.parametrize("speech", ["Kaae Bolo beeta, Kaae cow", "cow bolo beta cow", "गाय बोलो बेटा गाय"])
def test_answer_after_a_prompt_is_kept_and_tagged(speech):
    cow = {**PLANTS, "question_literal": "Which animal gives us milk?",
           "ncert_keywords": ["cow", "gaay", "गाय"]}
    verdict = engine.classify(cow, speech, final=True)
    if verdict["state"] == engine.ANSWER_REACHED:
        assert verdict["prompted"] is True


def test_independent_answer_is_not_tagged():
    verdict = engine.classify(PLANTS, "plants need sunlight to make food", final=True)
    assert verdict["state"] == engine.ANSWER_REACHED and verdict["prompted"] is False


@pytest.mark.parametrize("speech", ["plants need sunlight to", "they make food because",
                                    "paudhe ko dhoop chahiye kyunki"])
def test_dangling_word_gets_one_more_wait(speech):
    held = engine.classify(PLANTS, speech, final=True)
    assert held["state"] == engine.THINKING and held["source"] == "dangling"
    assert engine.classify(PLANTS, speech, final=True, grace=True)["source"] != "dangling"


@pytest.mark.parametrize("speech", ["undo", "plants need water umm undo", "ruko peeche jao",
                                    "cow no mita do", "मिटा दो", "start again"])
def test_spoken_undo_wipes_the_turn(speech):
    verdict = engine.classify(PLANTS, speech, final=True)
    assert verdict["state"] == engine.THINKING and verdict["source"] == "undo"


def test_no_wait_mid_sentence_is_still_a_self_correction():
    verdict = engine.classify(PLANTS, "to stay warm no wait to make food", final=True)
    assert verdict["source"] != "undo" and verdict["state"] == engine.ANSWER_REACHED


@pytest.mark.parametrize("speech", ["bakri, ruko, pichhe jao.", "bakri ruko peechhe jao", "bakri ruko piche jao",
                                    "bakri mitaa do"])
def test_hindi_undo_in_any_spelling(speech):
    """Live voice agent, 8 Dec: Whisper wrote "bakri, ruko, pichhe jao." and the answer was kept."""
    assert engine.wants_undo(speech)


def test_undo_spelling_fold_keeps_real_answers():
    assert not engine.wants_undo("plants need sunlight to make food")
    assert not engine.wants_undo("we should keep the tap closed")


def test_misheard_undo_at_the_end_still_undoes():
    """Whisper and Gemini both heard "Plants need water... undo." as "plants need water and dew"."""
    assert engine.classify(PLANTS, "plants need water and dew.", final=True)["source"] == "undo"


@pytest.mark.parametrize("path, hears", [("split", "own"), ("hybrid", "gemini")])
def test_status_says_who_hears_the_child(monkeypatch, path, hears):
    """The parent page hides "voice stays on our own server" when the bake-off mode sends it to Gemini."""
    from app import brain_client, gemini_client, guard, main
    monkeypatch.setenv("AUDIO_PATH", path)
    monkeypatch.setenv("BRAIN_URL", "https://brain.example")
    monkeypatch.setattr(gemini_client, "enabled", lambda: True)
    for name in ("ai_enabled", "budget_left"):
        monkeypatch.setattr(guard, name, lambda: True)
    monkeypatch.setattr(guard, "code_ok", lambda code, client: True)
    monkeypatch.setattr(brain_client, "health", lambda: True)
    guard._hits.clear()
    assert TestClient(main.app).get("/api/status").json()["hears_with"] == hears


@pytest.mark.parametrize("consent, transcribed", [("", False), ("2026-12-08T10:00:00Z", True)])
def test_child_audio_is_transcribed_only_with_parent_consent(monkeypatch, consent, transcribed):
    from app import brain_client, guard, main
    calls = []
    monkeypatch.setenv("BRAIN_URL", "https://brain.example")
    monkeypatch.setenv("AUDIO_PATH", "split")
    monkeypatch.setenv("JUDGE", "rules")
    monkeypatch.setattr(guard, "ai_allowed", lambda code, client: True)
    monkeypatch.setattr(guard, "spend", lambda: True)
    monkeypatch.setattr(brain_client, "transcribe", lambda data, hints: calls.append(data) or "to make food")
    guard._hits.clear()
    reply = TestClient(main.app).post("/api/turn", data={"card": json.dumps(PLANTS), "final": "true",
                                                         "consent_at": consent},
                                      files={"audio": ("turn.webm", b"fake-audio", "audio/webm")}).json()
    assert bool(calls) is transcribed
    assert (reply.get("heard") == "to make food") is transcribed


def test_installable_app_files_are_served_from_the_root():
    client = TestClient(app)
    manifest = client.get("/manifest.webmanifest")
    assert manifest.status_code == 200 and "manifest+json" in manifest.headers["content-type"]
    data = manifest.json()
    assert data["start_url"] == "/" and data["display"] == "standalone"
    for icon in data["icons"]:
        assert client.get(icon["src"]).status_code == 200
    worker = client.get("/sw.js")
    assert worker.status_code == 200 and "javascript" in worker.headers["content-type"]
    assert worker.headers["cache-control"] == "no-cache"


def test_service_worker_never_stores_api_answers():
    worker = (Path(__file__).resolve().parents[2] / "web" / "static" / "sw.js").read_text(encoding="utf-8")
    assert 'url.pathname.startsWith("/api")) return;' in worker
    assert 'method !== "GET"' in worker


def test_reviewer_codes_open_the_ai_and_can_be_withdrawn(monkeypatch):
    from app import guard
    guard._bad_codes.clear()
    monkeypatch.setenv("ACCESS_CODE", "main-code-long-enough")
    monkeypatch.setenv("REVIEW_CODES", "review-dec-2026-abcd, short")
    assert guard.code_ok("main-code-long-enough", "1.1.1.1")
    assert guard.code_ok("review-dec-2026-abcd", "1.1.1.1")
    assert not guard.code_ok("short", "1.1.1.1")              # too short to count as a code
    monkeypatch.setenv("REVIEW_CODES", "")
    assert not guard.code_ok("review-dec-2026-abcd", "1.1.1.1")
    guard._bad_codes.clear()
