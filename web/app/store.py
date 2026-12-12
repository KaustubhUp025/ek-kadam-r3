"""Where family accounts live: Firestore in Mumbai (ACCOUNTS=firestore) or memory (tests, local).

Layout (Firestore Native, asia-south1):
  families/{fid}                       PIN hash, nickname, settings, failed PIN tries
  families/{fid}/sessions/{sid}        entries without audio or raw transcripts, notes, timing
  families/{fid}/consents/{auto}       consent given or withdrawn, with time and wording version
  tokens/{sha256(token)}               which family a sign-in or educator link opens, and how
  meta/ai-{date}                       calls to the AI today, shared by every server instance
  families/{fid}/sheets/{sid}          round 5 workbook sheets (cards under 16, links 16+), no audio
  families/{fid}/sheets/{sid}/logs/{l} SessionLog metric events for /judge, 7 days
  families/{fid}/sheets/{sid}/doubts/{d}  16+ doubts, deleted with their sheet
  families/{fid}/glossary/{wid}        words a 16+ learner cleared; they outlive the sheet
  google/{hmac(sub)}                   which family a Google account opens (no email, no name)
  google_seen/{hmac(sub)}              every key ever bound, with its daily AI count; it outlives
                                       the family so deleting or unlinking resets neither the cap
                                       nor the allowance (only the keyed hash, never the Google id)
Nothing is stored unless ACCOUNTS is set: without it the app runs on the browser alone.
Workbook expiry is enforced on read here; a Firestore TTL policy on `expires_at` (collection
groups sheets, logs, doubts) clears what nobody reads again. That policy is a deploy step.
"""
from __future__ import annotations

import copy
import os
import threading
from datetime import datetime, timedelta
from typing import Any

from .workbook import (UNDO_SECONDS, Doubt, GlossaryWord, SessionLog, Sheet, new_id, now_utc,
                       sheet_expiry)

_lock = threading.Lock()

_UNDO = timedelta(seconds=UNDO_SECONDS)
# Set only by the rules below, never by a caller's patch.
_SHEET_FIXED = {"sheet_id", "family_id", "track", "learner_18_plus", "created_at", "updated_at",
                "deleted_at", "expires_at", "prev_status"}
_DOUBT_FIXED = {"doubt_id", "sheet_id", "link_id", "created_at", "expires_at"}


class NotApproved(ValueError):
    """An under-16 sheet cannot start until the parent approved every question (route: 409)."""


class Locked(ValueError):
    """An under-16 sheet's questions and approvals are fixed once the child has started (409)."""


def _shown(sheet: dict | None, now: datetime) -> bool:
    return (sheet is not None and sheet["status"] != "soft_deleted"
            and (sheet.get("expires_at") is None or sheet["expires_at"] > now))


# What the child changes during a session. Everything else on a card is what the parent approved.
_PROGRESS = {"answer_text", "max_clue_rung", "flagged_for_grownup"}
_APPROVAL = {"approval_status", "parent_approved"}


def _content(card: dict) -> dict:
    return {k: v for k, v in card.items() if k not in _PROGRESS | _APPROVAL}


def _reapprove(old: dict, new: dict) -> dict:
    """In prep, editing an approved card's content (question, clues, choices, glossary...) sends
    it back to pending: approval covers exactly what the parent saw."""
    if new["track"] != "under16" or old["status"] != "prep":
        return new
    before = {c["card_id"]: _content(c) for c in old["cards"]}
    cards = [{**c, "approval_status": "pending", "parent_approved": False}
             if c["card_id"] in before and _content(c) != before[c["card_id"]] else c
             for c in new["cards"]]
    return {**new, "cards": cards}


def _check_gates(old: dict, new: dict) -> None:
    """Rules-only A2 gate: approve every card before the child starts; then the cards are locked
    (only the child's progress fields may change)."""
    if new["track"] != "under16":
        return
    if old["status"] == "prep" and new["status"] != "prep":
        if not new["cards"] or any(c["approval_status"] != "approved" for c in new["cards"]):
            raise NotApproved("Approve every question before the session starts.")
    if old["status"] != "prep":
        locked = lambda sheet: {c["card_id"]: {k: v for k, v in c.items() if k not in _PROGRESS}  # noqa: E731
                                for c in sheet["cards"]}
        if new["status"] == "prep" or locked(old) != locked(new):
            raise Locked("The questions are locked once the session has started.")


class _Workbook:
    """Round 5 sheet, doubt, glossary and log rules, written once for both stores.

    Each store supplies the primitives (_sheet_get/_set/_sheets_stream/_sheet_delete_all,
    _sub_get/_set/_stream for a sheet's "logs" and "doubts", _glossary_set/_stream/_delete).
    `now` can be passed in so tests can step the clock; it defaults to the real time.
    Results are plain dicts shaped by app.workbook; HTTP codes belong to the routes
    (restore "gone" is a 410, a missing sheet a 404).
    """

    # Primitives each store implements.
    def _sheet_get(self, fid: str, sid: str) -> dict | None: raise NotImplementedError
    def _sheet_set(self, fid: str, sid: str, data: dict) -> None: raise NotImplementedError
    def _sheets_stream(self, fid: str) -> list[dict]: raise NotImplementedError
    def _sheet_delete_all(self, fid: str, sid: str) -> None: raise NotImplementedError
    def _sub_get(self, fid: str, sid: str, kind: str, item_id: str) -> dict | None: raise NotImplementedError
    def _sub_set(self, fid: str, sid: str, kind: str, item_id: str, data: dict) -> None: raise NotImplementedError
    def _sub_stream(self, fid: str, sid: str, kind: str) -> list[dict]: raise NotImplementedError
    def _glossary_set(self, fid: str, wid: str, data: dict) -> None: raise NotImplementedError
    def _glossary_stream(self, fid: str) -> list[dict]: raise NotImplementedError
    def _glossary_delete(self, fid: str, wid: str) -> bool: raise NotImplementedError
    def delete_session(self, fid: str, sid: str) -> None: raise NotImplementedError

    def _sheet_mutate(self, fid: str, sid: str, change) -> dict | None:
        """Atomically read the sheet (or None), call change(sheet) and write what it returns
        (None: write nothing). A Firestore transaction, or a lock in memory."""
        raise NotImplementedError

    # Sheets
    def create_sheet(self, fid: str, sheet: dict, now: datetime | None = None) -> dict:
        now = now or now_utc()
        data = {**sheet, "family_id": fid, "sheet_id": sheet.get("sheet_id") or new_id("sh"),
                "created_at": now, "updated_at": now, "deleted_at": None, "prev_status": None}
        data["expires_at"] = sheet_expiry(data.get("track", ""), now,
                                          bool(data.get("learner_18_plus")))
        if data.get("track") == "under16":
            # A2: a new under-16 sheet always waits for the parent; approval comes only
            # through update_card, never from whoever created the sheet.
            data["status"] = "prep"
            data["cards"] = [{**c, "approval_status": "pending", "parent_approved": False}
                             for c in data.get("cards", [])]
        clean = Sheet.model_validate(data).model_dump()
        if clean["status"] == "soft_deleted":
            raise ValueError("A new sheet cannot start deleted.")
        if self._sheet_get(fid, clean["sheet_id"]) is not None:
            raise ValueError("That sheet already exists.")
        self._sheet_set(fid, clean["sheet_id"], clean)
        return clean

    def _alive(self, fid: str, sheet: dict | None, now: datetime) -> dict | None:
        """The sheet if it can be shown; purges one past its undo window or its expiry."""
        if sheet is None:
            return None
        if sheet["status"] == "soft_deleted":
            if now - sheet["deleted_at"] >= _UNDO:
                self.purge_sheet(fid, sheet["sheet_id"])
            return None
        if sheet.get("expires_at") is not None and sheet["expires_at"] <= now:
            self.purge_sheet(fid, sheet["sheet_id"])
            return None
        return sheet

    def get_sheet(self, fid: str, sid: str, now: datetime | None = None) -> dict | None:
        return self._alive(fid, self._sheet_get(fid, sid), now or now_utc())

    def list_sheets(self, fid: str, now: datetime | None = None, limit: int = 50) -> list[dict]:
        now = now or now_utc()
        alive = [s for s in (self._alive(fid, s, now) for s in self._sheets_stream(fid)) if s]
        return sorted(alive, key=lambda s: s["updated_at"], reverse=True)[:limit]

    def update_sheet(self, fid: str, sid: str, patch: dict, now: datetime | None = None) -> dict | None:
        """The changed sheet, or None if it is not there. Raises NotApproved / Locked (409s)."""
        now = now or now_utc()
        fixed = _SHEET_FIXED & set(patch)
        if fixed or patch.get("status") == "soft_deleted":
            raise ValueError(f"These fields are set by the store: {sorted(fixed) or ['status']}")

        def change(sheet):
            if not _shown(sheet, now):
                return None
            new = Sheet.model_validate({**sheet, **patch, "updated_at": now}).model_dump()
            new = Sheet.model_validate(_reapprove(sheet, new)).model_dump()
            _check_gates(sheet, new)
            return new

        return self._sheet_mutate(fid, sid, change)

    def update_card(self, fid: str, sid: str, card_id: str, patch: dict,
                    now: datetime | None = None) -> dict | None:
        """Change one under-16 card in one atomic write (approve, Wispr edit, flag, answer)."""
        return self._update_item(fid, sid, "cards", "card_id", card_id, patch, now)

    def update_link(self, fid: str, sid: str, link_id: int, patch: dict,
                    now: datetime | None = None) -> dict | None:
        """Change one 16+ link in one atomic write (spoken text, status, pause)."""
        return self._update_item(fid, sid, "links", "link_id", link_id, patch, now)

    def _update_item(self, fid, sid, field, key, item_id, patch, now):
        now = now or now_utc()
        if key in patch:
            raise ValueError(f"{key} cannot change.")

        def change(sheet):
            if not _shown(sheet, now):
                return None
            if not any(item[key] == item_id for item in sheet[field]):
                raise KeyError(f"No {key} {item_id} on this sheet.")
            items = [{**item, **patch} if item[key] == item_id else item for item in sheet[field]]
            new = Sheet.model_validate({**sheet, field: items, "updated_at": now}).model_dump()
            new = Sheet.model_validate(_reapprove(sheet, new)).model_dump()
            _check_gates(sheet, new)
            return new

        return self._sheet_mutate(fid, sid, change)

    def soft_delete_sheet(self, fid: str, sid: str, now: datetime | None = None) -> datetime | None:
        """Hide the sheet now and return the Undo deadline (None if there was no such sheet).
        After it, the sheet and its logs and doubts go. Everything gets expires_at = the
        deadline, so a TTL policy clears it even if nobody reads it again."""
        now = now or now_utc()
        ends = now + _UNDO

        def change(sheet):
            if not _shown(sheet, now):
                return None
            return {**sheet, "prev_status": sheet["status"], "status": "soft_deleted",
                    "deleted_at": now, "expires_at": ends}

        if self._sheet_mutate(fid, sid, change) is None:
            return None
        for kind, key in (("logs", "log_id"), ("doubts", "doubt_id")):
            for item in self._sub_stream(fid, sid, kind):
                self._sub_set(fid, sid, kind, item[key], {**item, "expires_at": ends})
        return ends

    def restore_sheet(self, fid: str, sid: str, now: datetime | None = None) -> str:
        """"restored" inside the undo window; "gone" at or after it (and purged); "missing"
        when there is no deleted sheet with this id."""
        now = now or now_utc()
        verdict = {"value": "missing"}

        def change(sheet):
            if sheet is None or sheet["status"] != "soft_deleted":
                return None
            if now - sheet["deleted_at"] >= _UNDO:
                verdict["value"] = "gone"
                return None
            verdict["value"] = "restored"
            return {**sheet, "status": sheet["prev_status"] or "prep", "prev_status": None,
                    "deleted_at": None, "expires_at": sheet_expiry(sheet["track"], sheet["created_at"],
                                              sheet.get("learner_18_plus", False))}

        restored = self._sheet_mutate(fid, sid, change)
        if verdict["value"] == "gone":
            self.purge_sheet(fid, sid)
        elif restored is not None:
            ends = restored["expires_at"]   # logs and doubts live as long as the sheet again
            for kind, key in (("logs", "log_id"), ("doubts", "doubt_id")):
                for item in self._sub_stream(fid, sid, kind):
                    self._sub_set(fid, sid, kind, item[key], {**item, "expires_at": ends})
        return verdict["value"]

    def purge_sheet(self, fid: str, sid: str) -> None:
        """Delete the sheet with its logs and doubts. Glossary words stay (the learner's), with
        the source title kept as text and the link to the sheet cleared."""
        self._sheet_delete_all(fid, sid)
        self.delete_session(fid, sid)   # r5 Part 2: a completed sheet's /sessions mirror goes too
        for word in self._glossary_stream(fid):
            if word.get("source_sheet_id") == sid:
                self._glossary_set(fid, word["word_id"], {**word, "source_sheet_id": None})

    # SessionLog (A9 /judge metrics): kept exactly as long as the sheet
    def add_log(self, fid: str, sid: str, event: dict, now: datetime | None = None) -> dict | None:
        """None when the sheet is gone: a deleted sheet collects no more metrics."""
        now = now or now_utc()
        sheet = self.get_sheet(fid, sid, now)
        if sheet is None:
            return None
        clean = SessionLog.model_validate({**event, "sheet_id": sid, "ts": event.get("ts") or now,
                                           "log_id": event.get("log_id") or new_id("lg"),
                                           "expires_at": sheet["expires_at"]}).model_dump()
        self._sub_set(fid, sid, "logs", clean["log_id"], clean)
        return clean

    def list_logs(self, fid: str, sid: str, now: datetime | None = None) -> list[dict]:
        now = now or now_utc()
        if self.get_sheet(fid, sid, now) is None:
            return []
        logs = [log for log in self._sub_stream(fid, sid, "logs")
                if log["expires_at"] is None or log["expires_at"] > now]
        return sorted(logs, key=lambda log: log["ts"])

    # Doubts (16+ only)
    def add_doubt(self, fid: str, sid: str, doubt: dict, now: datetime | None = None) -> dict:
        now = now or now_utc()
        sheet = self.get_sheet(fid, sid, now)
        if sheet is None:
            raise KeyError("No such sheet.")
        if sheet["track"] != "16plus":
            raise ValueError("Doubts are for 16+ sheets only.")
        if not any(link["link_id"] == doubt.get("link_id") for link in sheet["links"]):
            raise ValueError("No such link on this sheet.")
        clean = Doubt.model_validate({**doubt, "sheet_id": sid, "created_at": now,
                                      "doubt_id": doubt.get("doubt_id") or new_id("db"),
                                      "expires_at": sheet["expires_at"]}).model_dump()
        self._sub_set(fid, sid, "doubts", clean["doubt_id"], clean)
        return clean

    def get_doubt(self, fid: str, sid: str, did: str, now: datetime | None = None) -> dict | None:
        if self.get_sheet(fid, sid, now) is None:
            return None
        return self._sub_get(fid, sid, "doubts", did)

    def update_doubt(self, fid: str, sid: str, did: str, patch: dict,
                     now: datetime | None = None) -> dict | None:
        fixed = _DOUBT_FIXED & set(patch)
        if fixed:
            raise ValueError(f"These fields are set by the store: {sorted(fixed)}")
        doubt = self.get_doubt(fid, sid, did, now)
        if doubt is None:
            return None
        clean = Doubt.model_validate({**doubt, **patch}).model_dump()
        self._sub_set(fid, sid, "doubts", did, clean)
        return clean

    def list_doubts(self, fid: str, sid: str, now: datetime | None = None) -> list[dict]:
        if self.get_sheet(fid, sid, now) is None:
            return []
        return sorted(self._sub_stream(fid, sid, "doubts"), key=lambda d: d["created_at"])

    # Glossary (N3 "Words I cleared"): account-scoped. Kept until deleted for a confirmed 18+
    # learner; capped at U16_DAYS for anyone younger (DPDP, option B).
    def add_glossary_word(self, fid: str, word: dict, now: datetime | None = None,
                          learner_18_plus: bool = False) -> dict:
        """The source sheet's age decides when it can be read; otherwise `learner_18_plus`."""
        now = now or now_utc()
        source = word.get("source_sheet_id") and self.get_sheet(fid, word["source_sheet_id"], now)
        adult = bool(source["learner_18_plus"]) if source else learner_18_plus
        clean = GlossaryWord.model_validate({**word, "family_id": fid, "created_at": now,
                                             "word_id": word.get("word_id") or new_id("gw"),
                                             "expires_at": sheet_expiry("16plus", now, adult)}
                                            ).model_dump()
        self._glossary_set(fid, clean["word_id"], clean)
        return clean

    def list_glossary(self, fid: str, now: datetime | None = None) -> list[dict]:
        now = now or now_utc()
        kept = []
        for word in self._glossary_stream(fid):
            if word.get("expires_at") is not None and word["expires_at"] <= now:
                self._glossary_delete(fid, word["word_id"])
            else:
                kept.append(word)
        return sorted(kept, key=lambda w: w["created_at"], reverse=True)

    def delete_glossary_word(self, fid: str, wid: str) -> bool:
        return self._glossary_delete(fid, wid)


class MemoryStore(_Workbook):
    def __init__(self):
        self.families: dict[str, dict] = {}
        self.sessions: dict[str, dict[str, dict]] = {}
        self.consents: dict[str, list[dict]] = {}
        self.tokens: dict[str, dict] = {}
        self.ai: dict[str, int] = {}
        self.sheets: dict[str, dict[str, dict]] = {}
        self.sheet_subs: dict[tuple[str, str], dict[str, dict[str, dict]]] = {}
        self.glossary: dict[str, dict[str, dict]] = {}
        self.google: dict[str, dict] = {}
        self.google_seen: dict[str, dict] = {}

    def get_family(self, fid):
        return copy.deepcopy(self.families.get(fid))

    # Google sign-in: key = HMAC of Google's account id (accounts.py), never the id itself.
    def google_family(self, key):
        found = self.google.get(key)
        return found["family"] if found else None

    def bind_google(self, key, fid, now):
        """Map the key to fid unless it is taken; returns the family that owns it."""
        with _lock:
            found = self.google.setdefault(key, {"family": fid, "createdAt": now})
            if found["family"] == fid:
                self.google_seen.setdefault(key, {"createdAt": now, "aiQuota": {}})
            return found["family"]

    def unbind_google(self, key):
        self.google.pop(key, None)

    def google_known(self, key):
        return key in self.google_seen

    def count_google(self):
        """Every Google key ever bound, live or not: the cap on new Google families."""
        return len(self.google_seen)

    def take_quota(self, key, day, cap, field="aiQuota"):
        """One of a Google key's `cap` uses for `day`; False when they are used up. `field` names the
        count: aiQuota for compiles, doubtQuota for 16+ doubts."""
        with _lock:
            seen = self.google_seen.get(key)
            if seen is None:
                return False
            used = (seen.get(field) or {}).get(day, 0)
            if used >= cap:
                return False
            seen[field] = {day: used + 1}   # only today's count is kept
            return True

    def put_family(self, fid, data):
        self.families[fid] = copy.deepcopy(data)

    def update_family(self, fid, patch):
        family = self.families[fid]
        for key, value in patch.items():   # "a.b" updates one field inside a map, as in Firestore
            target = family
            *path, last = key.split(".")
            for part in path:
                target = target.setdefault(part, {})
            target[last] = copy.deepcopy(value)

    def reserve_pin_try(self, fid, now, tries, lock):
        with _lock:
            family = self.families.get(fid)
            return _reserve(family, now, tries, lock) if family else "unknown"

    def put_session(self, fid, sid, data):
        self.sessions.setdefault(fid, {})[sid] = copy.deepcopy(data)

    def list_sessions(self, fid, limit):
        found = sorted(self.sessions.get(fid, {}).items(), key=lambda kv: kv[1].get("startedAt", ""),
                       reverse=True)[:limit]
        return [{"id": sid, **copy.deepcopy(data)} for sid, data in found]

    def delete_sessions(self, fid):
        return len(self.sessions.pop(fid, {}))

    def delete_session(self, fid, sid):
        self.sessions.get(fid, {}).pop(sid, None)

    def add_consent(self, fid, record):
        self.consents.setdefault(fid, []).append(copy.deepcopy(record))

    def list_consents(self, fid):
        return copy.deepcopy(self.consents.get(fid, []))

    def put_token(self, digest, data):
        self.tokens[digest] = copy.deepcopy(data)

    def get_token(self, digest):
        return copy.deepcopy(self.tokens.get(digest))

    def delete_token(self, digest):
        self.tokens.pop(digest, None)

    def delete_tokens(self, fid, kind=None, keep=None):
        for digest in [d for d, v in self.tokens.items()
                       if v["family"] == fid and (kind is None or v["kind"] == kind) and d != keep]:
            del self.tokens[digest]

    def delete_family(self, fid):
        self.delete_tokens(fid)
        for key in [k for k, v in self.google.items() if v["family"] == fid]:
            del self.google[key]
        for sid in list(self.sheets.get(fid, {})):
            self._sheet_delete_all(fid, sid)
        for table in (self.families, self.sessions, self.consents, self.sheets, self.glossary):
            table.pop(fid, None)

    # Workbook primitives (rules live in _Workbook).
    def _sheet_get(self, fid, sid):
        return copy.deepcopy(self.sheets.get(fid, {}).get(sid))

    def _sheet_set(self, fid, sid, data):
        self.sheets.setdefault(fid, {})[sid] = copy.deepcopy(data)

    def _sheets_stream(self, fid):
        return copy.deepcopy(list(self.sheets.get(fid, {}).values()))

    def _sheet_delete_all(self, fid, sid):
        self.sheet_subs.pop((fid, sid), None)
        self.sheets.get(fid, {}).pop(sid, None)

    def _sub_get(self, fid, sid, kind, item_id):
        return copy.deepcopy(self.sheet_subs.get((fid, sid), {}).get(kind, {}).get(item_id))

    def _sub_set(self, fid, sid, kind, item_id, data):
        self.sheet_subs.setdefault((fid, sid), {}).setdefault(kind, {})[item_id] = copy.deepcopy(data)

    def _sub_stream(self, fid, sid, kind):
        return copy.deepcopy(list(self.sheet_subs.get((fid, sid), {}).get(kind, {}).values()))

    def _sheet_mutate(self, fid, sid, change):
        with _lock:
            new = change(self._sheet_get(fid, sid))
            if new is not None:
                self._sheet_set(fid, sid, new)
            return copy.deepcopy(new)

    def _glossary_set(self, fid, wid, data):
        self.glossary.setdefault(fid, {})[wid] = copy.deepcopy(data)

    def _glossary_stream(self, fid):
        return copy.deepcopy(list(self.glossary.get(fid, {}).values()))

    def _glossary_delete(self, fid, wid):
        return self.glossary.get(fid, {}).pop(wid, None) is not None

    def claim_ai(self, day, wanted, cap):
        with _lock:
            used = self.ai.get(day, 0)
            granted = max(0, min(wanted, cap - used))
            self.ai[day] = used + granted
            return granted


class FirestoreStore(_Workbook):
    def __init__(self):
        from google.cloud import firestore   # only needed when accounts are on
        self._fs = firestore
        self.db = firestore.Client(project=os.getenv("GCP_PROJECT") or None)

    def _family(self, fid):
        return self.db.collection("families").document(fid)

    def get_family(self, fid):
        snap = self._family(fid).get()
        return snap.to_dict() if snap.exists else None

    def google_family(self, key):
        snap = self.db.collection("google").document(key).get()
        return snap.get("family") if snap.exists else None

    def bind_google(self, key, fid, now):
        ref = self.db.collection("google").document(key)

        @self._fs.transactional
        def bind(transaction):
            snap = ref.get(transaction=transaction)
            if snap.exists:
                return snap.get("family")
            seen = self.db.collection("google_seen").document(key)
            seen_snap = seen.get(transaction=transaction)
            transaction.set(ref, {"family": fid, "createdAt": now})
            if not seen_snap.exists:
                transaction.set(seen, {"createdAt": now, "aiQuota": {}})
            return fid

        return bind(self.db.transaction())

    def unbind_google(self, key):
        self.db.collection("google").document(key).delete()

    def google_known(self, key):
        return self.db.collection("google_seen").document(key).get().exists

    def count_google(self):
        result = self.db.collection("google_seen").count().get()
        return int(result[0][0].value)

    def take_quota(self, key, day, cap, field="aiQuota"):
        ref = self.db.collection("google_seen").document(key)

        @self._fs.transactional
        def take(transaction):
            snap = ref.get(transaction=transaction)
            if not snap.exists:
                return False
            used = (snap.to_dict().get(field) or {}).get(day, 0)
            if used >= cap:
                return False
            transaction.update(ref, {field: {day: used + 1}})
            return True

        return take(self.db.transaction())

    def put_family(self, fid, data):
        self._family(fid).set(data)

    def update_family(self, fid, patch):
        self._family(fid).update(patch)

    def reserve_pin_try(self, fid, now, tries, lock):
        ref = self._family(fid)

        @self._fs.transactional
        def reserve(transaction):
            snap = ref.get(transaction=transaction)
            if not snap.exists:
                return "unknown"
            family = snap.to_dict()
            verdict = _reserve(family, now, tries, lock)
            transaction.update(ref, {"failedPins": family["failedPins"], "lockedUntil": family["lockedUntil"]})
            return verdict

        return reserve(self.db.transaction())

    def put_session(self, fid, sid, data):
        self._family(fid).collection("sessions").document(sid).set(data)

    def list_sessions(self, fid, limit):
        query = (self._family(fid).collection("sessions")
                 .order_by("startedAt", direction=self._fs.Query.DESCENDING).limit(limit))
        return [{"id": snap.id, **snap.to_dict()} for snap in query.stream()]

    def delete_session(self, fid, sid):
        self._family(fid).collection("sessions").document(sid).delete()

    def delete_sessions(self, fid):
        count = 0
        for snap in self._family(fid).collection("sessions").stream():
            snap.reference.delete()
            count += 1
        return count

    def add_consent(self, fid, record):
        self._family(fid).collection("consents").add(record)

    def list_consents(self, fid):
        return [snap.to_dict() for snap in self._family(fid).collection("consents").stream()]

    def put_token(self, digest, data):
        self.db.collection("tokens").document(digest).set(data)

    def get_token(self, digest):
        snap = self.db.collection("tokens").document(digest).get()
        return snap.to_dict() if snap.exists else None

    def delete_token(self, digest):
        self.db.collection("tokens").document(digest).delete()

    def delete_tokens(self, fid, kind=None, keep=None):
        query = self.db.collection("tokens").where(filter=self._fs.FieldFilter("family", "==", fid))
        for snap in query.stream():
            if (kind is None or snap.get("kind") == kind) and snap.id != keep:
                snap.reference.delete()

    def delete_family(self, fid):
        self.delete_tokens(fid)
        query = self.db.collection("google").where(filter=self._fs.FieldFilter("family", "==", fid))
        for snap in query.stream():
            snap.reference.delete()
        family = self._family(fid)
        for snap in family.collection("sheets").stream():
            self._sheet_delete_all(fid, snap.id)
        for name in ("sessions", "consents", "glossary"):
            for snap in family.collection(name).stream():
                snap.reference.delete()
        family.delete()

    def claim_ai(self, day, wanted, cap):
        ref = self.db.collection("meta").document(f"ai-{day}")

        @self._fs.transactional
        def claim(transaction):
            snap = ref.get(transaction=transaction)
            used = (snap.to_dict() or {}).get("count", 0) if snap.exists else 0
            granted = max(0, min(wanted, cap - used))
            if granted:
                transaction.set(ref, {"count": used + granted}, merge=True)
            return granted

        return claim(self.db.transaction())

    # Workbook primitives (rules live in _Workbook). Firestore cannot hold an array directly
    # inside an array (a card's concept_rubric.required is one), so those are wrapped on write.
    def _sheets(self, fid):
        return self._family(fid).collection("sheets")

    def _sheet_get(self, fid, sid):
        snap = self._sheets(fid).document(sid).get()
        return _fs_decode(snap.to_dict()) if snap.exists else None

    def _sheet_set(self, fid, sid, data):
        self._sheets(fid).document(sid).set(_fs_encode(data))

    def _sheets_stream(self, fid):
        return [_fs_decode(snap.to_dict()) for snap in self._sheets(fid).stream()]

    def _sheet_mutate(self, fid, sid, change):
        ref = self._sheets(fid).document(sid)

        @self._fs.transactional
        def run(transaction):
            snap = ref.get(transaction=transaction)
            new = change(_fs_decode(snap.to_dict()) if snap.exists else None)
            if new is not None:
                transaction.set(ref, _fs_encode(new))
            return new

        return run(self.db.transaction())

    def _sheet_delete_all(self, fid, sid):
        ref = self._sheets(fid).document(sid)
        for kind in ("logs", "doubts"):
            for snap in ref.collection(kind).stream():
                snap.reference.delete()
        ref.delete()

    def _sub(self, fid, sid, kind):
        return self._sheets(fid).document(sid).collection(kind)

    def _sub_get(self, fid, sid, kind, item_id):
        snap = self._sub(fid, sid, kind).document(item_id).get()
        return _fs_decode(snap.to_dict()) if snap.exists else None

    def _sub_set(self, fid, sid, kind, item_id, data):
        self._sub(fid, sid, kind).document(item_id).set(_fs_encode(data))

    def _sub_stream(self, fid, sid, kind):
        return [_fs_decode(snap.to_dict()) for snap in self._sub(fid, sid, kind).stream()]

    def _glossary_set(self, fid, wid, data):
        self._family(fid).collection("glossary").document(wid).set(_fs_encode(data))

    def _glossary_stream(self, fid):
        return [_fs_decode(snap.to_dict()) for snap in self._family(fid).collection("glossary").stream()]

    def _glossary_delete(self, fid, wid):
        ref = self._family(fid).collection("glossary").document(wid)
        if not ref.get().exists:
            return False
        ref.delete()
        return True


_NESTED = "_items"   # Firestore: an array inside an array is stored as [{"_items": [...]}, ...]


def _fs_encode(value: Any) -> Any:
    if isinstance(value, dict):
        return {k: _fs_encode(v) for k, v in value.items()}
    if isinstance(value, list):
        return [{_NESTED: _fs_encode(v)} if isinstance(v, list) else _fs_encode(v) for v in value]
    return value


def _fs_decode(value: Any) -> Any:
    if isinstance(value, dict):
        if set(value) == {_NESTED}:
            return _fs_decode(value[_NESTED])
        return {k: _fs_decode(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_fs_decode(v) for v in value]
    return value


def _reserve(family, now, tries, lock):
    """Count a PIN try before the PIN is checked (a right PIN clears it), so tries sent at the
    same moment cannot all slip past the limit. Changes `family` in place."""
    if family.get("lockedUntil", 0) > now:
        return "locked"
    recent = [t for t in family.get("failedPins", []) if now - t < lock]
    if len(recent) >= tries:
        family.update(failedPins=recent, lockedUntil=now + lock)
        return "locked"
    family.update(failedPins=recent + [now], lockedUntil=0)
    return "ok"


_store = {"value": None, "made": False}


def get():
    """The configured store, or None when accounts are off."""
    if not _store["made"]:
        kind = os.getenv("ACCOUNTS", "")
        _store["value"] = FirestoreStore() if kind == "firestore" else MemoryStore() if kind == "memory" else None
        _store["made"] = True
    return _store["value"]


def reset(value=None):
    """Tests: start from an empty store (or the one given)."""
    _store.update(value=value, made=value is not None)
