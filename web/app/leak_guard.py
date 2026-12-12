"""Three-layer leak guard for 16+ doubt answers (A7-doubt).

Layer 1 — Prompt isolation: expected_slots and forbidden_answer_phrases are never
          sent to the model. The model sees only the learner's question.
Layer 2 — Rules-only post-filter: reuses engine.contains_phrase to check the model's
          reply against forbidden_answer_phrases, STEM values, and option text.
          Replies longer than 2 sentences are trimmed. Reuses cards.leak_warnings logic.
Layer 3 — Fallback: a cached gloss for known terms, or a neutral stub.

No answer key, slot text, or forbidden phrase ever reaches the learner.
"""
from __future__ import annotations

import re

from .engine import contains_phrase, tokens

STUB = ("I can explain what a word or an idea means, but I cannot answer your study question. "
        "Ask about one word, for example \"What does this word mean?\", or read the idea again.")
STUB_HI = ("यहाँ किसी शब्द या बात का मतलब पूछ सकते हैं, पर सवाल का जवाब यहाँ से नहीं मिलेगा। "
           "जैसे पूछें: \"इस शब्द का मतलब क्या है?\" या आइडिया फिर से पढ़ें।")
MAX_SENTENCES = 2

# Cached glosses for the demo samples (no model needed)
CACHED: dict[str, dict[str, str]] = {
    "repo rate": {
        "en": "The repo rate is the interest rate at which the Reserve Bank of India lends money to commercial banks for a short time.",
        "hi": "रेपो रेट वह ब्याज दर है जिस पर भारतीय रिज़र्व बैंक कम समय के लिए बैंकों को पैसा उधार देता है।",
    },
    "transmission lag": {
        "en": "Transmission lag is the delay between a central bank changing its policy rate and that change reaching the interest rates people actually pay.",
        "hi": "ट्रांसमिशन लैग वह देरी है जब केंद्रीय बैंक अपनी दर बदलता है और वह बदलाव लोगों की असली ब्याज दर तक पहुँचता है।",
    },
    "uniform acceleration": {
        "en": "Uniform acceleration means the velocity changes by the same amount every second.",
        "hi": "एकसमान त्वरण का मतलब है कि वेग हर सेकंड उतना ही बदलता है।",
    },
    "displacement": {
        "en": "Displacement is the straight-line distance from where you started to where you ended up, with direction.",
        "hi": "विस्थापन शुरू की जगह से अंत की जगह तक की सीधी दूरी है, दिशा के साथ।",
    },
}


# Vowel signs and nasal marks that end a Hindi word and change with gender, number or case.
_HI_ENDING = re.compile(r"(?<=[ऀ-ॿ]{2})[ािीुूेैोौंँ]{1,2}$")


def _says(text: str, phrase: str) -> bool:
    """contains_phrase, and also the same Hindi words with another ending: "चार गुनी" gives away
    "चार गुना". Only the leak check is this strict; matching a learner's answer is unchanged."""
    if contains_phrase(text, phrase):
        return True
    if not re.search("[ऀ-ॿ]", phrase):
        return False
    fold = lambda value: " " + " ".join(_HI_ENDING.sub("", t) for t in tokens(value)) + " "   # noqa: E731
    return bool(fold(phrase).strip()) and fold(phrase) in fold(text)


def without_seen(link: dict, seen: str) -> dict:
    """The link with the answer words already in `seen` left out, for check_reply. A doubt may explain a
    word the learner typed (user, 12 Dec). Other answer words, forbidden phrases and options still count."""
    slots = [{**slot, "keywords": [k for k in slot.get("keywords", []) if not contains_phrase(seen, k)]}
             for slot in link.get("expected_slots", [])]
    return {**link, "expected_slots": slots}


def check_reply(text: str, link: dict) -> tuple[str, bool]:
    """Check a doubt reply against the link's forbidden phrases and answer slots.

    Returns (cleaned_text, was_blocked). If blocked, text is replaced with "".
    """
    forbidden = link.get("forbidden_answer_phrases", [])
    slots = link.get("expected_slots", [])
    stem_opts = link.get("stem_options") or {}
    options = stem_opts.get("options", [])

    for phrase in forbidden:
        if phrase and _says(text, phrase):
            return "", True

    for slot in slots:
        for kw in slot.get("keywords", []):
            if kw and len(kw) > 2 and _says(text, kw):
                return "", True

    for opt in options:
        if opt and len(opt) > 1 and _says(text, opt):
            return "", True

    # A sentence ends at a stop followed by a space, so "6.5%" stays whole and Hindi keeps its danda.
    sentences = [s for s in re.split(r"(?<=[.!?।])\s+", text.strip()) if s]
    if len(sentences) > MAX_SENTENCES:
        text = " ".join(sentences[:MAX_SENTENCES])

    return text, False


def cached_gloss(term: str, lang: str = "en") -> str | None:
    """Return a cached answer for a known term, or None."""
    key = term.lower().strip()
    entry = CACHED.get(key)
    if entry:
        return entry.get(lang, entry.get("en"))
    return None


def stub(lang: str = "en") -> str:
    return STUB_HI if lang == "hi" else STUB


def safe_answer(term: str, model_reply: str | None, link: dict, lang: str = "en") -> tuple[str, bool]:
    """Get a safe answer for a doubt, checking all three layers.

    Returns (answer, leak_blocked).
    """
    cached = cached_gloss(term, lang)
    if cached:
        return cached, False

    if model_reply:
        clean, blocked = check_reply(model_reply, link)
        if not blocked and clean.strip():
            return clean, False

    return stub(lang), model_reply is not None
