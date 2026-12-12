"""Round 5 cognitive-workbook contracts: sheets, links, doubts, glossary words and session logs.

Frozen in Part 1 (r5/backend) so the under-16 flow (Part 2) and the 16+ workbench (Part 3) build
on the same shapes. The TypeScript mirror is web/frontend/src/lib/workbook.ts: change both or neither.

Constitution rules that live in the shapes themselves:
- Every model forbids unknown keys, so audio, transcripts or names cannot be stored by accident.
- SessionLog has no free-text field at all: it holds counts, ids and times, never words.
- An under-16 sheet holds cards only and a 16+ sheet holds links only (doubts are 16+ only).
- `answer_text` is the learner's own saved words, never an answer key.
"""
from __future__ import annotations

import secrets
from datetime import datetime, timedelta, timezone
from typing import Annotated, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, model_validator

from .cards import Bucket, Card, Line, Word, Words

# Retention (the user's rules, 11 Dec). U16_DAYS equals accounts.SESSION_DAYS (one school term);
# a test keeps them equal. Importing accounts here would loop through store.py.
# SessionLog rows live exactly as long as their sheet (the user's decision after Neon's Part 1
# review: a 7-day log under a 90-day sheet left A9 and A5 showing zeros).
U16_DAYS = 90
UNDO_SECONDS = 10

Track = Literal["under16", "16plus"]
Lang = Literal["en", "hi"]
SheetStatus = Literal["prep", "in_progress", "completed", "soft_deleted"]
LinkStatus = Literal["next", "now", "partial", "done"]
ApprovalStatus = Literal["pending", "approved"]
EventType = Literal["pii_redacted", "turn_end", "leak_check", "clue_shown", "audio_deleted",
                    "sheet_created_16plus", "link_attempt", "doubt_asked"]
# private_voice: the in-browser voice (the only voice under 16; its audio is deleted after the turn).
# wispr: 16+ only, text from the learner's own Wispr Flow app (no audio reaches us).
InputSource = Literal["private_voice", "typed", "wispr"]

Id = Annotated[str, Field(min_length=1, max_length=40, pattern=r"^[A-Za-z0-9_-]+$")]
Text = Annotated[str, Field(max_length=1000)]        # a note, a short answer
Spoken = Annotated[str, Field(max_length=2000)]      # a learner's words for one link
Rung = Annotated[int, Field(ge=0, le=3)]


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def new_id(prefix: str) -> str:
    return f"{prefix}-{secrets.token_hex(8)}"


def sheet_expiry(track: str, now: datetime, learner_18_plus: bool = False) -> Optional[datetime]:
    """Under 16: one school term. 16+ aged 16-17: also capped (DPDP counts them as children;
    the user picked option B on 11 Dec). Only a confirmed 18+ learner's work is kept until deleted."""
    if track == "16plus" and learner_18_plus:
        return None
    return now + timedelta(days=U16_DAYS)


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class GlossaryTerm(_Strict):
    term: Word
    gloss: Line


class SkippedItem(_Strict):
    q_num: Annotated[int, Field(ge=1, le=50)]
    reason: Line


class SessionNote(_Strict):
    text: Text = ""
    wispr: bool = False                # the ADULT dictated it with Wispr Flow (A5), never the child


class WorkbookCard(Card):
    """An under-16 question card: the existing Card plus parent approval and the A3b extras."""
    model_config = ConfigDict(extra="forbid")

    approval_status: ApprovalStatus = "pending"
    edited_via_wispr: bool = False             # the PARENT's edit in A2; a child never uses Wispr
    original_prompt: Line = ""                 # the compiled question, kept for Undo of an edit
    glossary_terms: list[GlossaryTerm] = Field(default_factory=list, max_length=10)
    flagged_for_grownup: bool = False
    clues: list[Line] = Field(default_factory=list, max_length=3)
    max_clue_rung: Rung = 0
    answer_text: Line = ""                     # the child's own saved words, never a key

    @model_validator(mode="after")
    def _mirror_approval(self):
        # Older readers (adaptive.py, r3/ui) look at parent_approved; keep it in step.
        self.parent_approved = self.approval_status == "approved"
        return self


class Slot(_Strict):
    slot_id: Word
    label: Line
    keywords: Bucket = Field(default_factory=list)
    required: bool = True
    hint: Line = ""                            # the next-step question when this idea is missing
    starter: Line = ""                         # a half-written sentence for it, with ___


class StemOptions(_Strict):
    options: list[Word] = Field(default_factory=list, max_length=4)
    known_vars: Words = Field(default_factory=list)
    find_var: Word = ""


class Link(_Strict):
    """One of a 16+ sheet's four links."""
    link_id: Annotated[int, Field(ge=1, le=4)]
    label: Word
    idea_title: Line = ""                      # A6/A7: the idea's short heading ("" shows label)
    prompt: Line
    idea_text: Line = ""
    idea_example: Line = ""
    quick_fact: Line = ""                      # shown when the learner asks instead of answering
    stem_options: Optional[StemOptions] = None
    expected_slots: list[Slot] = Field(default_factory=list, max_length=6)
    forbidden_answer_phrases: list[Line] = Field(default_factory=list, max_length=20)
    clues: list[Line] = Field(default_factory=list, max_length=3)
    status: LinkStatus = "next"
    paused_by_doubt_id: Optional[Id] = None
    spoken_text: Spoken = ""
    matched_slots: Words = Field(default_factory=list)
    reply_lines: list[Line] = Field(default_factory=list, max_length=4)   # the last next-step card
    max_clue_rung: Rung = 0


class Sheet(_Strict):
    sheet_id: Id
    family_id: Id
    track: Track
    subject: Word = "Homework"
    title: Line = ""
    main_question: Line = ""                   # 16+ A6: the brief's own question ("" shows title)
    lang: Lang = "en"
    # 16+ only. False (the safe default) means a 16-17-year-old: verified parental consent and the
    # same retention cap as under 16. Set at creation from the account's confirmed age, never patched.
    learner_18_plus: bool = False
    status: SheetStatus = "prep"
    prev_status: Optional[SheetStatus] = None   # the status to put back on Undo of a delete
    original_text: Annotated[str, Field(max_length=20000)] = ""
    pii_redacted: bool = False
    skipped_items: list[SkippedItem] = Field(default_factory=list, max_length=20)
    cards: list[WorkbookCard] = Field(default_factory=list, max_length=12)
    links: list[Link] = Field(default_factory=list, max_length=4)
    active_link_idx: Annotated[int, Field(ge=0, le=3)] = 0
    session_note: SessionNote = Field(default_factory=SessionNote)
    created_at: datetime = Field(default_factory=now_utc)
    updated_at: datetime = Field(default_factory=now_utc)
    deleted_at: Optional[datetime] = None
    expires_at: Optional[datetime] = None

    @model_validator(mode="after")
    def _one_kind_of_work(self):
        if self.track == "under16" and self.links:
            raise ValueError("An under-16 sheet holds question cards, not links.")
        if self.track == "16plus" and self.cards:
            raise ValueError("A 16+ sheet holds links, not question cards.")
        if self.track == "under16" and self.learner_18_plus:
            raise ValueError("An under-16 sheet cannot belong to an 18+ learner.")
        if self.links and self.active_link_idx >= len(self.links):
            raise ValueError("active_link_idx must point at one of the sheet's links.")
        return self


class Doubt(_Strict):
    """A 16+ learner's question while a link is paused. Never created for an under-16 sheet."""
    doubt_id: Id
    sheet_id: Id
    link_id: Annotated[int, Field(ge=1, le=4)]
    question_text: Line
    via_wispr: bool = False
    short_answer: Text = ""
    example: Line = ""
    saved_to_glossary: bool = False
    created_at: datetime = Field(default_factory=now_utc)
    expires_at: Optional[datetime] = None


class GlossaryWord(_Strict):
    """A word the learner cleared (N3). It outlives the sheet it came from; for a learner under 18
    it is still capped at U16_DAYS from when it was saved."""
    word_id: Id
    family_id: Id
    term: Word
    short_answer: Text = ""
    example: Line = ""
    source_sheet_id: Optional[Id] = None        # None once that sheet is deleted
    source_title: Line = ""
    lang: Lang = "en"
    created_at: datetime = Field(default_factory=now_utc)
    expires_at: Optional[datetime] = None       # None only for a confirmed 18+ learner


class SessionLog(_Strict):
    """One metric event for /judge (A9). Counts and times only: no words, no audio, no names."""
    log_id: Id
    sheet_id: Id
    event_type: EventType
    card_id: Optional[Word] = None                         # under 16: the question
    link_id: Optional[Annotated[int, Field(ge=1, le=4)]] = None   # 16+: the link
    input_source: Optional[InputSource] = None             # required on turn_end
    silence_held_ms: Optional[Annotated[int, Field(ge=0, le=600_000)]] = None
    clue_rung: Optional[Rung] = None
    leak_blocked: bool = False
    ts: datetime = Field(default_factory=now_utc)
    expires_at: Optional[datetime] = None                  # the sheet's own expiry

    @model_validator(mode="after")
    def _one_item(self):
        if self.card_id is not None and self.link_id is not None:
            raise ValueError("A log row is about one question or one link, not both.")
        if self.event_type == "turn_end" and self.input_source is None:
            raise ValueError("turn_end needs input_source, so audio deletion can be checked.")
        return self
