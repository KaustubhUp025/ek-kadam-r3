"""Merge the Whisper transcript ("heard") with the Wispr Flow paste ("cleaned").

Wispr is the base. Where the two disagree, the card's keywords decide between
the two candidates. The merge never introduces a word that neither one produced.
"""
from __future__ import annotations

from difflib import SequenceMatcher

from .engine import FILLERS, card_vocabulary, normalize, stem

CORRECTION_MARKERS = ["no wait", "i mean", "sorry", "nahi nahi", "नहीं नहीं"]


def _split(text: str) -> tuple[list[str], list[str]]:
    words = (text or "").split()
    return words, [normalize(w) for w in words]


def _keyword_score(words: list[str], vocabulary: set[str]) -> int:
    return sum(1 for w in words for part in normalize(w).split() if stem(part) in vocabulary)


def merge(card: dict, heard: str, cleaned: str) -> dict:
    """Return {"text", "diff", "fillers_heard", "self_corrections"}."""
    heard_words, heard_keys = _split(heard)
    clean_words, clean_keys = _split(cleaned)
    fillers = sum(1 for k in heard_keys if k in FILLERS)
    corrections = sum(normalize(heard).count(m) for m in CORRECTION_MARKERS)
    stats = {"fillers_heard": fillers, "self_corrections": corrections}

    if not clean_words or not heard_words:
        return {"text": " ".join(clean_words or heard_words), "diff": [], **stats}

    vocabulary = card_vocabulary(card)
    merged: list[str] = []
    diff: list[dict] = []
    matcher = SequenceMatcher(a=heard_keys, b=clean_keys, autojunk=False)
    for op, a1, a2, b1, b2 in matcher.get_opcodes():
        left, right = heard_words[a1:a2], clean_words[b1:b2]
        if op == "equal":
            merged += right
            continue
        chosen = right
        if op == "replace" and _keyword_score(left, vocabulary) > _keyword_score(right, vocabulary):
            chosen = left
        merged += chosen
        diff.append({"op": op, "heard": " ".join(left), "cleaned": " ".join(right),
                     "chosen": " ".join(chosen)})
    return {"text": " ".join(merged), "diff": diff, **stats}
