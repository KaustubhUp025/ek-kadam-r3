"""POST /api/speak: the live voice for text the product already allows (Gemini TTS, voice Sulafat).

There is no free text. The browser names WHAT to say (a kind and ids on the family's own sheet);
the server looks the words up itself, so only these can ever be spoken:
- under 16: a parent-approved question, its clue 2/3 example, the child's own captured answer;
- 16+: a link's prompt, idea or clue, a doubt's checked short answer, the learner's own words,
  and a word saved in the notebook.
Fixed interface lines are pre-recorded clips (tools/make_audio.py) and never come here.

Before any paid call: pii.redact -> leak check (no answer word the learner has not said) ->
the AI gate (access code or Google allowance, as compile) -> a per-family daily limit ->
guard.spend(). A clip is cached for a day (speak_cache.py), so a repeat costs nothing. Only the
parent's token may ask: a read-only educator link must not spend money. Under 16 the parent's voice
consent (consent_at) must be from after the consent text named this voice (SPEAK_CONSENT_FROM); at
16-17 the parent's one agreement covers doubts and this voice (doubt_ai.consent_covers_doubts).
"""
from __future__ import annotations

import hashlib
import os
import time
from datetime import datetime, timezone
from typing import Callable, Literal, Optional

from fastapi import APIRouter, Header, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from . import accounts, doubt_ai, gemini_client, guard, leak_guard, pii, speak_cache
from .engine import contains_phrase

router = APIRouter(prefix="/api")

# Set by main.py (the same AI gate as compile): (access code, request, authorization) -> bool.
_ai_ok: Callable[[Optional[str], Request, Optional[str]], bool] = lambda *a: False   # noqa: E731

PER_FAMILY_DAY = int(os.getenv("SPEAK_PER_FAMILY_DAY", "60"))
# Consent given before the text named Google's voice does not cover it. Set to the release time.
CONSENT_FROM = os.getenv("SPEAK_CONSENT_FROM", "2026-12-12T00:00:00+00:00")
MAX_CHARS = 600

# How the live voice speaks (user, 11 Dec): an Indian, patient parent, in English or Hindi.
STYLE = {
    "en": ("A warm Indian parent sitting beside their child or teenager at homework.",
           "Indian English accent. Slow, soft, patient and warm. A gentle pause between sentences. "
           "Never excited, never rushed, never acting."),
    "hi": ("A warm Indian parent sitting beside their child or teenager at homework.",
           "Natural everyday Hindi, as said at home in India. Slow, soft, patient and warm. "
           "A gentle pause between sentences. Never excited, never rushed, never acting."),
}

_used: dict[tuple[str, str], int] = {}


class SpeakRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Literal["question", "clue", "own_words", "link_prompt", "link_idea", "link_clue", "doubt_answer",
                  "word", "feedback"]
    sheet_id: str = Field("", max_length=40)          # every kind but "word"
    card_id: Optional[str] = Field(None, max_length=40)
    link_id: Optional[int] = Field(None, ge=1, le=4)
    n: Optional[int] = Field(None, ge=1, le=3)        # clue rung (under 16) or clue number (16+)
    doubt_id: Optional[str] = Field(None, max_length=40)
    word_id: Optional[str] = Field(None, max_length=40)
    with_example: bool = False                        # link_idea: the example is open on the screen
    lang: Literal["en", "hi"] = "en"
    consent_at: str = Field("", max_length=40)        # under 16: the parent's voice consent time


def prompt(text: str, lang: str) -> str:
    """Labelled sections, as tools/make_audio.py: with plain "Say ...:" the model read the notes aloud."""
    profile, notes = STYLE[lang]
    return (f"# AUDIO PROFILE\n{profile}\n\n### DIRECTOR'S NOTES\n{notes}\n"
            f"Speak only the transcript. Never read these notes aloud.\n\n#### TRANSCRIPT\n{text}")


def cache_key(text: str, lang: str) -> str:
    key = f"{gemini_client.TTS_MODEL}|{gemini_client.TTS_VOICE}|{prompt(text, lang)}"
    return hashlib.sha256(key.encode("utf-8")).hexdigest()


def _time(value: str) -> datetime | None:
    try:
        when = datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
    except ValueError:
        return None
    return when if when.tzinfo else when.replace(tzinfo=timezone.utc)


def consent_covers_voice(consent_at: str) -> bool:
    given, start = _time(consent_at), _time(CONSENT_FROM)
    return given is not None and start is not None and given >= start


def _allow_family(fid: str) -> bool:
    """A per-family daily count of paid clips (cache hits are free)."""
    key = (fid, time.strftime("%Y-%m-%d"))
    for old in [k for k in _used if k[1] != key[1]]:
        _used.pop(old, None)
    if _used.get(key, 0) >= PER_FAMILY_DAY:
        return False
    _used[key] = _used.get(key, 0) + 1
    return True


def _card_answers(card: dict) -> list[str]:
    question = card.get("question_literal", "")
    return [term for group in card.get("concept_rubric", {}).get("required", [])
            for term in group if term and not contains_phrase(question, term)]


def _own_words(text: str) -> str:
    """The learner's own words, unless they name someone: then the browser's voice reads them, so the
    name stays on the device and is still heard."""
    if pii.redact_own_words(text)[1]:
        raise HTTPException(422, "This text holds a name, so it is not sent.")
    return text


def _older_consent(db, fid: str) -> None:
    if not doubt_ai.consent_covers_doubts(db.get_family(fid)):
        raise HTTPException(403, "Voice needs the parent's agreement first.")


def resolve(fid: str, body: SpeakRequest) -> str:
    """The words to speak, looked up on the family's own sheet and checked. Raises the route's error."""
    db = accounts._db()
    if body.kind == "word":   # as /notebook reads it: the word, then its meaning
        word = next((w for w in db.list_glossary(fid) if w["word_id"] == body.word_id), None)
        if word is None:
            raise HTTPException(404, "That word is not in the notebook.")
        _older_consent(db, fid)
        return f"{word['term']}. {word['short_answer']}"
    sheet = db.get_sheet(fid, body.sheet_id)
    if sheet is None:
        raise HTTPException(404, "This sheet is not there. It may have been deleted.")
    if sheet["track"] == "under16":
        if body.kind not in ("question", "clue", "own_words"):
            raise HTTPException(422, "That kind is for 16+ sheets.")
        if not consent_covers_voice(body.consent_at):
            raise HTTPException(403, "Voice needs the parent's consent first.")
        card = next((c for c in sheet["cards"] if c["card_id"] == body.card_id), None)
        if card is None:
            raise HTTPException(404, "That question is not on this sheet.")
        if body.kind == "own_words":
            return _own_words(card.get("answer_text", ""))   # the child's own words may hold the answer: they said it
        if card.get("approval_status") != "approved":
            raise HTTPException(409, "Approve this question first.")
        ladder = card["scaffolding_ladder"]
        if body.kind == "question":
            text = card["question_literal"]
        elif (body.n or 0) >= 3 and ladder.get("rung_3_cloze_stem"):
            text = ladder["rung_3_cloze_stem"].replace("___", "...")
        else:
            text = ladder.get("rung_2_similar_example", "") if (body.n or 0) >= 2 else ""
        if any(contains_phrase(text, a) for a in _card_answers(card)):
            raise HTTPException(422, "This text holds an answer word, so it is not spoken.")
        return text
    if body.kind in ("question", "clue"):
        raise HTTPException(422, "That kind is for under-16 sheets.")
    _older_consent(db, fid)
    link = next((l for l in sheet["links"] if l["link_id"] == body.link_id), None)
    if link is None:
        raise HTTPException(404, "That link is not on this sheet.")
    if body.kind == "own_words":
        return _own_words(link.get("spoken_text", ""))
    if body.kind == "doubt_answer":
        doubt = db.get_doubt(fid, body.sheet_id, body.doubt_id or "") if body.doubt_id else None
        if doubt is None or doubt["link_id"] != link["link_id"]:
            raise HTTPException(404, "That doubt is not on this link.")
        text = " ".join(p for p in (doubt["short_answer"], doubt["example"]) if p)   # both are on the card
        link = leak_guard.without_seen(link, doubt["question_text"])   # the same rule the card was checked by
    elif body.kind == "feedback":
        text = " ".join(link.get("reply_lines", []))
    elif body.kind == "link_prompt":
        text = link.get("prompt", "")
    elif body.kind == "link_idea":
        text = " ".join(p for p in (link.get("idea_text", ""),
                                    link.get("idea_example", "") if body.with_example else "") if p)
    else:
        clues = link.get("clues", [])
        text = clues[body.n - 1] if body.n and body.n <= len(clues) else ""
    # The idea card is the page's own text, already on the screen (a rules-built sheet takes its
    # answer words from it), so reading it aloud gives nothing away (user, 12 Dec). Every other kind is checked.
    # The next-step lines too: each part was checked against the ideas still missing when they were written,
    # and a line may name an idea the learner has just covered.
    _, blocked = (text, False) if body.kind in ("link_idea", "feedback") else leak_guard.check_reply(text, link)
    if blocked:
        raise HTTPException(422, "This text holds an answer word, so it is not spoken.")
    return text


@router.post("/speak")
def speak(body: SpeakRequest, request: Request, authorization: str | None = Header(None),
          x_access_code: str | None = Header(None)):
    accounts._limit(request)
    fid, _ = accounts._who(authorization)
    text, _ = pii.redact(resolve(fid, body).strip())
    text = text[:MAX_CHARS]
    if not text:
        raise HTTPException(404, "There is nothing to say here.")
    key = cache_key(text, body.lang)
    audio = speak_cache.get(fid, key)
    if audio is None:
        if not _ai_ok(x_access_code, request, authorization):
            raise HTTPException(503, "voice_unavailable")
        if not _allow_family(fid) or not guard.spend():
            raise HTTPException(429, "voice_limit")
        audio = gemini_client.tts(prompt(text, body.lang))
        if not audio:
            raise HTTPException(503, "voice_unavailable")
        resolve(fid, body)   # deleted while the voice was being made: 404, and no clip is kept
        speak_cache.put(fid, key, audio)
    return Response(audio, media_type="audio/wav", headers={"Cache-Control": "no-store"})
