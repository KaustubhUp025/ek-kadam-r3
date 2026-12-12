"""Round 5 sheets API (Parts 2 & 3).

Part 2: under-16 flow (A2 -> A3b -> A4 -> A5).
Part 3: 16+ flow (A6 -> A7 -> A8), doubts, draft stitcher, notebook.

Every route needs a family sign-in. Reads also accept an educator link, and writes need the
parent's token. The rules live in store.py (approval gate, lock, undo window); this module
only maps them to HTTP:

| store                         | HTTP |
|-------------------------------|------|
| NotApproved / Locked          | 409  |
| missing sheet or card         | 404  |
| bad field values              | 422  |
| restore after the undo window | 410  |

A sheet sent to a browser never carries original_text, the page as uploaded. The
scrubbed copy stays on the server.
"""
from __future__ import annotations

import re
from datetime import timedelta
from typing import Annotated, Literal, Optional

from fastapi import APIRouter, Header, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from . import accounts, doubt_ai, gemini_client, guard, leak_guard, link_ai, pii, speak_cache, store, telemetry
from .cards import Line
from .doubt import can_ask_doubt, make_doubt
from .draft_stitcher import build_draft
from .engine import contains_phrase
from .leak_guard import safe_answer
from .links import advance_link, clean_links, links_offline, match_slots
from .workbook import Rung, SkippedItem, Text, new_id

router = APIRouter(prefix="/api")

_ID = re.compile(r"^[A-Za-z0-9_-]{1,40}$")
MAX_CARDS = 12          # Sheet.cards max_length
INPUT_SOURCES = ("private_voice", "typed", "wispr")


def _limit(request: Request) -> None:
    accounts._limit(request)


def _sheet_or_404(db, fid: str, sid: str) -> dict:
    sheet = db.get_sheet(fid, sid) if _ID.match(sid) else None
    if sheet is None:
        raise HTTPException(404, "This sheet is not there. It may have been deleted.")
    return sheet


def _run(call):
    """Run a store write and turn its rule errors into HTTP codes."""
    try:
        result = call()
    except (store.NotApproved, store.Locked) as error:
        raise HTTPException(409, str(error)) from error
    except KeyError as error:
        raise HTTPException(404, "That question is not on this sheet.") from error
    except ValidationError as error:
        raise HTTPException(422, "Some of those values are not allowed.") from error
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
    if result is None:
        raise HTTPException(404, "This sheet is not there. It may have been deleted.")
    return result


def summary(sheet: dict) -> dict:
    """A5's numbers, from the cards themselves: answered, on their own, with a clue."""
    answered = [c for c in sheet.get("cards", []) if c.get("answer_text", "").strip()]
    return {
        "total": len(sheet.get("cards", [])),
        "tally": {"answered": len(answered),
                  "on_own": sum(1 for c in answered if c.get("max_clue_rung", 0) == 0),
                  "with_clue": sum(1 for c in answered if c.get("max_clue_rung", 0) > 0)},
        "flagged": [c["card_id"] for c in sheet.get("cards", []) if c.get("flagged_for_grownup")],
        "note": sheet.get("session_note", {"text": "", "wispr": False}),
    }


def _link_shown(link: dict) -> dict:
    """B11: a 16+ link without its answer key. Matching runs on the server (links.match_slots), so the
    browser keeps only each slot's id and whether it is required; the shape stays a valid Link."""
    slots = [{"slot_id": slot["slot_id"], "label": "", "keywords": [], "required": slot.get("required", True),
              "hint": "", "starter": ""} for slot in link.get("expected_slots", [])]
    # Hints and the quick fact reach the browser only in an attempt reply, after the leak check.
    return {**link, "expected_slots": slots, "forbidden_answer_phrases": [], "quick_fact": ""}


def shown(sheet: dict) -> dict:
    """A sheet as a browser sees it: without the uploaded page or a 16+ answer key, plus its A5 summary."""
    out = {k: v for k, v in sheet.items() if k != "original_text"}
    if out.get("links"):
        out["links"] = [_link_shown(link) for link in out["links"]]
    return {**out, "summary": summary(sheet)}


# ---------- Creating a sheet at compile time (main.py calls this) ----------

def _auto_title(page: str) -> str:
    """No title sent: use the page's first real line (already scrubbed), never a "Name: ___" header."""
    for line in page.splitlines()[:20]:
        line = line.strip()[:200]
        # A header of empty fields ("Name: ____  Roll no: ____"): nothing with letters is left once
        # the blanks and the short "Label:" parts are removed. Bounded patterns, so no backtracking blow-up.
        rest = re.sub(r"[^\W\d_][\w ]{0,20}:", " ", re.sub(r"[_.\-]{2,}", " ", line))
        blanks_only = ":" in line and not re.search(r"[^\W\d_]{2,}", rest)
        if line and not pii.only_personal(line) and not blanks_only:
            return line if len(line) <= 80 else line[:79].rstrip() + "…"
    return ""


def create_from_compile(fid: str, made: list[dict], text: str, title: str = "",
                        lang: str = "en") -> dict:
    """Scrub, store and log a new under-16 sheet. Returns the keys compile adds to its reply."""
    db = accounts._db()
    page, page_changed = pii.redact(text)
    title, title_changed = pii.redact(title)
    title = title.strip() or _auto_title(page)
    cards, skipped, changed = [], [], page_changed or title_changed
    for number, card in enumerate(made[:50], start=1):
        # Every text field of the card (question, keywords, rubric, clues, choices), not only
        # the question: a model may copy a name from the page into any of them.
        card, hit = pii.redact_deep({k: v for k, v in card.items() if k != "card_id"})
        question = card["question_literal"]
        changed = changed or hit
        if pii.only_personal(question):
            # A worksheet header ("Name: ___  Roll no: ___") read as a question.
            skipped.append(SkippedItem(q_num=number, reason="personal_details").model_dump())
        elif len(cards) >= MAX_CARDS:
            skipped.append(SkippedItem(q_num=number, reason="over_limit").model_dump())
        else:
            cards.append({**card, "card_id": f"q{len(cards) + 1}"})
    skipped = skipped[:20]   # Sheet.skipped_items max_length
    sheet = _run(lambda: db.create_sheet(fid, {
        "track": "under16", "subject": (cards[0].get("subject") if cards else "") or "Homework",
        "title": title[:500], "lang": lang if lang in ("en", "hi") else "en",
        "original_text": page[:20000], "pii_redacted": changed,
        "skipped_items": skipped, "cards": cards}))
    # name_hidden means "names were checked": the scrubber ran on this page.
    telemetry.log(fid, sheet["sheet_id"], "pii_redacted")
    return {"sheet_id": sheet["sheet_id"], "approval_status": "pending",
            "pii_redacted": sheet["pii_redacted"], "skipped_items": sheet["skipped_items"],
            "cards": sheet["cards"],
            "glossary_terms": {c["card_id"]: c["glossary_terms"] for c in sheet["cards"]}}


# ---------- Turns (main.py /api/turn calls these) ----------

def turn_context(authorization: str | None, sheet_id: str, card_id: str,
                 input_source: str) -> dict:
    """Check a turn that names a sheet, before any audio is read. Raises the route's error."""
    fid, _ = accounts._who(authorization)
    db = accounts._db()
    sheet = _sheet_or_404(db, fid, sheet_id)
    if input_source not in INPUT_SOURCES:
        raise HTTPException(422, "input_source must be private_voice, typed or wispr.")
    if sheet["track"] == "under16" and input_source == "wispr":
        raise HTTPException(403, "Wispr Flow is for learners of 16 and over.")
    card = next((c for c in sheet["cards"] if c["card_id"] == card_id), None)
    if card is None:
        raise HTTPException(404, "That question is not on this sheet.")
    if sheet["status"] != "in_progress":
        raise HTTPException(409, "Start the session before answering.")
    return {"fid": fid, "sheet": sheet, "card": card}


def leak_check(reply: dict, said: str) -> tuple[dict, bool]:
    """The reply may only name answer words the learner said. Any other rubric word is dropped
    from `hits` before the reply leaves the server (leak_blocked)."""
    hits = reply.get("hits", [])
    kept = [h for h in hits if contains_phrase(said, h)]
    return {**reply, "hits": kept}, len(kept) != len(hits)


def log_turn(ctx: dict, *, input_source: str, silence_held_ms: Optional[int], leak_blocked: bool,
             reached: bool, answer: str) -> None:
    """A submitted (final) answer: turn_end, leak_check, then audio_deleted for a voice turn.
    The upload is only read into memory for this request and is never stored, so it is gone
    when the request returns."""
    fid, sid, cid = ctx["fid"], ctx["sheet"]["sheet_id"], ctx["card"]["card_id"]
    silence = silence_held_ms if silence_held_ms is not None and 0 <= silence_held_ms <= 600_000 else None
    telemetry.log(fid, sid, "turn_end", card_id=cid, input_source=input_source,  # type: ignore[arg-type]
                  silence_held_ms=silence)
    telemetry.log(fid, sid, "leak_check", card_id=cid, leak_blocked=leak_blocked)
    if input_source == "private_voice":
        telemetry.log(fid, sid, "audio_deleted", card_id=cid)
    if reached and answer.strip():
        accounts._db().update_card(fid, sid, cid, {"answer_text": answer.strip()[:500]})


# ---------- Routes ----------

@router.get("/sheets")
def list_sheets(request: Request, authorization: str | None = Header(None)):
    _limit(request)
    fid, _ = accounts._who(authorization, need="educator")
    return {"sheets": [{"sheet_id": s["sheet_id"], "track": s["track"], "subject": s["subject"],
                        "title": s["title"], "status": s["status"],
                        "updated_at": s["updated_at"], "summary": summary(s)}
                       for s in accounts._db().list_sheets(fid)]}


@router.get("/sheets/{sheet_id}")
def get_sheet(sheet_id: str, request: Request, authorization: str | None = Header(None)):
    _limit(request)
    fid, _ = accounts._who(authorization, need="educator")
    return shown(_sheet_or_404(accounts._db(), fid, sheet_id))


class CardAction(BaseModel):
    model_config = ConfigDict(extra="forbid")
    action: Literal["approve", "edit", "undo_edit", "flag", "progress"]
    prompt: Optional[Line] = None          # edit: the parent's new wording
    via_wispr: bool = False                # edit: the PARENT dictated it (A2)
    value: Optional[bool] = None           # flag
    answer_text: Optional[Line] = None     # progress
    max_clue_rung: Optional[Rung] = None   # progress: the deepest clue shown so far


@router.patch("/sheets/{sheet_id}/cards/{card_id}")
def change_card(sheet_id: str, card_id: str, body: CardAction, request: Request,
                authorization: str | None = Header(None)):
    """A2: approve, edit (Wispr or typed) and undo. A3: flag for a grown-up, save progress."""
    _limit(request)
    fid, _ = accounts._who(authorization)
    db = accounts._db()
    sheet = _sheet_or_404(db, fid, sheet_id)
    card = next((c for c in sheet["cards"] if c["card_id"] == card_id), None)
    if card is None:
        raise HTTPException(404, "That question is not on this sheet.")
    clue_from = card["max_clue_rung"]
    if body.action == "approve":
        patch = {"approval_status": "approved"}
    elif body.action == "edit":
        if not (body.prompt or "").strip():
            raise HTTPException(422, "Write the new question first.")
        patch = {"question_literal": (body.prompt or "").strip(), "edited_via_wispr": body.via_wispr,
                 # The compiled wording is kept once, from the first edit, for Undo.
                 "original_prompt": card["original_prompt"] or card["question_literal"]}
    elif body.action == "undo_edit":
        if not card["original_prompt"]:
            raise HTTPException(409, "This question has not been edited.")
        patch = {"question_literal": card["original_prompt"], "original_prompt": "",
                 "edited_via_wispr": False}
    else:
        if sheet["status"] != "in_progress":
            raise HTTPException(409, "Start the session first.")
        if body.action == "flag":
            if body.value is None:
                raise HTTPException(422, "Send value: true or false.")
            patch = {"flagged_for_grownup": body.value}
        else:
            patch = {}
            if body.answer_text is not None:
                patch["answer_text"] = body.answer_text.strip()
            if body.max_clue_rung is not None:
                patch["max_clue_rung"] = max(clue_from, body.max_clue_rung)   # never goes back
            if not patch:
                raise HTTPException(422, "Send answer_text or max_clue_rung.")
    changed = _run(lambda: db.update_card(fid, sheet_id, card_id, patch))
    rung = next(c for c in changed["cards"] if c["card_id"] == card_id)["max_clue_rung"]
    for shown_rung in range(clue_from + 1, rung + 1):   # one clue_shown per new clue
        telemetry.log(fid, sheet_id, "clue_shown", card_id=card_id, clue_rung=shown_rung)
    return shown(changed)


def _set_status(sheet_id: str, authorization: str | None, want: str, allowed_from: tuple):
    fid, _ = accounts._who(authorization)
    db = accounts._db()
    sheet = _sheet_or_404(db, fid, sheet_id)
    if sheet["status"] == want:
        return fid, sheet
    if sheet["status"] not in allowed_from:
        raise HTTPException(409, f"A sheet that is {sheet['status']} cannot move to {want}.")
    return fid, _run(lambda: db.update_sheet(fid, sheet_id, {"status": want}))


@router.post("/sheets/{sheet_id}/start")
def start(sheet_id: str, request: Request, authorization: str | None = Header(None)):
    """A2 -> A3: 409 until every question is approved. Then the questions are locked."""
    _limit(request)
    _, sheet = _set_status(sheet_id, authorization, "in_progress", ("prep",))
    return shown(sheet)


@router.post("/sheets/{sheet_id}/complete")
def complete(sheet_id: str, request: Request, authorization: str | None = Header(None)):
    """A4: the session is over. Its counts are also saved as a /sessions record, so the
    educator profile (adaptive.py) keeps working."""
    _limit(request)
    fid, sheet = _set_status(sheet_id, authorization, "completed", ("in_progress",))
    mirror_session(fid, sheet)
    return shown(sheet)


def mirror_session(fid: str, sheet: dict) -> None:
    """One /sessions record per completed under-16 sheet (id = sheet_id, so it is written once)."""
    if sheet["track"] != "under16":
        return
    db = accounts._db()
    silences: dict[str, list[int]] = {}
    for row in db.list_logs(fid, sheet["sheet_id"]):
        if row["event_type"] == "turn_end" and row.get("silence_held_ms"):
            silences.setdefault(row["card_id"], []).append(row["silence_held_ms"])
    entries = [accounts._clean_entry({
        "question": c["question_literal"], "subject": c["subject"], "answer": c["answer_text"],
        "rung": c["max_clue_rung"], "gapsMs": silences.get(c["card_id"], [])})
        for c in sheet["cards"]]
    note = sheet["session_note"]
    expires = sheet["expires_at"] or accounts._now() + timedelta(days=accounts.SESSION_DAYS)
    db.put_session(fid, sheet["sheet_id"], {
        "startedAt": sheet["created_at"].isoformat(), "lang": sheet["lang"],
        "savedAt": accounts._now(), "expireAt": expires, "entries": entries,
        "meta": {"firstBreakMs": None, "firstDriftMs": None},
        "notes": {"text": note["text"][:2000], "wispr": bool(note["wispr"])}})


class Note(BaseModel):
    model_config = ConfigDict(extra="forbid")
    text: Text = ""
    wispr: bool = False   # the ADULT dictated it (A5)


@router.patch("/sheets/{sheet_id}/note")
def set_note(sheet_id: str, body: Note, request: Request, authorization: str | None = Header(None)):
    _limit(request)
    fid, _ = accounts._who(authorization)
    db = accounts._db()
    _sheet_or_404(db, fid, sheet_id)
    changed = _run(lambda: db.update_sheet(fid, sheet_id, {"session_note": body.model_dump()}))
    return shown(changed)


@router.delete("/sheets/{sheet_id}")
def delete_sheet(sheet_id: str, request: Request, authorization: str | None = Header(None)):
    """A5 "Delete this session": hidden at once, gone for good after 10 s unless restored."""
    _limit(request)
    fid, _ = accounts._who(authorization)
    db = accounts._db()
    ends = db.soft_delete_sheet(fid, sheet_id) if _ID.match(sheet_id) else None
    if ends is None:
        raise HTTPException(404, "This sheet is not there. It may have been deleted.")
    db.delete_session(fid, sheet_id)   # the /sessions mirror goes at once; Undo writes it back
    speak_cache.clear(fid)             # and the voice clips; a later Listen makes them again
    return {"deleted": True, "undo_until": ends.isoformat()}


@router.post("/sheets/{sheet_id}/restore")
def restore_sheet(sheet_id: str, request: Request, authorization: str | None = Header(None)):
    _limit(request)
    fid, _ = accounts._who(authorization)
    verdict = accounts._db().restore_sheet(fid, sheet_id) if _ID.match(sheet_id) else "missing"
    if verdict == "gone":
        raise HTTPException(410, "The 10 seconds to undo have passed. The session is deleted.")
    if verdict == "missing":
        raise HTTPException(404, "There is no deleted sheet to bring back.")
    sheet = _sheet_or_404(accounts._db(), fid, sheet_id)
    if sheet["status"] == "completed":
        mirror_session(fid, sheet)
    return shown(sheet)


# ---------- Part 3: 16+ sheets ----------

# B13: a whole textbook page, as the under-16 compile allows (the stored original_text keeps 20000).
Page = Annotated[str, Field(max_length=20_000)]


class Create16Plus(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: Line
    text: Page
    subject: Line = "Homework"
    lang: Literal["en", "hi"] = "en"
    links: list[dict] = []


def _ai_ok(code: str | None, request: Request, authorization: str | None) -> bool:
    """Replaced by main.py with its own check (the access code, or a Google family's allowance)."""
    return False


def _family_16plus(authorization: str | None) -> tuple[str, dict | None]:
    fid, _ = accounts._who(authorization)
    family = accounts._db().get_family(fid)
    if not accounts.may_create_16plus(family):
        raise HTTPException(403, "Set the learner's age band first (16-17 with guardian, or 18+).")
    return fid, family


@router.post("/sheets/16plus")
def create_16plus(body: Create16Plus, request: Request,
                  authorization: str | None = Header(None)):
    _limit(request)
    fid, family = _family_16plus(authorization)
    if not body.links:
        raise HTTPException(422, "A 16+ sheet needs links.")
    return shown(_make_16plus(fid, family, body.text, body.title, body.subject, body.lang, body.links))


class Compile16Plus(BaseModel):
    model_config = ConfigDict(extra="forbid")
    text: Page
    title: Line = ""
    subject: Line = "Homework"
    lang: Literal["en", "hi"] = "en"


@router.post("/sheets/16plus/compile")
def compile_16plus(body: Compile16Plus, request: Request,
                   authorization: str | None = Header(None),
                   x_access_code: str | None = Header(None)):
    """B5: a 16+ learner pastes a page; it becomes 3-4 links. Names are scrubbed before the model
    sees the page. With the AI allowed, Gemini writes the links (cleaned by links.clean_links);
    otherwise, or if the model fails, the rules fallback splits the page into parts."""
    _limit(request)
    fid, family = _family_16plus(authorization)
    return make_16plus_from_text(fid, family, body.text, body.title, body.subject, body.lang,
                                 request, authorization, x_access_code)


def make_16plus_from_text(fid: str, family: dict | None, text: str, title: str, subject: str, lang: str,
                          request: Request, authorization: str | None, x_access_code: str | None) -> dict:
    """The one way a 16+ page becomes a sheet, for a pasted page and for an uploaded photo or PDF alike."""
    page, _ = pii.redact(text.strip())
    if not page:
        raise HTTPException(422, "Add the page first.")
    made, engine = [], "rules"
    # The page goes to Google's AI only where the family agreed to that, as for doubts: 18+, or 16-17 with the
    # guardian's agreement to the text that names it. Otherwise the rules links below are used.
    if doubt_ai.consent_covers_doubts(family) and _ai_ok(x_access_code, request, authorization) and guard.spend():
        made = clean_links(gemini_client.compile_links(page, lang) or [])
        engine = "model" if made else "rules"
    made = made or links_offline(page, lang)
    if not made:
        raise HTTPException(422, "We could not find steps in this page. Paste a longer page.")
    sheet = _make_16plus(fid, family, page, title, subject, lang, made)
    return {**shown(sheet), "engine": engine}


def _make_16plus(fid: str, family: dict | None, text: str, title: str, subject: str, lang: str,
                 links_raw: list[dict]) -> dict:
    """Store a 16+ sheet: page, title and every link scrubbed; link 1 is now, the rest next."""
    page, _ = pii.redact(text)
    title, _ = pii.redact(title)
    title = title.strip() or _auto_title(page)
    links_clean = []
    for i, raw in enumerate(links_raw[:4], start=1):
        raw, _ = pii.redact_deep(raw)
        # reply_lines is the server's alone: the live voice reads it without another leak check.
        links_clean.append({**raw, "link_id": i, "status": "now" if i == 1 else "next", "reply_lines": []})
    sheet = _run(lambda: accounts._db().create_sheet(fid, {
        "track": "16plus",
        "subject": (subject or "Homework")[:200],
        "title": title[:500],
        "main_question": links_clean[0].get("prompt", "")[:500] if links_clean else "",
        "lang": lang,
        "original_text": page[:20000],
        "learner_18_plus": accounts.learner_18_plus(family),
        "links": links_clean,
        "active_link_idx": 0,
    }))
    telemetry.log(fid, sheet["sheet_id"], "sheet_created_16plus")
    return sheet


class LinkAttempt(BaseModel):
    model_config = ConfigDict(extra="forbid")
    text: Text
    input_source: Literal["private_voice", "typed", "wispr"] = "typed"
    smart: bool = False     # an 18+ learner turned "Smart check" on: Google's AI may sort this answer
    lang: Literal["en", "hi"] = "en"


def _next_step(link: dict, matched: list[str]) -> dict:
    """The fixed lines' fill-ins: what this answer covered, and a hint for the first idea it did not.
    Each is leak-checked, so none of them hands over an idea that is still missing."""
    slots = link.get("expected_slots", [])
    missing = [s for s in slots if s["slot_id"] not in matched and s.get("required", True)]
    open_only = {**link, "expected_slots": missing}
    safe = lambda text: leak_guard.check_reply(text, open_only)[0] if text else ""   # noqa: E731
    first = missing[0] if missing else {}
    hint = safe(first.get("hint", "")) or (safe((link.get("clues") or [""])[0]) if missing else "")
    return {"matched_labels": [label for label in (safe(s.get("label", "")) for s in slots
                                                   if s["slot_id"] in matched) if label],
            "hint": hint, "starter": safe(first.get("starter", "")), "fact": safe(link.get("quick_fact", ""))}


@router.post("/sheets/{sheet_id}/links/{link_id}/attempt")
def attempt_link(sheet_id: str, link_id: int, body: LinkAttempt, request: Request,
                 authorization: str | None = Header(None),
                 x_access_code: str | None = Header(None)):
    _limit(request)
    fid, _ = accounts._who(authorization)
    db = accounts._db()
    sheet = _sheet_or_404(db, fid, sheet_id)
    if sheet["track"] != "16plus":
        raise HTTPException(422, "Only 16+ sheets have links.")
    if sheet["status"] != "in_progress":
        raise HTTPException(409, "Start the session before answering.")
    link = next((l for l in sheet["links"] if l["link_id"] == link_id), None)
    if link is None:
        raise HTTPException(404, "That link is not on this sheet.")
    if link["status"] not in ("now", "partial"):
        raise HTTPException(409, "This link is not active.")
    if link.get("paused_by_doubt_id"):
        raise HTTPException(409, "Resume the doubt before answering.")
    adult = accounts.learner_18_plus(db.get_family(fid))
    if body.input_source == "wispr" and not adult:
        raise HTTPException(403, "Wispr Flow is for learners of 18 and over.")

    def allow() -> bool:
        return (body.smart and adult and link_ai._ai_ok(x_access_code, request, authorization)
                and link_ai.allow_family(fid) and guard.spend())

    result = match_slots(link, body.text)
    judged = link_ai.judge(link, body.text, body.lang, allow)
    if judged["source"] == "ai" or judged["intent"] == "COMPLETE":
        needed = [s["slot_id"] for s in link.get("expected_slots", []) if s.get("required", True)]
        left = 0 if judged["intent"] == "COMPLETE" else sum(1 for i in needed if i not in judged["matched"])
        result = {**result, "matched": judged["matched"], "missing_count": left,
                  "result": "COMPLETE" if not left else "PARTIAL_ONE_LEFT" if left == 1 else "NEED_CLUE"}
    # B9: the learner's text box holds their whole current answer, so each attempt replaces the last:
    # a wrong first guess never reaches the draft, and "one part left" keeps both halves once.
    spoken = body.text.strip()[:2000]

    # "I don't know", a question or another topic is not the learner's answer: what they had stays,
    # so it never reaches the draft.
    patch: dict = ({} if judged["intent"] in ("DONT_KNOW", "QUESTION", "OFF_TOPIC", "DISTRESS", "SAFETY")
                   else {"spoken_text": spoken, "matched_slots": result["matched"]})
    fill = _next_step(link, judged["matched"])
    lines = link_ai.card_lines(judged["intent"], link.get("label", ""), fill, body.lang)
    patch["reply_lines"] = lines
    if result["result"] == "COMPLETE":
        adv = advance_link(sheet, link_id, "done")
        patch["status"] = "done"
        _run(lambda: db.update_link(fid, sheet_id, link_id, patch))
        for adv_link in adv.get("links", []):
            if adv_link["link_id"] != link_id and adv_link["status"] == "now":
                _run(lambda lid=adv_link["link_id"]: db.update_link(fid, sheet_id, lid, {"status": "now"}))
        sheet_patch = {k: v for k, v in adv.items() if k not in ("links",)}
        if sheet_patch:
            _run(lambda: db.update_sheet(fid, sheet_id, sheet_patch))
        changed = _sheet_or_404(db, fid, sheet_id)
    else:
        _run(lambda: db.update_link(fid, sheet_id, link_id, patch))
        changed = _sheet_or_404(db, fid, sheet_id)

    # The only page text this reply adds is the missing part's label: check it like a doubt answer,
    # so a label that names an answer word never reaches the learner (B14: a real leak check, logged).
    label, blocked = leak_guard.check_reply(result["missing_prompt"], link) if result["missing_prompt"] else ("", False)
    result = {**result, "missing_prompt": label, "intent": judged["intent"], "source": judged["source"],
              **fill, "lines": lines}
    telemetry.log(fid, sheet_id, "link_attempt", link_id=link_id, input_source=body.input_source)
    # B14: the A9 numbers count a 16+ link like a question (turn_end) and its leak check.
    telemetry.log(fid, sheet_id, "turn_end", link_id=link_id, input_source=body.input_source)
    telemetry.log(fid, sheet_id, "leak_check", link_id=link_id, leak_blocked=blocked)
    return {**shown(changed), "match": result}


class LinkPartial(BaseModel):
    model_config = ConfigDict(extra="forbid")
    text: Text = ""


@router.post("/sheets/{sheet_id}/links/{link_id}/save-partial")
def save_partial(sheet_id: str, link_id: int, body: LinkPartial, request: Request,
                 authorization: str | None = Header(None)):
    _limit(request)
    fid, _ = accounts._who(authorization)
    db = accounts._db()
    sheet = _sheet_or_404(db, fid, sheet_id)
    if sheet["track"] != "16plus":
        raise HTTPException(422, "Only 16+ sheets have links.")
    link = next((l for l in sheet["links"] if l["link_id"] == link_id), None)
    if link is None:
        raise HTTPException(404, "That link is not on this sheet.")
    if link["status"] not in ("now", "partial"):
        raise HTTPException(409, "This link is not active.")

    adv = advance_link(sheet, link_id, "partial")
    patch = {"spoken_text": body.text.strip()[:2000], "status": "partial"}
    _run(lambda: db.update_link(fid, sheet_id, link_id, patch))
    for adv_link in adv.get("links", []):
        if adv_link["link_id"] != link_id and adv_link["status"] == "now":
            _run(lambda lid=adv_link["link_id"]: db.update_link(fid, sheet_id, lid, {"status": "now"}))
    if "active_link_idx" in adv:
        _run(lambda: db.update_sheet(fid, sheet_id, {"active_link_idx": adv["active_link_idx"]}))
    return shown(_sheet_or_404(db, fid, sheet_id))


class LinkClue(BaseModel):
    model_config = ConfigDict(extra="forbid")
    rung: Rung


@router.post("/sheets/{sheet_id}/links/{link_id}/clue")
def link_clue(sheet_id: str, link_id: int, body: LinkClue, request: Request,
              authorization: str | None = Header(None)):
    """A7: the learner opened clue `rung` on this link. Kept on the server (test5), so the A8 path and
    /judge see "with a clue" after a reload. The deepest rung shown never goes back."""
    _limit(request)
    fid, _ = accounts._who(authorization)
    db = accounts._db()
    sheet = _sheet_or_404(db, fid, sheet_id)
    if sheet["track"] != "16plus":
        raise HTTPException(422, "Only 16+ sheets have links.")
    if sheet["status"] != "in_progress":
        raise HTTPException(409, "Start the session before answering.")
    link = next((l for l in sheet["links"] if l["link_id"] == link_id), None)
    if link is None:
        raise HTTPException(404, "That link is not on this sheet.")
    if link["status"] not in ("now", "partial"):
        raise HTTPException(409, "This link is not active.")
    if link.get("paused_by_doubt_id"):
        raise HTTPException(409, "Resume the doubt before answering.")
    before = link.get("max_clue_rung", 0)
    rung = max(before, body.rung)
    _run(lambda: db.update_link(fid, sheet_id, link_id, {"max_clue_rung": rung}))
    for shown_rung in range(before + 1, rung + 1):   # one clue_shown per new clue, as for under 16
        telemetry.log(fid, sheet_id, "clue_shown", link_id=link_id, clue_rung=shown_rung)
    return shown(_sheet_or_404(db, fid, sheet_id))


class DoubtAsk(BaseModel):
    model_config = ConfigDict(extra="forbid")
    question_text: Line
    via_wispr: bool = False
    smart: bool = True     # False: an 18+ learner said no to Google's AI at the start


@router.post("/sheets/{sheet_id}/links/{link_id}/doubt")
def ask_doubt(sheet_id: str, link_id: int, body: DoubtAsk, request: Request,
              authorization: str | None = Header(None),
              x_access_code: str | None = Header(None)):
    _limit(request)
    fid, _ = accounts._who(authorization)
    db = accounts._db()
    sheet = _sheet_or_404(db, fid, sheet_id)
    if sheet["track"] != "16plus":
        raise HTTPException(422, "Only 16+ sheets have links.")
    if sheet["status"] != "in_progress":
        raise HTTPException(409, "Start the session first.")
    link = next((l for l in sheet["links"] if l["link_id"] == link_id), None)
    if link is None:
        raise HTTPException(404, "That link is not on this sheet.")
    if not can_ask_doubt(link):
        raise HTTPException(409, "Resume the last doubt before asking another.")

    # The answer and its example are leak-checked inside make_doubt, whatever their source.
    doubt, blocked = make_doubt(
        sheet, link, body.question_text.strip(), body.via_wispr, sheet["lang"],
        allow_ai=lambda: body.smart and doubt_ai.allowed(db.get_family(fid), x_access_code, request, authorization))
    stored = _run(lambda: db.add_doubt(fid, sheet_id, doubt))
    _run(lambda: db.update_link(fid, sheet_id, link_id, {"paused_by_doubt_id": stored["doubt_id"]}))
    telemetry.log(fid, sheet_id, "doubt_asked", link_id=link_id)
    telemetry.log(fid, sheet_id, "leak_check", link_id=link_id, leak_blocked=blocked)
    return {"doubt": stored, "sheet": shown(_sheet_or_404(db, fid, sheet_id))}


@router.post("/sheets/{sheet_id}/links/{link_id}/resume")
def resume_link(sheet_id: str, link_id: int, request: Request,
                authorization: str | None = Header(None)):
    _limit(request)
    fid, _ = accounts._who(authorization)
    db = accounts._db()
    sheet = _sheet_or_404(db, fid, sheet_id)
    if sheet["track"] != "16plus":
        raise HTTPException(422, "Only 16+ sheets have links.")
    link = next((l for l in sheet["links"] if l["link_id"] == link_id), None)
    if link is None:
        raise HTTPException(404, "That link is not on this sheet.")
    if not link.get("paused_by_doubt_id"):
        raise HTTPException(409, "This link is not paused.")
    _run(lambda: db.update_link(fid, sheet_id, link_id, {"paused_by_doubt_id": None}))
    return shown(_sheet_or_404(db, fid, sheet_id))


class DraftText(BaseModel):
    model_config = ConfigDict(extra="forbid")
    text: Text


@router.put("/sheets/{sheet_id}/links/{link_id}/draft-text")
def save_draft_text(sheet_id: str, link_id: int, body: DraftText, request: Request,
                    authorization: str | None = Header(None)):
    _limit(request)
    fid, _ = accounts._who(authorization)
    db = accounts._db()
    sheet = _sheet_or_404(db, fid, sheet_id)
    if sheet["track"] != "16plus":
        raise HTTPException(422, "Only 16+ sheets have links.")
    link = next((l for l in sheet["links"] if l["link_id"] == link_id), None)
    if link is None:
        raise HTTPException(404, "That link is not on this sheet.")
    _run(lambda: db.update_link(fid, sheet_id, link_id, {"spoken_text": body.text.strip()[:2000]}))
    return {"saved": True}


@router.get("/sheets/{sheet_id}/draft")
def get_draft(sheet_id: str, request: Request, authorization: str | None = Header(None)):
    _limit(request)
    fid, _ = accounts._who(authorization, need="educator")
    sheet = _sheet_or_404(accounts._db(), fid, sheet_id)
    if sheet["track"] != "16plus":
        raise HTTPException(422, "Only 16+ sheets have a draft.")
    # "How you got here": tries per link from the session log, and the receipt's real counts (B9).
    db = accounts._db()
    attempts = [r["link_id"] for r in db.list_logs(fid, sheet_id) if r["event_type"] == "link_attempt" and r.get("link_id")]
    doubts = db.list_doubts(fid, sheet_id)
    draft = build_draft(sheet, {lid: attempts.count(lid) for lid in set(attempts)})
    return {**draft, "doubt_count": len(doubts), "words_saved": sum(1 for d in doubts if d.get("saved_to_glossary"))}


@router.post("/doubts/{doubt_id}/save-glossary")
def save_to_glossary(doubt_id: str, request: Request,
                     authorization: str | None = Header(None)):
    _limit(request)
    fid, _ = accounts._who(authorization)
    db = accounts._db()
    for sheet in db.list_sheets(fid):
        if sheet["track"] != "16plus":
            continue
        doubt = db.get_doubt(fid, sheet["sheet_id"], doubt_id)
        if doubt is None:
            continue
        if doubt["saved_to_glossary"]:
            return {"saved": True, "word_id": ""}
        word = db.add_glossary_word(fid, {
            "term": doubt["question_text"][:200],
            "short_answer": doubt["short_answer"],
            "example": doubt.get("example", ""),
            "source_sheet_id": sheet["sheet_id"],
            "source_title": sheet["title"],
            "lang": sheet["lang"],
        }, learner_18_plus=sheet.get("learner_18_plus", False))
        db.update_doubt(fid, sheet["sheet_id"], doubt_id, {"saved_to_glossary": True})
        return {"saved": True, "word_id": word["word_id"]}
    raise HTTPException(404, "That doubt was not found.")


@router.get("/notebook")
def notebook(request: Request, authorization: str | None = Header(None)):
    _limit(request)
    fid, _ = accounts._who(authorization, need="educator")
    db = accounts._db()
    sheets = db.list_sheets(fid)
    plus_sheets = [s for s in sheets if s["track"] == "16plus"]

    resume_sheet = None
    for s in plus_sheets:
        if s["status"] == "in_progress":
            resume_sheet = shown(s)
            break

    revisit_links: list[dict] = []
    for s in plus_sheets:
        for link in s.get("links", []):
            if link["status"] == "partial":
                revisit_links.append({
                    "sheet_id": s["sheet_id"], "title": s["title"],
                    "link_id": link["link_id"], "label": link["label"],
                    "spoken_text": link["spoken_text"],
                })

    glossary = db.list_glossary(fid)

    return {
        "resume_sheet": resume_sheet,
        # Whole sheets, as /study sees them: the notebook card needs each sheet's links (B3).
        "sheets": [shown(s) for s in plus_sheets],
        "revisit_links": revisit_links,
        "glossary_words": glossary,
    }

