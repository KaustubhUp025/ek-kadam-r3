"""Card schema, answer-leak check, and the keyless text-to-card fallback."""
from __future__ import annotations

import hashlib
import json
import re
from pathlib import Path
from typing import Annotated, Literal

from pydantic import BaseModel, Field

from .engine import contains_phrase, content_words, normalize, stem

SAMPLES = Path(__file__).resolve().parent.parent / "samples"

ICONS = ["leaf", "moon", "cloud", "sun", "water", "food", "home", "book", "number", "animal",
         "person", "star", "bird", "fish", "car", "hose"]


# Every field is bounded: cards arrive from browsers and from a model.
Word = Annotated[str, Field(max_length=80)]
Words = Annotated[list[Word], Field(max_length=25)]
Line = Annotated[str, Field(max_length=500)]
# A reading passage (poem, story, notice) the questions refer to: copied from the page, shown above the question.
Passage = Annotated[str, Field(max_length=1200)]
# Accepted-answer words: a help script needs a broad EN/Hinglish/HI synonym bucket.
Bucket = Annotated[list[Word], Field(max_length=40)]


class TapChoice(BaseModel):
    label: Word
    icon: Word = "star"


class Rubric(BaseModel):
    text: Line = ""
    required: list[Bucket] = Field(default_factory=list, max_length=5)


class Ladder(BaseModel):
    rung_1_highlights: Words = Field(default_factory=list)
    rung_2_similar_example: Line = ""
    rung_3_narrow_choices: Words = Field(default_factory=list)
    # Clue 3 as a literal sentence with the key word left blank ("___"). Empty on older cards.
    rung_3_cloze_stem: Line = ""


class Card(BaseModel):
    card_id: Word
    subject: Word = "Homework"
    question_literal: Line
    passage: Passage = ""
    ncert_keywords: Words = Field(default_factory=list)
    concept_rubric: Rubric = Field(default_factory=Rubric)
    tap_choices: list[TapChoice] = Field(default_factory=list, max_length=6)
    scaffolding_ladder: Ladder = Field(default_factory=Ladder)
    # "rubric": the answer must name a rubric idea. "open_expressive": any complete, on-topic
    # sentence is the answer (story recall, explain why). Old cards have no field: rubric.
    card_mode: Literal["rubric", "open_expressive"] = "rubric"
    parent_approved: bool = False


def leak_warnings(card: dict) -> list[str]:
    """Flag answer words that appear in hints the child sees before choosing."""
    question = card.get("question_literal", "")
    answers = [term for group in card.get("concept_rubric", {}).get("required", [])
               for term in group if not contains_phrase(question, term)]
    ladder = card.get("scaffolding_ladder", {})
    example = ladder.get("rung_2_similar_example", "")
    warnings = []
    leaked = sorted({a for a in answers if contains_phrase(example, a)})
    if leaked:
        warnings.append("The example hint gives away: " + ", ".join(leaked))
    highlighted = [h for h in ladder.get("rung_1_highlights", [])
                   if not contains_phrase(question, h)]
    if highlighted:
        warnings.append("Highlights must be words from the question: " + ", ".join(highlighted))
    stem = ladder.get("rung_3_cloze_stem", "")
    if stem:
        given = sorted({a for a in answers if contains_phrase(stem.replace("___", " "), a)})
        if given:
            warnings.append("The sentence to finish gives away: " + ", ".join(given))
        if "___" not in stem:
            warnings.append("The sentence to finish needs a blank (___) where the answer goes.")
    if ladder.get("rung_3_narrow_choices"):
        warnings.append("The last hint narrows to 2 choices, one of them correct. Check it.")
    return warnings


def clean_cards(raw: list[dict]) -> list[dict]:
    """Validate model or user cards, drop broken ones and unsafe hint text."""
    out = []
    seen: set[str] = set()
    for item in raw or []:
        if not isinstance(item, dict) or not str(item.get("question_literal", "")).strip():
            continue
        key = normalize(str(item["question_literal"]))
        if key in seen:
            continue
        seen.add(key)
        number = len(out) + 1
        item = {**item, "card_id": f"q{number}"}
        try:
            card = Card.model_validate(item).model_dump()
        except ValueError:
            card = blank_card(number, str(item["question_literal"]))
        card["parent_approved"] = False
        # Models list the right choice first; a child would learn to tap the first picture.
        card["tap_choices"] = sorted(card["tap_choices"][:3], key=lambda c: hashlib.sha256(
            (card["question_literal"] + c["label"]).encode()).hexdigest())
        # A word already in the question is not evidence of an answer.
        rubric = card["concept_rubric"]
        groups = [list(dict.fromkeys(t for t in group
                                     if not contains_phrase(card["question_literal"], t)))
                  for group in rubric["required"]]
        rubric["required"] = [g for g in groups if g]
        ladder = card["scaffolding_ladder"]
        ladder["rung_3_narrow_choices"] = ladder["rung_3_narrow_choices"][:2]
        repeats = normalize(ladder["rung_2_similar_example"]).startswith(key)
        if repeats or any(w.startswith("The example hint") for w in leak_warnings(card)):
            ladder["rung_2_similar_example"] = ""
        if any(w.startswith("The sentence to finish") for w in leak_warnings(card)):
            ladder["rung_3_cloze_stem"] = ""
        ladder["rung_1_highlights"] = [h for h in ladder["rung_1_highlights"]
                                       if contains_phrase(card["question_literal"], h)]
        out.append(card)
    return out


def split_questions(text: str) -> list[str]:
    """Split pasted or dictated homework into separate questions."""
    marked = re.sub(r"(?i)\b(?:question|prashn|q)\s*(?:number\s*)?(?:\d+|one|two|three|four|five)"
                    r"\s*[\.\):,\-]?", "\n", text or "")
    marked = re.sub(r"(?:(?<=\s)|^)\d{1,2}[\.\)]\s+", "\n", marked)
    marked = re.sub(r"(?<=[\?।])\s+", "\n", marked)
    parts = [p.strip(" ;,.-\t") for p in re.split(r"[\n;]+", marked)]
    return [p for p in parts if len(p.split()) >= 3][:8]


def blank_card(number: int, question: str) -> dict:
    """A safe card that needs no model. The parent can add choices and answers."""
    question = question.strip()[:500]
    words = [w[:80] for w in dict.fromkeys(content_words(question))][:4]
    return Card(
        card_id=f"q{number}",
        question_literal=question,
        ncert_keywords=words,
        scaffolding_ladder=Ladder(
            # No clue 2 text of its own: each screen shows its translated fallback, so a Hindi sheet
            # never gets an English clue (B8).
            rung_1_highlights=words,
        ),
    ).model_dump()


def compile_offline(text: str) -> list[dict]:
    return [blank_card(i, q) for i, q in enumerate(split_questions(text), start=1)]


_INSTRUCTION = re.compile(
    r"(?i)^(why|what|how|when|where|which|who|name|write|use|place|label|match|circle|fill|draw|"
    r"list|count|colou?r|tick|read|add|solve|find|complete|choose|make)\b")


def on_the_page(question: str, transcript: list[str]) -> bool:
    """True when nearly all of a question's words are in the text read from the photo."""
    page = " ".join(transcript)
    letters = [c for c in page if c.isalpha()]
    if not letters:
        return False
    if sum(c.isascii() for c in letters) < len(letters) / 2:
        return True   # cards are in English, so a Hindi page cannot be compared word by word
    seen = {stem(w) for w in content_words(page)}
    words = {stem(w) for w in content_words(question)}
    return bool(words) and len(words & seen) >= 0.8 * len(words)


def cards_from_page(made: list[dict], transcript: list[str]) -> tuple[list[dict], bool]:
    """Keep only cards whose question is on the page. A model may invent questions for a
    worksheet that has none. If nothing is left, copy the page's own instructions instead.
    Returns (cards, copied)."""
    kept = [c for c in made if on_the_page(c["question_literal"], transcript)]
    if kept:
        return [{**c, "card_id": f"q{i}"} for i, c in enumerate(kept, start=1)], False
    lines = [re.sub(r"^\s*(?:\d{1,2}|[a-z])[\.\)]\s*", "", line).strip() for line in transcript]
    asked = [line for line in lines if len(line.split()) >= 3 and "|" not in line
             and not re.match(r"(?i)(name|date|class|roll)\b[^?]*(:|__)", line)   # form blanks
             and (line.endswith("?") or _INSTRUCTION.match(line))]
    return [blank_card(i, q) for i, q in enumerate(asked[:6], start=1)], True


def load_samples() -> list[dict]:
    decks = []
    for path in sorted(SAMPLES.glob("*.json")):
        decks.append(json.loads(path.read_text(encoding="utf-8")))
    return decks
