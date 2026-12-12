"""S-B practice packs: card_mode, the open-expressive rules, and the two skill decks."""
import pytest

from app import cards, engine
from app.engine import ANSWER_REACHED, ECHOLALIA, HELP_REQUEST, OFF_TOPIC_DRIFT, THINKING

DECKS = {d["id"]: d for d in cards.load_samples()}
HELP = DECKS["practice-help"]["cards"]
BUS, COOKER, SEED = DECKS["practice-recall"]["cards"]


def state(card, text, final=True, grace=False):
    return engine.classify(card, text, final=final, grace=grace)


def test_skill_decks_load_and_validate():
    for deck_id, mode in (("practice-help", "rubric"), ("practice-recall", "open_expressive")):
        deck = DECKS[deck_id]
        assert deck["kind"] == "skill" and len(deck["cards"]) == 3
        for card in deck["cards"]:
            assert cards.Card.model_validate(card).card_mode == mode
            assert not [w for w in cards.leak_warnings(card) if not w.startswith("The last")]


def test_old_cards_default_to_rubric():
    old = DECKS["class4-evs"]["cards"][0]
    assert "card_mode" not in old
    assert cards.Card.model_validate(old).card_mode == "rubric"
    assert engine.asked(old) == old["question_literal"]


def test_card_mode_survives_the_turn_schema():
    again = cards.Card.model_validate_json(cards.Card.model_validate(BUS).model_dump_json())
    assert again.card_mode == "open_expressive"


def test_only_the_ask_counts_as_an_echo_on_a_story_card():
    assert engine.asked(BUS) == "What happened to the bus, and why?"


@pytest.mark.parametrize("card, text", [
    (BUS, "the bus came late because it was raining"),
    (BUS, "it was late"),                                   # short, but names an anchor
    (BUS, "baarish ki wajah se bus der se aayi"),
    (COOKER, "the whistle was too loud"),
    (SEED, "she put the seed in soil then gave water"),
    (SEED, "मीरा ने बीज लगाया और पानी दिया"),
])
def test_a_retelling_in_own_words_is_the_answer(card, text):
    result = state(card, text)
    assert result["state"] == ANSWER_REACHED and result["source"] == "open"


def test_open_answer_can_close_mid_turn():
    assert state(BUS, "the bus was late because of the rain", final=False)["state"] == ANSWER_REACHED


def test_open_dangling_clause_waits():
    assert state(SEED, "Meera put the seed in the pot and", final=False)["state"] == THINKING


def test_open_short_answer_gets_one_grace_window_then_is_kept():
    assert state(COOKER, "because it hurt")["state"] == ANSWER_REACHED   # "hurt" is an anchor
    first = state(COOKER, "he did not like it")
    assert first["state"] == THINKING and first["source"] == "dangling"
    assert state(COOKER, "he did not like it", grace=True)["state"] == ANSWER_REACHED


def test_every_sample_card_passes_the_turn_schema():
    # /api/turn validates the card the browser sends back; a sample that fails it is a 400.
    for deck in DECKS.values():
        for card in deck["cards"]:
            cards.Card.model_validate_json(cards.Card.model_validate(card).model_dump_json())


def test_open_drift_help_and_echo_are_not_answers():
    assert state(BUS, "I like cricket matches with my cousins on sunday evenings")["state"] == OFF_TOPIC_DRIFT
    assert state(BUS, "I don't know, help me")["state"] == HELP_REQUEST
    assert state(BUS, "what happened to the bus and why")["state"] == ECHOLALIA


@pytest.mark.parametrize("card, text", [
    (HELP[0], "please say it again"), (HELP[0], "phir se boliye"),
    (HELP[1], "what does this word mean"), (HELP[1], "iska matlab kya hai"),
    (HELP[2], "can I take a break"), (HELP[2], "bahut shor hai"),
])
def test_help_scripts_accept_broad_phrasings(card, text):
    assert state(card, text)["state"] == ANSWER_REACHED


def test_rubric_cards_unchanged_by_open_rules():
    evs = DECKS["class4-evs"]["cards"][0]
    assert state(evs, "they need it to make food")["state"] == ANSWER_REACHED
    assert state(evs, "why do green plants need sunlight")["state"] == ECHOLALIA
    assert state(evs, "for food")["source"] != "dangling"


@pytest.mark.parametrize("card", [BUS, COOKER, SEED])
def test_reciting_the_story_is_an_echo_not_an_answer(card):
    """Review T1: word-for-word recitation of a recall story is echolalia, decided once finished."""
    story = card["question_literal"]
    assert engine.classify(card, story, [], final=True)["state"] == ECHOLALIA
    assert engine.classify(card, story, [], final=False)["state"] == THINKING


@pytest.mark.parametrize("text", [
    "The school bus came late because it was raining hard.",
    "Riya waited with her umbrella and the bus came late because it was raining hard",
    "It was raining hard, so the school bus came late.",   # Neon re-check: quoting the one answering sentence
])
def test_a_retelling_with_story_words_is_still_the_answer(text):
    assert engine.classify(BUS, text, [], final=True)["state"] == ANSWER_REACHED
