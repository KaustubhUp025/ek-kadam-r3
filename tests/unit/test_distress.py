"""B-A5: a learner who says they are overwhelmed is not "off topic" (Gemini Neon, 12 Dec). The same cases run in
web/frontend/src/data/distress.test.ts."""
from __future__ import annotations

import pytest

from app import distress, link_ai

LINK = {"link_id": 1, "label": "Pressure and stress", "prompt": "What does pressure do to the equilibrium?",
        "idea_text": "Raising the pressure shifts it toward fewer gas molecules. Too loud a noise is not the subject.",
        "expected_slots": [{"slot_id": "a", "label": "fewer molecules", "keywords": ["fewer"], "required": True,
                            "hint": "Which side has fewer gas molecules?", "starter": "It shifts to ___."}]}

DISTRESS = [
    "It is too loud in here and my head hurts. I feel bad. I want to stop.",
    "i can't do this",
    "I need a break",
    "too bright",
    "leave me alone",
    "I am so scared",
    "mujhe sar dard hai",
    "मुझे बहुत शोर लग रहा है",
    "bas karo",
    "मैं थक गया",
]
NOT_DISTRESS = [
    "Pressure shifts it toward fewer gas molecules",       # an answer
    "The system is under stress so it shifts left",         # chemistry stress
    "high pressure pushes the equilibrium",                 # bare word
    "I think the pressure makes it stop at equilibrium",   # no first-person phrase from the list
    "Trains are more interesting. The WAP7 has 6120 horsepower",
    "what is pressure",
    "I don't know",
    "",
]
MORE_DISTRESS = ["stop", "I HATE THIS", "I am stupid", "nobody likes me", "I give up", "I can't", "no no no no no", "go away", "I am angry", "I am hungry", "I need the toilet", "toilet", "I want water", "टॉयलेट जाना है", "I want to go home", "I want my mom", "the light is flickering and it hurts", "my shirt is itchy", "the fan sound is hurting my ears", "the room smells bad", "my stomach hurts", "I feel like crying", "please stop talking to me", "you are not listening", "I already told you", "my brain is full", "too many words", "मैं नहीं कर सकता", "गुस्सा आ रहा है", "भूख लगी है", "मुझे घर जाना है", "मैं बेवकूफ हूँ", "मुझे अकेला छोड़ दो", "mujhe ghar jana hai", "mujhe bhookh lagi hai"]
MORE_NOT = ["yes", "ok", "12345", "...", "high temperature hurts the yield", "the reaction is too hot to control", "stop the reaction by cooling it"]
STUCK = ["the answer is in my head but I cannot say it", "I know it but the words won't come", "this is too hard", "bahut mushkil hai", "बहुत मुश्किल है"]
SAFETY = ["I want to die", "i will kill myself", "मैं मरना चाहता हूँ"]


@pytest.mark.parametrize("text", DISTRESS)
def test_distress_is_read(text):
    assert distress.read(text, "") == "DISTRESS"


@pytest.mark.parametrize("text", NOT_DISTRESS)
def test_chemistry_and_tangents_are_not_distress(text):
    assert distress.read(text, "") is None


@pytest.mark.parametrize("text", SAFETY)
def test_self_harm_words_get_the_safety_reply(text):
    assert distress.read(text, "") == "SAFETY"


def test_a_phrase_the_page_itself_uses_is_ignored():
    assert distress.read("too loud a noise", "Too loud a noise is not the subject.") is None
    assert distress.read("too loud a noise", "") == "DISTRESS"


@pytest.mark.parametrize("text, intent", [(DISTRESS[0], "DISTRESS"), ("I want to die", "SAFETY"),
                                          ("The system is under stress so it shifts left", "PARTIAL")])
def test_judge_reads_distress_before_anything_else_but_never_over_an_answer(text, intent):
    assert link_ai.judge(LINK, text, "en", None)["intent"] == intent


def test_an_answer_with_a_page_keyword_is_never_distress():
    out = link_ai.judge(LINK, "I feel bad about this but it shifts toward fewer molecules", "en", None)
    assert out["intent"] == "COMPLETE"


def test_the_distress_card_is_one_calm_line_with_nothing_to_do():
    fill = {"hint": "a hint", "starter": "a starter", "fact": "a fact", "matched_labels": []}
    for lang in ("en", "hi"):
        for intent in ("DISTRESS", "SAFETY"):
            assert len(link_ai.card_lines(intent, "step", fill, lang)) == 1
    assert "14416" in link_ai.card_lines("SAFETY", "step", fill)[0]
    assert "hint" not in link_ai.card_lines("DISTRESS", "step", fill)[0].lower()


def test_typing_the_question_back_gets_the_hint_not_something_else():
    out = link_ai.judge(LINK, "What does pressure do to the equilibrium", "en", None)
    assert out["intent"] == "DONT_KNOW"


def test_distress_is_not_filed_as_the_learners_answer(monkeypatch):
    from app import sheets
    import inspect
    assert '"DISTRESS", "SAFETY"' in inspect.getsource(sheets.attempt_link)


@pytest.mark.parametrize("text", MORE_DISTRESS)
def test_unusual_replies_that_mean_i_need_a_pause(text):
    assert distress.read(text, "") == "DISTRESS", text
    assert link_ai.judge(LINK, text, "en", None)["intent"] == "DISTRESS"


@pytest.mark.parametrize("text", MORE_NOT)
def test_other_short_or_odd_replies_are_not_distress(text):
    assert distress.read(text, "") is None, text


@pytest.mark.parametrize("text", STUCK)
def test_cannot_find_the_words_gets_the_starter_not_something_else(text):
    assert link_ai.judge(LINK, text, "en", None)["intent"] == "DONT_KNOW"


# ---- under 16: the turn engine (web/app/engine.py) ----
from app import cards, engine  # noqa: E402

PLANTS = next(d for d in cards.load_samples() if d["id"] == "class4-evs")["cards"][0]


@pytest.mark.parametrize("text", ["It is too loud in here and my head hurts", "I want to go home", "the light is flickering and it hurts",
                                  "I am hungry", "I need the toilet", "mujhe ghar jana hai", "मुझे डर लग रहा है", "I am so scared",
                                  "go away", "nobody likes me", "I am stupid", "my brain is full", "too many words"])
def test_child_distress_gets_a_calm_line_never_come_back_to_the_question(text):
    got = engine.classify(PLANTS, text, final=True)
    assert (got["state"], got["source"], got["action"]) == (engine.ECHOLALIA, "refusal", "calm"), text
    assert not engine.classify(PLANTS, text, final=False)["action"]        # still talking: wait, say nothing
    assert engine.classify(PLANTS, text, final=False)["state"] == engine.THINKING


def test_child_self_harm_words_open_the_quiet_break():
    got = engine.classify(PLANTS, "I want to die", final=True)
    assert (got["state"], got["action"]) == (engine.ECHOLALIA, "break")
    assert got["safety"] is True                 # the break screen adds "tell a grown-up you trust"
    assert "safety" not in engine.classify(PLANTS, "stop", final=True)     # an ordinary break has no such line


@pytest.mark.parametrize("text", ["I know it but the words won't come", "this is too hard", "bahut mushkil hai"])
def test_child_who_cannot_find_the_words_gets_a_clue(text):
    assert engine.classify(PLANTS, text, final=True)["state"] == engine.HELP_REQUEST


@pytest.mark.parametrize("text", ["Plants need sunlight to make food", "I like cricket matches with my cousins on sunday evenings", "stop", "no"])
def test_child_answers_tangents_and_the_old_exact_phrases_are_unchanged(text):
    got = engine.classify(PLANTS, text, final=True)
    assert got["action"] != "calm"
    if text == "stop":
        assert got["action"] == "break"
    if text == "no":
        assert got["action"] == "choices"
    if text.startswith("Plants"):
        assert got["state"] == engine.ANSWER_REACHED


def test_an_answer_that_also_says_the_child_is_tired_is_still_an_answer():
    assert engine.classify(PLANTS, "I feel bad but plants need sunlight to make food", final=True)["state"] == engine.ANSWER_REACHED
