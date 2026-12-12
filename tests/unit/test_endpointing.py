"""Turn ending (S-A, 10 Dec): clause_complete in the engine and on /api/turn."""
import json

import pytest
from fastapi.testclient import TestClient

from app import cards, engine, gemini_client
from app.main import app

DECKS = {d["id"]: d["cards"] for d in cards.load_samples()}
PLANTS = DECKS["class4-evs"][0]


@pytest.mark.parametrize("speech", [
    "plants need sunlight to make food",
    "sunlight",
    "they make food from sunlight",
    "plants need sunlight to make food because they cannot eat",
])
def test_finished_english_is_complete(speech):
    assert engine.clause_status(speech) == "complete"
    assert engine.clause_complete(speech)


@pytest.mark.parametrize("speech", [
    "plants need sunlight and", "plants need sunlight so", "they make food because",
    "plants need sunlight to", "plants need sunlight umm", "it is like", "plants need the",
    "paudhe ko dhoop chahiye kyunki", "paudhe khana banate hai aur", "sunlight matlab",
    "पौधों को धूप चाहिए क्योंकि", "पौधे खाना बनाते हैं और", "",
])
def test_a_trailing_connector_is_incomplete(speech):
    assert engine.clause_status(speech) == "incomplete"
    assert not engine.clause_complete(speech)


@pytest.mark.parametrize("speech", [
    "paudhe dhoop se khana banate hai", "plants ko sunlight chahiye", "woh khana banata hai na",
    "paudhe khana banate hain", "sunlight se khana banta", "पौधे धूप से खाना बनाते हैं",
    "पौधों को धूप चाहिए", "पानी गरम होता है",
])
def test_hindi_closes_on_a_clause_final_verb(speech):
    assert engine.clause_status(speech) == "complete"


@pytest.mark.parametrize("speech", [
    # SOV mid-clause: the object is said, the verb has not come yet.
    "paudhe sunlight se khana", "plants ko sunlight", "पौधे धूप से खाना",
    # Review T1: nouns and question words that only look like verb forms.
    "paudhe ko dhoop chahiye kyunki patte", "पौधे को धूप चाहिए क्योंकि पत्ते",
    "यह क्या", "plants ko sunlight chahiye aur raste",
    # Option 5 (Neon reply 9): a hanging argument marker means the verb is still coming.
    "bus baarish mein", "teacher ko", "Aman ne apne kaan", "Aman ne apne kaan ke liye",
    "paudhe ko sunlight chahiye khana", "ye kya",
    # Neon chat 5: fused pronouns, ke bina, bare nouns, negation, possessives, noun + ke liye.
    "gaay humein", "usne apne kaan ke liye", "dhoop ke bina", "पौधे धूप", "paani waste nahi",
    "dhoop hamare", "suraj ki dhoop paudhon ke liye", "पानी बचाने",
])
def test_hindi_without_a_verb_waits(speech):
    assert engine.clause_status(speech) == "ambiguous"
    assert not engine.clause_complete(speech)


@pytest.mark.parametrize("speech", [
    # Option 5 (user, 10 Dec): verbless Hindi answer phrases close early, later than a clause.
    "khana banane ke liye", "खाना बनाने के लिये", "baarish ki wajah se", "बारिश की वजह से",
    "suraj ki roshni", "सूरज की रोशनी", "garmi ke kaaran", "धूप", "baarish ki vajah se",
    "plants ko sunlight chahiye khana banane ke liye",   # a verb came before the purpose phrase
])
def test_hindi_answer_phrase(speech):
    assert engine.clause_status(speech) == "phrase"
    assert not engine.clause_complete(speech)   # old clients never close a phrase early


def test_english_words_are_not_taken_for_hindi():
    assert not engine.is_hindi("plants need water to make food")
    assert not engine.is_hindi("i go to the market with my mother")
    assert not engine.is_hindi("give it to me in the main room")
    assert engine.is_hindi("plants ko water chahiye")
    assert engine.clause_status("they need water") == "complete"


def _turn(client, speech, final=False, headers=None, consent="2026-12-10T00:00:00Z"):
    return client.post("/api/turn", headers=headers or {}, data={
        "card": json.dumps(PLANTS), "browser_text": speech, "final": str(final).lower(),
        "consent_at": consent}).json()


def test_turn_reports_clause_complete(monkeypatch):
    monkeypatch.delenv("BRAIN_URL", raising=False)
    client = TestClient(app)
    done = _turn(client, "plants need sunlight to make food")
    assert done["state"] == engine.ANSWER_REACHED and done["clause_complete"] is True
    held = _turn(client, "plants need sunlight to make food and")
    assert held["clause_complete"] is False
    assert _turn(client, "answer bata do")["clause_complete"] is True   # field always present


def test_turn_reports_clause_phrase(monkeypatch):
    monkeypatch.delenv("BRAIN_URL", raising=False)
    client = TestClient(app)
    phrase = _turn(client, "plants ko sunlight chahiye khana banane ke liye")
    assert phrase["state"] == engine.ANSWER_REACHED
    assert phrase["clause_phrase"] is True and phrase["clause_complete"] is False
    held = _turn(client, "plants ko sunlight se khana")
    assert held["clause_phrase"] is False and held["clause_complete"] is False
    assert _turn(client, "plants need sunlight to make food")["clause_phrase"] is False


def test_open_expressive_cards_never_close_early(monkeypatch):
    """Review T1 P1: "The bus came late." reaches the answer on a recall card that also asks
    "why"; an early close would cut the learner off before the second clause."""
    monkeypatch.delenv("BRAIN_URL", raising=False)
    recall = cards.load_samples()
    card = next(c for deck in recall for c in deck["cards"] if c.get("card_mode") == "open_expressive")
    reply = TestClient(app).post("/api/turn", data={
        "card": json.dumps({**card, "parent_approved": True}), "browser_text": "The bus came late.",
        "final": "false", "consent_at": "2026-12-10T00:00:00Z"}).json()
    assert reply["state"] == engine.ANSWER_REACHED      # still kept when the patience ends
    assert reply["clause_complete"] is False            # but the mic does not close early
    phrase = TestClient(app).post("/api/turn", data={
        "card": json.dumps({**card, "parent_approved": True}), "browser_text": "baarish ki wajah se",
        "final": "false", "consent_at": "2026-12-10T00:00:00Z"}).json()
    assert phrase["clause_phrase"] is False             # option 5 never closes an open card either


def test_no_model_tiebreak_by_default(monkeypatch):
    monkeypatch.delenv("BRAIN_URL", raising=False)
    monkeypatch.delenv("CLAUSE_JUDGE", raising=False)
    monkeypatch.setattr(gemini_client, "clause_done", lambda text: pytest.fail("model called"))
    reply = _turn(TestClient(app), "plants ko sunlight se khana")
    assert reply["clause_complete"] is False


def test_model_tiebreak_only_when_reached_and_ambiguous(monkeypatch):
    from app import guard
    monkeypatch.delenv("BRAIN_URL", raising=False)
    monkeypatch.setenv("CLAUSE_JUDGE", "gemini")
    monkeypatch.setattr(gemini_client, "enabled", lambda: True)
    monkeypatch.setattr(guard, "ai_allowed", lambda *a: True)
    asked = []
    monkeypatch.setattr(gemini_client, "clause_done", lambda text: asked.append(text) or True)
    client = TestClient(app)
    # Rubric reached, Hindi, no clause-final verb: ambiguous, so the model decides.
    reached = _turn(client, "paudhe ko sunlight chahiye khana")
    assert reached["state"] == engine.ANSWER_REACHED and reached["clause_complete"] is True
    assert len(asked) == 1
    # Not reached: never asked.
    _turn(client, "paudhe ko")
    # The rules are sure: never asked.
    _turn(client, "plants need sunlight to make food")
    assert len(asked) == 1
    # No parent consent on this device: the words never leave our server.
    assert _turn(client, "paudhe ko sunlight chahiye khana", consent="")["clause_complete"] is False
    # The daily AI budget is spent: rules only.
    monkeypatch.setattr(guard, "spend", lambda: False)
    _turn(client, "paudhe ko sunlight chahiye khana")
    assert len(asked) == 1
