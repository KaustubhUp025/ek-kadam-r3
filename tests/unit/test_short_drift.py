import pytest

from app import cards, engine

PLANTS = cards.load_samples()[0]["cards"][0]


@pytest.mark.parametrize("said", ["cartoon dekhna hai", "mujhe game khelna hai", "I am hungry"])
def test_short_switch_off_phrases_are_drift(said):
    assert engine.looks_like_drift(PLANTS, said)


@pytest.mark.parametrize("said", ["I like cricket", "sunlight", "plants cartoon", "mujhe pata hai", "green leaves", "water"])
def test_short_interest_or_on_topic_answers_are_never_drift(said):
    assert not engine.looks_like_drift(PLANTS, said)
