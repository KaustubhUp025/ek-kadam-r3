"""Judge view: show which rule decided a turn, with the numbers behind it.

Read-only and rules-only. It never calls the model and never spends GPU time. The verdict
comes from engine.classify, so the explanation cannot drift from the real decision.
"""
from __future__ import annotations

import mimetypes
from pathlib import Path

import re

from fastapi import APIRouter, Header, HTTPException, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from . import accounts, cards, engine, guard, telemetry

# The slim Python image does not know these, and would serve art, fonts and audio as text.
mimetypes.add_type("image/webp", ".webp")
mimetypes.add_type("font/woff2", ".woff2")
mimetypes.add_type("audio/mpeg", ".mp3")

PAGE = Path(__file__).resolve().parent.parent / "static" / "judge.html"


class Phrase(BaseModel):
    phrase: str = Field(max_length=80)
    action: str = Field("choices", max_length=10)


class Explain(BaseModel):
    card: cards.Card
    text: str = Field("", max_length=guard.MAX_TEXT)
    final: bool = False
    echo_phrases: list[Phrase] = Field(default_factory=list, max_length=20)


def explain(card: dict, text: str, phrases: list[dict] | None = None, final: bool = False) -> dict:
    """The rules-engine verdict, the stage that produced it, and each stage's facts."""
    verdict = engine.classify(card, text, phrases or [], final)
    source, state = verdict["source"], verdict["state"]
    words = engine.content_words(text)
    matched = engine.matched_phrase(text, phrases or [])
    if source == "rubric":
        fired = "idea"
    elif source in {"parent_phrase", "refusal"}:
        fired = "phrase"
    elif source in {"question_repeat", "stumble"}:
        fired = "echo"
    elif state == engine.HELP_REQUEST:
        fired = "help"
    elif state == engine.OFF_TOPIC_DRIFT:
        fired = "drift"
    elif not words:
        fired = "words"
    else:
        fired = "otherwise"
    return {
        **verdict,
        "fired": fired,
        "facts": {
            "content_words": len(words),
            "help": engine.is_help_request(text),
            "parent_phrase": matched.get("phrase") if matched else None,
            "echo_overlap": round(engine.echo_overlap(card, text), 2),
            "echo_threshold": engine.ECHO_THRESHOLD,
            "new_idea": engine.adds_new_idea(card, text),
            "drift": engine.looks_like_drift(card, text),
            "drift_min_words": engine.DRIFT_MIN_WORDS,
        },
    }


def router(client_of) -> APIRouter:
    """`client_of(request)` is the web service's own rate-limit identity."""
    routes = APIRouter()

    @routes.get("/judge")
    def judge_page():
        return FileResponse(PAGE)

    @routes.post("/api/explain")
    def explain_turn(body: Explain, request: Request):
        guard.rate_limit(f"explain:{client_of(request)}")   # its own allowance
        return explain(body.card.model_dump(), body.text,
                       [p.model_dump() for p in body.echo_phrases], body.final)

    @routes.get("/judge/telemetry/{sheet_id}")
    def judge_telemetry(sheet_id: str, request: Request, authorization: str | None = Header(None)):
        """A9 X-Ray: the sheet's numbers, computed only from its SessionLog rows (rules, no
        model). The family's own sign-in or educator link opens it. It never returns words:
        no page text, answers or clues, only counts, times and the sheet's shape."""
        guard.rate_limit(f"explain:{client_of(request)}")
        fid, _ = accounts._who(authorization, need="educator")
        db = accounts._db()
        sheet = db.get_sheet(fid, sheet_id) if re.fullmatch(r"[A-Za-z0-9_-]{1,40}", sheet_id) else None
        numbers = telemetry.aggregate(fid, sheet_id) if sheet else None
        if sheet is None or numbers is None:
            raise HTTPException(404, "This sheet is not there. It may have been deleted.")
        return {**numbers, "sheet_id": sheet_id, "track": sheet["track"], "status": sheet["status"],
                "item_count": len(sheet["cards"]) + len(sheet["links"])}

    return routes
