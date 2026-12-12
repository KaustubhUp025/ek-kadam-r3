"""Deterministic draft stitcher for the A8 answer page.

No model. Takes the learner's accepted words for each link (the latest attempt, or the
Save-partial snapshot; sheets.attempt_link replaces, never appends) and:
1. Strips hesitation sounds (um, hmm) anywhere, and discourse fillers (matlab, toh, woh)
   only at the start of a sentence, where they carry no meaning ("repo rate ka matlab hai" keeps it).
2. Capitalises only the first character of each sentence (RBI, SDF stay as said) and ends it
   with one full stop.
3. Tags each sentence with its source_link_id.
4. verify_no_new_facts: a provenance lock. Every word of a link's sentence must be one the learner
   said for that link. The passage is NOT part of the allowed words (B9, Gemini Neon, 11 Dec): it
   would let a stitcher bug slip in a textbook term the learner never said. A failing link falls
   back to its verbatim words; the other links keep their tidy sentence.

The honesty line stays true: every word comes from the learner. It proves where the words came
from, not that the answer is right (the slot check decided that).
"""
from __future__ import annotations

import re

from .engine import tokens, normalize

# Sounds of thinking: never words, so they go anywhere.
HESITATIONS = {"um", "umm", "uh", "uhh", "hmm", "hm", "er", "ah", "aa", "अम्म", "हम्म"}
# Discourse words: fillers at the start of a sentence, real words inside one.
DISCOURSE = {"matlab", "woh", "wo", "toh", "मतलब", "वो", "तो"}

_HESITATION = re.compile(
    r"(?<![\wऀ-ॿ])(" + "|".join(re.escape(f) for f in sorted(HESITATIONS, key=len, reverse=True))
    + r")(?![\wऀ-ॿ])[,.]?", re.IGNORECASE)
_SENTENCE_END = re.compile(r"(?<=[.!?।])\s+")


def _drop_leading_discourse(sentence: str) -> str:
    words = sentence.split()
    while words and normalize(words[0]) in DISCOURSE:
        words = words[1:]
    return " ".join(words)


def strip_fillers(text: str) -> str:
    """Remove hesitations anywhere and discourse fillers at the start of each sentence."""
    cleaned = re.sub(r"\s{2,}", " ", _HESITATION.sub("", text)).strip()
    parts = [_drop_leading_discourse(p.strip(" ,")) for p in _SENTENCE_END.split(cleaned)]
    return " ".join(p for p in parts if p).strip()


def sentence_case(text: str) -> str:
    """Capitalise the first character of each sentence (the rest stays as said) and end with one stop."""
    sentences = [s for s in _SENTENCE_END.split(text.strip()) if s]
    out = " ".join(s[0].upper() + s[1:] for s in sentences)
    out = out.rstrip(" ,;:")
    return out if not out or out[-1] in ".!?।" else out + ("।" if re.search(r"[ऀ-ॿ]$", out) else ".")


def stitch(links: list[dict]) -> list[dict]:
    """Draft sentences from each link's accepted words: [{text, source_link_id}] for non-empty links."""
    result: list[dict] = []
    for link in links:
        raw = link.get("spoken_text", "").strip()
        if not raw:
            continue
        cleaned = strip_fillers(raw)
        if not cleaned:
            continue
        result.append({"text": sentence_case(cleaned), "source_link_id": link["link_id"]})
    return result


def _said(link: dict) -> set[str]:
    return set(tokens(normalize(link.get("spoken_text", ""))))


def sentence_is_theirs(sentence: dict, link: dict) -> bool:
    """Every word of the sentence was said by the learner for this link."""
    said = _said(link)
    return all(token in said for token in tokens(normalize(sentence["text"])))


def verify_no_new_facts(draft_sentences: list[dict], links: list[dict]) -> bool:
    """True when every sentence uses only words the learner said for its own link."""
    by_id = {link["link_id"]: link for link in links}
    return all(s["source_link_id"] in by_id and sentence_is_theirs(s, by_id[s["source_link_id"]])
               for s in draft_sentences)


def build_draft(sheet: dict, tries: dict[int, int] | None = None) -> dict:
    """The A8 draft for a 16+ sheet.

    Returns {sentences: [{text, source_link_id, verbatim}], verified, path: [{link_id, label, status,
    clue_used, max_clue_rung, tries}]}. `tries` (attempts per link, from the session log) is metadata
    for the "How you got here" list; it never changes the learner's text.
    """
    links = sheet.get("links", [])
    by_id = {link["link_id"]: link for link in links}
    sentences = []
    for s in stitch(links):
        link = by_id[s["source_link_id"]]
        if sentence_is_theirs(s, link):
            sentences.append({**s, "verbatim": False})
        else:   # per link: only this one falls back to exactly what was said
            sentences.append({"text": link.get("spoken_text", "").strip(), "source_link_id": link["link_id"],
                              "verbatim": True})
    verified = not any(s["verbatim"] for s in sentences)

    tries = tries or {}
    path = [{"link_id": l["link_id"], "label": l.get("label", ""), "status": l["status"],
             "clue_used": l.get("max_clue_rung", 0) > 0, "max_clue_rung": l.get("max_clue_rung", 0),
             "tries": tries.get(l["link_id"], 0)}
            for l in links]

    return {"sentences": sentences, "verified": verified, "path": path}
