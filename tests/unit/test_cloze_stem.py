from app.cards import clean_cards, leak_warnings


def _card(stem):
    return {"question_literal": "What happens to water when it is heated?",
            "concept_rubric": {"text": "boils", "required": [["steam", "vapour"]]},
            "tap_choices": [{"label": "steam", "icon": "cloud"}, {"label": "ice", "icon": "water"}, {"label": "mud", "icon": "star"}],
            "scaffolding_ladder": {"rung_1_highlights": ["water"], "rung_2_similar_example": "",
                                   "rung_3_narrow_choices": ["steam", "ice"], "rung_3_cloze_stem": stem}}


def test_good_stem_is_kept():
    card = clean_cards([_card("When water gets very hot, it turns into ___.")])[0]
    assert card["scaffolding_ladder"]["rung_3_cloze_stem"].endswith("___.")


def test_stem_that_gives_the_answer_is_dropped():
    card = clean_cards([_card("Hot water becomes steam, so it turns into ___.")])[0]
    assert card["scaffolding_ladder"]["rung_3_cloze_stem"] == ""


def test_stem_without_blank_is_dropped_and_warned():
    assert any("blank" in w for w in leak_warnings(_card("Hot water changes.")))
    assert clean_cards([_card("Hot water changes.")])[0]["scaffolding_ladder"]["rung_3_cloze_stem"] == ""


def test_old_cards_without_stem_still_load():
    raw = _card("")
    del raw["scaffolding_ladder"]["rung_3_cloze_stem"]
    assert clean_cards([raw])[0]["scaffolding_ladder"]["rung_3_cloze_stem"] == ""
