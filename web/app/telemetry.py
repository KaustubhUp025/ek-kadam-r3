"""SessionLog: the metric events behind the /judge X-Ray (A9). Rules only, no model.

Honesty rule 1 (DESIGN_SPEC): every value A9 shows comes from these rows for that sheet.
Rows carry counts, ids and times only: no words, no audio, no names (app.workbook.SessionLog).
Without ACCOUNTS there is no store, and log() does nothing.
"""
from __future__ import annotations

from collections import Counter
from datetime import datetime

from . import store
from .workbook import EventType, InputSource, SessionLog


def log(fid: str, sheet_id: str, event_type: EventType, *, card_id: str | None = None,
        link_id: int | None = None, input_source: InputSource | None = None,
        silence_held_ms: int | None = None, clue_rung: int | None = None,
        leak_blocked: bool = False, now: datetime | None = None) -> dict | None:
    """Record one event. None when accounts are off or the sheet is gone.
    Emit turn_end only for a submitted answer, with its input_source; after a private_voice
    turn, emit audio_deleted for the same card or link once the audio is dropped."""
    db = store.get()
    if db is None:
        return None
    event = {"event_type": event_type, "card_id": card_id, "link_id": link_id,
             "input_source": input_source, "silence_held_ms": silence_held_ms,
             "clue_rung": clue_rung, "leak_blocked": leak_blocked}
    SessionLog.model_validate({**event, "log_id": "check", "sheet_id": sheet_id})   # fail fast
    return db.add_log(fid, sheet_id, event, now=now)


def _item(row: dict):
    """The question (under 16) or link (16+) a row is about."""
    if row.get("card_id"):
        return "card", row["card_id"]
    if row.get("link_id") is not None:
        return "link", row["link_id"]
    return None


def summarize(rows: list[dict]) -> dict:
    """The A9 numbers from a sheet's rows."""
    kinds = lambda name: [r for r in rows if r["event_type"] == name]   # noqa: E731
    turns, leaks, clues = kinds("turn_end"), kinds("leak_check"), kinds("clue_shown")
    silences = [r["silence_held_ms"] for r in turns if r.get("silence_held_ms") is not None]
    rungs = [r["clue_rung"] for r in clues if r.get("clue_rung") is not None]
    # Only the in-browser private voice sends us audio; typed and Wispr turns have none.
    voice = Counter(_item(r) for r in turns if r.get("input_source") == "private_voice")
    deleted = Counter(_item(r) for r in kinds("audio_deleted"))
    return {
        "name_hidden": bool(kinds("pii_redacted")),
        "question_count": len({_item(r) for r in turns} - {None}),
        "max_silence_ms": max(silences, default=0),
        "leak_checks": len(leaks),
        "leak_blocks": sum(1 for r in leaks if r.get("leak_blocked")),
        "max_clue_rung": max(rungs, default=0),
        "voice_turns": sum(voice.values()),
        # Per question or link: every voice turn has its own audio_deleted. None: no voice used.
        "audio_deleted": all(deleted[item] >= n for item, n in voice.items()) if voice else None,
    }


def aggregate(fid: str, sheet_id: str, now: datetime | None = None) -> dict | None:
    """The A9 numbers for one sheet, or None when accounts are off or the sheet is gone."""
    db = store.get()
    if db is None or db.get_sheet(fid, sheet_id, now) is None:
        return None
    return summarize(db.list_logs(fid, sheet_id, now))
