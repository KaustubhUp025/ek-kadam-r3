"""16+ link state machine and rules-only slot matcher.

A 16+ sheet has 4 links. Each link moves through: next → now → partial | done.
The slot matcher compares the learner's spoken text to the link's expected_slots
using keyword matching. No model, no audio, no answer leaking.
"""
from __future__ import annotations

import re
from typing import Literal

from .engine import contains_phrase, content_words, tokens
from .leak_guard import check_reply

MatchResult = Literal["COMPLETE", "PARTIAL_ONE_LEFT", "NEED_CLUE"]


def match_slots(link: dict, text: str) -> dict:
    """Match the learner's words against the link's expected slots.

    Returns {result, matched, missing_count, missing_prompt, matched_quote}.
    matched: slot_ids the learner covered. missing_prompt: the first missing slot's label.
    matched_quote: a short phrase from the text that hit a keyword (for the reflection card).
    """
    slots = link.get("expected_slots", [])
    if not slots:
        return {"result": "COMPLETE", "matched": [], "missing_count": 0,
                "missing_prompt": "", "matched_quote": ""}

    matched_ids: list[str] = []
    matched_quote = ""
    first_missing_label = ""

    for slot in slots:
        hit = any(kw and contains_phrase(text, kw) for kw in slot.get("keywords", []))
        if hit:
            matched_ids.append(slot["slot_id"])
            if not matched_quote:
                for kw in slot.get("keywords", []):
                    if kw and contains_phrase(text, kw):
                        matched_quote = kw
                        break
        elif slot.get("required", True) and not first_missing_label:
            first_missing_label = slot.get("label", "")

    required = [s for s in slots if s.get("required", True)]
    missing = [s for s in required if s["slot_id"] not in matched_ids]

    if not missing:
        result: MatchResult = "COMPLETE"
    elif len(missing) == 1:
        result = "PARTIAL_ONE_LEFT"
    else:
        result = "NEED_CLUE"

    return {
        "result": result,
        "matched": matched_ids,
        "missing_count": len(missing),
        "missing_prompt": first_missing_label,
        "matched_quote": matched_quote,
    }


def advance_link(sheet: dict, link_id: int, new_status: str) -> dict:
    """Move a link to a new status and auto-advance the active link if needed.

    Returns the patch to apply to the sheet (via store.update_sheet).
    """
    links = list(sheet.get("links", []))
    idx = next((i for i, l in enumerate(links) if l["link_id"] == link_id), None)
    if idx is None:
        raise ValueError(f"Link {link_id} not found")

    link = dict(links[idx])
    link["status"] = new_status
    links[idx] = link

    patch: dict = {"links": links}

    if new_status in ("done", "partial"):
        nxt = next((i for i in range(len(links)) if links[i]["status"] == "next"), None)
        # test5: with no "next" link left, go back to a link saved as partial, so the learner can finish it.
        back = next((i for i in range(len(links)) if i != idx and links[i]["status"] == "partial"), None)
        if nxt is not None:
            links[nxt] = {**links[nxt], "status": "now"}
            patch["active_link_idx"] = nxt
        elif back is not None:
            patch["active_link_idx"] = back
        elif new_status == "done":
            done_count = sum(1 for l in links if l["status"] == "done")
            if done_count == len(links):
                patch["status"] = "completed"

    return patch


def split_text_into_links(text: str, n: int = 4) -> list[str]:
    """Split a 16+ pasted text into n roughly equal chunks by sentence boundaries."""
    sentences = re.split(r'(?<=[.!?।])\s+', text.strip())
    sentences = [s.strip() for s in sentences if s.strip()]
    if len(sentences) <= n:
        return sentences + [""] * (n - len(sentences))

    per_chunk = len(sentences) / n
    chunks: list[str] = []
    start = 0
    for i in range(n):
        end = round(per_chunk * (i + 1))
        if i == n - 1:
            end = len(sentences)
        chunk = " ".join(sentences[start:end])
        chunks.append(chunk)
        start = end
    return chunks


# ---------- B5: a 16+ sheet from a pasted page ----------

MAX_LINKS = 4
# Fixed learner copy for the rules fallback (no model). EN and HI, simple everyday Hindi.
OFFLINE_COPY = {
    "en": {"label": "Part {n}", "prompt": "Explain this part in your own words.",
           "clue": "Read this part again, slowly. Which word matters most?", "slot": "a key idea"},
    "hi": {"label": "हिस्सा {n}", "prompt": "इस हिस्से को अपने शब्दों में समझाइए।",
           "clue": "इस हिस्से को फिर से धीरे पढ़िए। कौन-सा शब्द सबसे ज़रूरी है?", "slot": "एक ज़रूरी बात"},
}


def _cut(value, most: int) -> str:
    return str(value or "").strip()[:most]


def links_offline(text: str, lang: str = "en") -> list[dict]:
    """Rules fallback: up to 4 sentence chunks; each asks the learner to explain it, and counts it
    done when they use the chunk's two longest content words. No model, no answer key from outside
    the page itself."""
    copy = OFFLINE_COPY.get(lang, OFFLINE_COPY["en"])
    out: list[dict] = []
    for chunk in [c for c in split_text_into_links(text, MAX_LINKS) if c.strip()]:
        words = sorted({w for w in content_words(chunk) if len(w) > 3}, key=lambda w: (-len(w), w))[:2]
        if not words:
            continue
        n = len(out) + 1
        out.append({
            "label": copy["label"].format(n=n), "idea_title": copy["label"].format(n=n),
            "prompt": copy["prompt"], "idea_text": _cut(chunk, 500),
            "expected_slots": [{"slot_id": f"s{n}{j}", "label": copy["slot"], "keywords": [w], "required": True}
                               for j, w in enumerate(words, start=1)],
            "forbidden_answer_phrases": [], "clues": [copy["clue"]],
        })
    return out


def clean_links(raw: list) -> list[dict]:
    """Make model-written links safe to store. Drops a link with no prompt or no slot, a keyword the
    prompt already says, a prompt that states a forbidden phrase, and any clue that would leak a
    keyword or forbidden phrase (the same rule leak_guard.check_reply uses for doubt answers)."""
    out: list[dict] = []
    for item in raw if isinstance(raw, list) else []:
        if not isinstance(item, dict) or len(out) >= MAX_LINKS:
            continue
        prompt = _cut(item.get("prompt"), 500)
        forbidden = [p for p in (_cut(x, 500) for x in (item.get("forbidden_answer_phrases") or [])[:8]) if p]
        if not prompt or any(contains_phrase(prompt, f) for f in forbidden):
            continue
        n = len(out) + 1
        slots = []
        for j, slot in enumerate((item.get("expected_slots") or [])[:3], start=1):
            if not isinstance(slot, dict):
                continue
            keywords = [k for k in (_cut(x, 80).lower() for x in (slot.get("keywords") or [])[:10])
                        if k and not contains_phrase(prompt, k)]
            if keywords:
                slots.append({"slot_id": f"s{n}{j}", "label": _cut(slot.get("label"), 80) or f"idea {j}",
                              "keywords": keywords, "required": True,
                              "hint": _cut(slot.get("hint"), 300), "starter": _cut(slot.get("starter"), 300)})
        if not slots:
            continue
        link = {"label": _cut(item.get("label"), 80) or f"Step {n}",
                "idea_title": _cut(item.get("idea_title"), 500), "prompt": prompt,
                "idea_text": _cut(item.get("idea_text"), 500), "expected_slots": slots,
                "forbidden_answer_phrases": forbidden}
        link["clues"] = [c for c in (_cut(x, 500) for x in (item.get("clues") or [])[:3])
                         if c and not check_reply(c, link)[1]]
        # The next-step lines follow the clues' rule: none may hand over an expected idea.
        safe = lambda text: "" if check_reply(text, link)[1] else text   # noqa: E731
        link["expected_slots"] = [{**s, "hint": safe(s["hint"]), "starter": safe(s["starter"])} for s in slots]
        link["quick_fact"] = safe(_cut(item.get("quick_fact"), 300))
        out.append(link)
    return out
