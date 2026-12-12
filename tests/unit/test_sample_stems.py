"""Every sample card has a literal sentence to finish for clue 3, and none of them gives the answer away."""
from app import cards


def test_every_sample_card_has_a_safe_sentence_to_finish():
    for deck in cards.load_samples():
        for card in deck["cards"]:
            stem = card["scaffolding_ladder"].get("rung_3_cloze_stem", "")
            assert stem.count("___") == 1, (deck["id"], card["card_id"])
            assert not [w for w in cards.leak_warnings(card) if w.startswith("The sentence")], (deck["id"], card["card_id"])
