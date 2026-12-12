"""Ek Kadam web service. Starts with no keys and no models."""
from __future__ import annotations

import os
import re
from pathlib import Path

from fastapi import FastAPI, File, Form, Header, HTTPException, Request, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field, TypeAdapter

from . import (accounts, brain_client, cards, doubt_ai, engine, explain, gemini_client, guard, ingest, link_ai, merger,
               pii, sheets, speak, store)

STATIC = Path(__file__).resolve().parent.parent / "static"


def _vision():
    """Who reads homework: Gemini on Vertex (VISION_BACKEND=gemini) or the GPU brain."""
    return gemini_client if os.getenv("VISION_BACKEND") == "gemini" else brain_client


def _hybrid_audio() -> bool:
    """Bake-off only: while the GPU brain is cold, send speech to Gemini instead."""
    return os.getenv("AUDIO_PATH", "split") == "hybrid" and gemini_client.enabled()
# A page read from a photo or PDF is kept to this many lines (a 10-question multiple-choice page is about 60).
MAX_TRANSCRIPT_LINES = 80
app = FastAPI(title="Ek Kadam", docs_url=None, redoc_url=None)


@app.middleware("http")
async def revalidate_pages_and_code(request: Request, call_next):
    """Pages, scripts and styles change between deploys: browsers must check before reusing them.
    Voice clips and fonts never change under the same name, so they may be cached."""
    response = await call_next(request)
    path = request.url.path
    if not path.startswith(("/static/audio/", "/static/assets/")) and not path.startswith("/api/"):
        response.headers.setdefault("Cache-Control", "no-cache")
    return response


REACT_INDEX = STATIC / "app" / "index.html"
REACT_PAGES_DEFAULT = "/,/prep,/child,/sheet,/educator,/judge,/study,/notebook"  # r5: /prep, /study, /notebook (newui)


def _react_pages() -> set[str]:
    """Pages served by the React app (web/frontend, built into static/app) when UI=react.
    UI_REACT_PAGES narrows the set, e.g. "/,/child,/judge" keeps /sheet and /educator on r3/ui.
    Read on every request so tests and redeploys need no restart logic."""
    if os.getenv("UI") != "react" or not REACT_INDEX.exists():
        return set()
    return {p.strip() for p in os.getenv("UI_REACT_PAGES", REACT_PAGES_DEFAULT).split(",") if p.strip()}


@app.middleware("http")
async def react_pages(request: Request, call_next):
    """With UI unset nothing changes; with UI=react the listed pages get the React index."""
    if request.method in ("GET", "HEAD") and request.url.path in _react_pages():
        return FileResponse(REACT_INDEX, headers={"Cache-Control": "no-cache"})
    return await call_next(request)


def _client(request: Request) -> str:
    # Anyone can send this header. Trust it only behind a proxy that appends to it (Cloud Run).
    forwarded = request.headers.get("x-forwarded-for", "")
    if forwarded and os.getenv("TRUST_PROXY") == "1":
        return forwarded.split(",")[-1].strip()
    return request.client.host if request.client else "?"


accounts._client = _client
app.include_router(accounts.router)


def _device(request: Request) -> str:
    """The app's random per-browser id (state.js), only used to share rate limits fairly."""
    device = request.headers.get("x-device", "")
    return device if re.fullmatch(r"[A-Za-z0-9-]{8,40}", device) else ""


def _limit(request: Request) -> None:
    guard.rate_limit(_client(request), _device(request))


accounts._limit = _limit
app.include_router(sheets.router)   # r5 Part 2: /api/sheets (under-16 flow)


def _ai_ok(code: str | None, request: Request, authorization: str | None) -> bool:
    """The access code, or a Google family's daily allowance (no code on the Google path)."""
    if guard.ai_allowed(code, _client(request)):
        return True
    return guard.ai_enabled() and guard.budget_left() and accounts.google_ai_pass(authorization)


sheets._ai_ok = _ai_ok   # B5: the 16+ page compile spends AI on the same terms as the under-16 one


def _doubt_ai_ok(code: str | None, request: Request, authorization: str | None) -> bool:
    """As _ai_ok, but a Google family's doubts have their own daily allowance."""
    if guard.ai_allowed(code, _client(request)):
        return True
    return guard.ai_enabled() and guard.budget_left() and accounts.google_doubt_pass(authorization)


doubt_ai._ai_ok = _doubt_ai_ok


def _answer_ai_ok(code: str | None, request: Request, authorization: str | None) -> bool:
    """As _ai_ok, but checking a 16+ answer never uses up a Google family's compiles."""
    if guard.ai_allowed(code, _client(request)):
        return True
    return guard.ai_enabled() and guard.budget_left() and accounts.google_ai_pass(
        authorization, link_ai.PER_FAMILY_DAY, "answerQuota")


link_ai._ai_ok = _answer_ai_ok


def _speak_ai_ok(code: str | None, request: Request, authorization: str | None) -> bool:
    """As _ai_ok, but Listen has its own daily allowance: it must not use up the page compiles."""
    if guard.ai_allowed(code, _client(request)):
        return True
    return guard.ai_enabled() and guard.budget_left() and accounts.google_ai_pass(
        authorization, speak.PER_FAMILY_DAY, "speakQuota")


speak._ai_ok = _speak_ai_ok
app.include_router(speak.router)


def _with_sheet(reply: dict, authorization: str | None, text: str, title: str, lang: str) -> dict:
    """r5: a signed-in parent's compile also creates the under-16 sheet (PII scrubbed first).
    Without a sign-in, or with accounts off, the reply is exactly as before."""
    if not authorization or store.get() is None:
        return reply
    fid, _ = accounts._who(authorization)
    made = sheets.create_from_compile(fid, reply["cards"], text, title, lang)
    return {**reply, **made}


@app.get("/")
def parent_page():
    return FileResponse(STATIC / "parent.html")


@app.get("/manifest.webmanifest")
def manifest():
    return FileResponse(STATIC / "manifest.webmanifest", media_type="application/manifest+json")


@app.get("/sw.js")
def service_worker():
    # Served from the root so it can look after every page; never cached by the browser itself.
    headers = {"Cache-Control": "no-cache", "Service-Worker-Allowed": "/"}
    if _react_pages():
        # A separate cache name, so phones that switch frontends drop the other frontend's offline shell.
        body = (STATIC / "sw.js").read_text(encoding="utf-8").replace("ek-kadam-shell-v2", "ek-kadam-shell-react-v2")
        return Response(body, media_type="text/javascript", headers=headers)
    return FileResponse(STATIC / "sw.js", media_type="text/javascript", headers=headers)


@app.get("/prep")
def prep_page():
    """r5 A2 parent prep. Under UI=react the middleware serves the React index; r3/ui keeps its parent page."""
    return FileResponse(STATIC / "parent.html")


@app.get("/child")
def child_page():
    return FileResponse(STATIC / "child.html")


@app.get("/sheet")
def sheet_page():
    return FileResponse(STATIC / "sheet.html")


@app.get("/educator")
def educator_page():
    return FileResponse(STATIC / "educator.html")


@app.get("/api/accounts")
def accounts_on():
    """Whether this server keeps family accounts (Firestore); without them the browser holds all."""
    return {"accounts": store.get() is not None}


@app.get("/api/config")
def public_config():
    """Public settings the page needs before sign-in. The Google client id is not a secret."""
    return {"googleClientId": accounts.google_client_id() if accounts.google_enabled() else ""}


@app.get("/api/status")
def status(request: Request, x_access_code: str | None = Header(None)):
    client = _client(request)
    _limit(request)
    if not guard.ai_enabled() or not guard.budget_left():
        return {"ai": "not_configured", "needs_code": False}
    if not guard.code_ok(x_access_code, client):   # never wakes the GPU without the code
        return {"ai": "locked", "needs_code": True}
    # With the code accepted, this probe is also the GPU warm-up (cached 10 s, so debounced).
    ready = brain_client.health() if os.getenv("BRAIN_URL") else False
    reads = "ready" if os.getenv("VISION_BACKEND") == "gemini" else ("ready" if ready else "waking")
    # Hybrid (bake-off): Gemini hears the child while the GPU wakes, so speech is ready at once.
    hears = "ready" if ready or _hybrid_audio() else "waking"
    return {"ai": hears, "reads": reads, "gpu": "ready" if ready else "waking",
            "needs_code": bool(guard.access_code()),
            "hears_with": "gemini" if _hybrid_audio() else "own"}


@app.get("/api/samples")
def samples():
    return cards.load_samples()


class CompileText(BaseModel):
    text: str = Field(max_length=20_000)
    title: str = Field("", max_length=500)       # r5: the sheet's title, scrubbed like the text
    lang: str = Field("en", pattern=r"^(en|hi)$")


class CheckCard(BaseModel):
    card: cards.Card


class EchoPhrase(BaseModel):
    phrase: str = Field(max_length=80)
    action: str = Field("choices", max_length=10)


PHRASES = TypeAdapter(list[EchoPhrase])


@app.post("/api/check")
def check_card(body: CheckCard, request: Request):
    _limit(request)
    return {"warnings": cards.leak_warnings(body.card.model_dump())}


class RefreshHints(BaseModel):
    model_config = ConfigDict(extra="forbid")
    question: str = Field(min_length=3, max_length=500)
    subject: str = Field("Homework", max_length=60)


@app.post("/api/cards/refresh")
def refresh_hints(body: RefreshHints, request: Request, x_access_code: str | None = Header(None),
                  authorization: str | None = Header(None)):
    """G1: a parent edited a question, so its hints are stale. Make the hints for that one question
    again (model if allowed, else rules). Nothing is saved or created: the parent still approves."""
    _limit(request)
    question = pii.redact(body.question.strip())[0]
    made = None
    if _ai_ok(x_access_code, request, authorization) and guard.spend():
        reply = _vision().compile_cards(text=question) or {}
        made = (cards.clean_cards(reply.get("cards", [])[:1]) or [None])[0]
    engine = "model" if made else "rules"
    card = made or cards.clean_cards([cards.blank_card(1, question)])[0]
    card["question_literal"] = body.question.strip()
    return {"card": card, "engine": engine, "warnings": cards.leak_warnings(card)}


@app.post("/api/compile/text")
def compile_text(body: CompileText, request: Request, x_access_code: str | None = Header(None),
                 authorization: str | None = Header(None)):
    _limit(request)
    text = body.text.strip()[: guard.MAX_TEXT]
    if not text:
        raise HTTPException(400, "Add some homework text first.")
    scrubbed = False
    if authorization and store.get() is not None:
        accounts._who(authorization)   # a bad sign-in fails before any model call is spent
        # A stored sheet starts from the scrubbed page, so names never reach the model either.
        text, scrubbed = pii.redact(text)
    out = None
    if _ai_ok(x_access_code, request, authorization) and guard.spend():
        reply = _vision().compile_cards(text=text) or {}
        made = cards.clean_cards(reply.get("cards", []))
        if made:
            out = {"cards": made, "engine": "model"}
    out = out or {"cards": cards.compile_offline(text), "engine": "rules"}
    out = _with_sheet(out, authorization, text, body.title, body.lang)
    if scrubbed:
        out["pii_redacted"] = True
    return out


@app.post("/api/compile/file")
async def compile_file(request: Request, file: UploadFile = File(...),
                       title: str = Form("", max_length=500), lang: str = Form("en", pattern=r"^(en|hi)$"),
                       x_access_code: str | None = Header(None),
                       authorization: str | None = Header(None)):
    _limit(request)
    if authorization and store.get() is not None:
        accounts._who(authorization)
    if not _ai_ok(x_access_code, request, authorization):
        raise HTTPException(503, "Photo reading needs the AI service, which is not set up "
                                 "here. Paste the questions as text instead.")
    data = await guard.read_limited(file, guard.MAX_UPLOAD)
    images = await run_in_threadpool(ingest.to_images, data)
    if not guard.spend():   # counted only once the file is known to be readable
        raise HTTPException(503, "The AI has done all the work it may do today. "
                                 "Paste the questions as text instead.")
    answered = await run_in_threadpool(_vision().compile_cards, "", images)
    reply = answered or {}
    transcript = reply.get("transcript", [])[:MAX_TRANSCRIPT_LINES]
    proposed = cards.clean_cards(reply.get("cards", []))
    made, copied = cards.cards_from_page(proposed, transcript)
    if not made and answered is not None:
        # The reader answered but found no questions it could read: a photo problem, not an outage.
        raise HTTPException(422, "We could not read questions in this photo. Try a sharper photo, "
                                 "closer, in good light, or type the questions instead.")
    if not made:
        raise HTTPException(502, "The AI could not read questions from this file. "
                                 "It may still be waking up; try again or paste the text.")
    out = {"cards": made, "engine": "page" if copied else "model", "transcript": transcript,
           "dropped": 0 if copied else len(proposed) - len(made)}
    if authorization and store.get() is not None:
        # The page's own words, scrubbed, are what the sheet keeps; the transcript reply is
        # for the parent's screen now and is not stored.
        out = await run_in_threadpool(_with_sheet, out, authorization, "\n".join(transcript), title, lang)
        out["transcript"] = pii.redact("\n".join(transcript))[0].split("\n") if transcript else []
    return out


@app.post("/api/sheets/16plus/compile-file")
async def compile_16plus_file(request: Request, file: UploadFile = File(...),
                              title: str = Form("", max_length=500),
                              lang: str = Form("en", pattern=r"^(en|hi)$"),
                              x_access_code: str | None = Header(None),
                              authorization: str | None = Header(None)):
    """A 16+ learner uploads a photo or PDF: the page is read, then made into a 16+ sheet exactly as a
    pasted page is (no under-16 cards, no stored under-16 sheet)."""
    _limit(request)
    fid, family = sheets._family_16plus(authorization)
    # The page goes to Google's AI only where the family agreed to that (as for doubts and pasted pages).
    if not doubt_ai.consent_covers_doubts(family):
        raise HTTPException(403, "Reading a photo or PDF uses Google's AI, which the family has not agreed to. "
                                 "Paste the page as text instead.")
    if not _ai_ok(x_access_code, request, authorization):
        raise HTTPException(503, "Photo reading needs the AI service, which is not set up "
                                 "here. Paste the page as text instead.")
    data = await guard.read_limited(file, guard.MAX_UPLOAD)
    images = await run_in_threadpool(ingest.to_images, data)
    if not guard.spend():
        raise HTTPException(503, "The AI has done all the work it may do today. Paste the page as text instead.")
    answered = await run_in_threadpool(_vision().compile_cards, "", images)
    lines = (answered or {}).get("transcript", [])[:MAX_TRANSCRIPT_LINES]
    text = "\n".join(str(x) for x in lines).strip()
    if not text:
        if answered is not None:
            raise HTTPException(422, "We could not read this page. Try a sharper photo, closer, in good light, "
                                     "or paste the text instead.")
        raise HTTPException(502, "The AI could not read this file. It may still be waking up; try again or paste the text.")
    return await run_in_threadpool(sheets.make_16plus_from_text, fid, family, text, title, "Homework", lang,
                                   request, authorization, x_access_code)


@app.post("/api/turn")
async def turn(request: Request,
               card: str = Form(...),
               cleaned: str = Form(""),
               browser_text: str = Form(""),
               echo_phrases: str = Form("[]"),
               final: bool = Form(False),
               grace: bool = Form(False),
               consent_at: str = Form(""),
               audio: UploadFile | None = File(None),
               sheet_id: str = Form(""),
               input_source: str = Form(""),
               silence_held_ms: int | None = Form(None),
               x_access_code: str | None = Header(None),
               authorization: str | None = Header(None)):
    """Classify what the child has said so far in this turn.
    r5: with sheet_id (and the family sign-in) the turn belongs to a stored sheet. The stored,
    parent-approved card is used, Wispr is refused under 16 before any audio is read, and a
    final turn is logged for /judge (counts and times only)."""
    _limit(request)
    if len(card) > guard.MAX_JSON or len(echo_phrases) > guard.MAX_JSON:
        raise HTTPException(413, "Card data is too large.")
    try:
        card_data = cards.Card.model_validate_json(card).model_dump()
        phrases = [p.model_dump() for p in PHRASES.validate_json(echo_phrases)[:20]]
    except ValueError as error:
        raise HTTPException(400, "Bad card data.") from error
    ctx = None
    if sheet_id:
        source = input_source or ("private_voice" if audio is not None or browser_text else "typed")
        ctx = await run_in_threadpool(sheets.turn_context, authorization, sheet_id,
                                      card_data["card_id"], source)
        input_source = source
        card_data = cards.Card.model_validate(
            {k: v for k, v in ctx["card"].items() if k in cards.Card.model_fields}).model_dump()

    use_ai = guard.ai_allowed(x_access_code, _client(request))
    if not consent_at.strip():
        # No parent consent on this device: the child's audio is never transcribed (slice 4).
        # Browser-held until accounts (Day 3); this guards against a stale page or a bug, not a forger.
        audio = None
    heard, heard_by = browser_text.strip()[: guard.MAX_TEXT], "browser" if browser_text else "none"
    if audio is not None and use_ai and guard.spend():
        data = await guard.read_limited(audio, guard.MAX_AUDIO)
        hints = card_data.get("ncert_keywords", []) + [p.get("phrase", "") for p in phrases]             + engine.SPOKEN_COMMANDS   # so "undo" is not heard as "and dew"
        whisper = None
        if os.getenv("BRAIN_URL") and (not _hybrid_audio() or brain_client.health()):
            whisper = await run_in_threadpool(brain_client.transcribe, data, hints)
        if whisper is not None:
            heard, heard_by = whisper.strip(), "whisper"
        elif _hybrid_audio():
            mime = (audio.content_type or "audio/webm").split(";")[0]
            said = await run_in_threadpool(gemini_client.transcribe, data, hints, mime)
            if said is not None:
                heard, heard_by = said.strip(), "gemini"

    cleaned = cleaned.strip()[: guard.MAX_TEXT]
    heard = heard[: guard.MAX_TEXT]
    merged = await run_in_threadpool(merger.merge, card_data, heard, cleaned)

    def judge_counted(card: dict, text: str) -> str | None:
        # Counted here, so turns the rules settle on their own cost nothing.
        return brain_client.judge(card, text) if guard.spend() else None

    # The model judge needs the brain's language model; JUDGE=rules keeps the rules alone.
    judge = judge_counted if use_ai and os.getenv("JUDGE", "brain") == "brain" else None

    # A help request or echo in either transcript counts: cleanup may remove repeats.
    verdict = await run_in_threadpool(
        engine.classify, card_data, merged["text"], phrases, final, judge, grace)
    if cleaned and heard:
        raw_verdict = await run_in_threadpool(
            engine.classify, card_data, heard, phrases, final, None, grace)
        if raw_verdict["state"] in {engine.HELP_REQUEST, engine.ECHOLALIA} \
                and verdict["state"] != engine.ANSWER_REACHED:
            verdict = raw_verdict
        elif raw_verdict["source"] == "stumble" and verdict["source"] == "question_repeat":
            verdict = raw_verdict

    # Turn ending (S-A): may the page stop listening early? Rules first; a model only when the
    # answer is reached but the rules cannot tell (Hindi without a clause-final verb), and only
    # with CLAUSE_JUDGE=gemini: it sends the child's words (text, never audio) to Gemini, so
    # never without parent consent, and each call counts against the daily AI budget.
    status = engine.clause_status(merged["text"])
    # Only an interim probe can close early, so a final, paste or "I'm done" check never asks.
    if status == "ambiguous" and not final and verdict["state"] == engine.ANSWER_REACHED and use_ai \
            and consent_at.strip() and os.getenv("CLAUSE_JUDGE", "rules") == "gemini" \
            and gemini_client.enabled() and guard.spend():
        said = await run_in_threadpool(gemini_client.clause_done, merged["text"])
        status = "complete" if said else "ambiguous"

    # Open-expressive cards (story recall, "explain why") ask for more than one idea: a learner
    # who pauses after the first clause must not be cut off, so they never close early.
    # clause_phrase (option 5): a verbless Hindi answer phrase; the page closes it later (2.4 s).
    open_card = engine.is_open(card_data)
    # Both transcripts are the learner's own words: a verdict may come from either.
    verdict, leak_blocked = sheets.leak_check(verdict, f"{merged['text']} {heard}")
    if ctx is not None and final:
        await run_in_threadpool(lambda: sheets.log_turn(
            ctx, input_source=input_source, silence_held_ms=silence_held_ms,
            leak_blocked=leak_blocked, reached=verdict["state"] == engine.ANSWER_REACHED,
            answer=merged["text"]))
    return {**verdict, "clause_complete": status == "complete" and not open_card,
            "clause_phrase": status == "phrase" and not open_card,
            "heard": heard, "heard_by": heard_by, "cleaned": cleaned,
            "answer": merged["text"], "diff": merged["diff"],
            "fillers_heard": merged["fillers_heard"],
            "self_corrections": merged["self_corrections"]}


app.include_router(explain.router(_client))   # judge view
app.mount("/static", StaticFiles(directory=STATIC), name="static")
