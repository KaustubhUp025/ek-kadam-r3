"""Doubt creation and the pause lock for 16+ links (A7-doubt).

When a learner asks a doubt on a link:
1. The link gets paused_by_doubt_id (attempt returns 409 while open).
2. The doubt is created with the learner's question.
3. The answer is a cached gloss, else a Gemini explanation (doubt_ai) when the caller allows AI,
   else the fixed stub. Whatever the source, leak_guard checks the exact text shown, against this
   link and every other unfinished link on the sheet. A word the learner typed may be explained.
4. Resume clears the pause lock.
"""
from __future__ import annotations

from typing import Callable, Optional

from . import doubt_ai, leak_guard
from .workbook import new_id


def _others(sheet: dict, link: dict, question: str) -> list[dict]:
    """The sheet's other unfinished links, as leak_guard reads them: explaining a word on step 1 must
    not hand over step 2. A keyword the learner typed, or one already on screen here, gives nothing
    away, so it is left out; forbidden phrases always count."""
    seen = " ".join((question, link.get("prompt", ""), link.get("idea_text", "")))
    return [leak_guard.without_seen(other, seen) for other in sheet.get("links", [])
            if other.get("link_id") != link["link_id"] and other.get("status") != "done"]


def _answer(question: str, sheet: dict, link: dict, lang: str,
            allow_ai: Optional[Callable[[], bool]]) -> tuple[str, str, bool]:
    """(short answer, example, was anything blocked by the leak guard?)"""
    others = _others(sheet, link, question)
    # On this link only the learner's own words are let through, not the prompt's or the idea's.
    own = leak_guard.without_seen(link, question)

    def leaks(text: str) -> bool:
        return any(leak_guard.check_reply(text, one)[1] for one in (own, *others))

    gloss = leak_guard.cached_gloss(question, lang)
    if gloss:
        draft = {"meaning": gloss, "example": ""}
    else:
        # Asked only now, so a cached gloss never uses up the family's AI allowance.
        prompts = [link.get("prompt", ""), *(o.get("prompt", "") for o in others)]
        draft = (doubt_ai.explain(question, link, lang, prompts)
                 if allow_ai is not None and allow_ai() else None)
    if draft is None:
        return leak_guard.stub(lang), "", False
    meaning, example = draft["meaning"], draft["example"]
    # Checked before trimming, so a leak in a sentence that would be cut still counts.
    if leaks(meaning):
        return leak_guard.stub(lang), "", True
    meaning = leak_guard.check_reply(meaning, own)[0]
    if example and leaks(f"{meaning} {example}"):   # a good meaning is kept without its example
        return meaning, "", True
    return meaning, leak_guard.check_reply(example, own)[0], False


def make_doubt(sheet: dict, link: dict, question_text: str, via_wispr: bool = False, lang: str = "en",
               allow_ai: Optional[Callable[[], bool]] = None) -> tuple[dict, bool]:
    """(doubt dict, leak_blocked). Does NOT store it; the caller does that.
    allow_ai checks the AI gate and counts one call; without it no model is used."""
    answer, example, blocked = _answer(question_text, sheet, link, lang, allow_ai)
    return {
        "doubt_id": new_id("d"),
        "sheet_id": sheet["sheet_id"],
        "link_id": link["link_id"],
        "question_text": question_text[:1000],
        "via_wispr": via_wispr,
        "short_answer": answer,
        "example": example,
        "saved_to_glossary": False,
    }, blocked


def create_doubt(sheet: dict, link: dict, question_text: str, via_wispr: bool = False,
                 lang: str = "en", allow_ai: Optional[Callable[[], bool]] = None) -> dict:
    """make_doubt without the leak flag."""
    return make_doubt(sheet, link, question_text, via_wispr, lang, allow_ai)[0]


def can_ask_doubt(link: dict) -> bool:
    """A doubt can only be asked when the link is not already paused by another doubt."""
    return not link.get("paused_by_doubt_id")
