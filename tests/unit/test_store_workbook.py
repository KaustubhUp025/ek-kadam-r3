"""Round 5 Part 1: workbook sheets, doubts, glossary and SessionLog on BOTH stores.

The same contract runs on MemoryStore and on FirestoreStore against the real Firestore emulator
(Neon risk 2: no mismatch at deploy time). The emulator is started here if it is not already
running: `gcloud components install cloud-firestore-emulator` (Java 11+). Without it the
firestore half is skipped with a reason; the Part 1 gate requires 0 skips.
"""
from __future__ import annotations

import os
import re
import shutil
import socket
import subprocess
import time
import urllib.request
from datetime import timedelta

import pytest
from pydantic import ValidationError

from app import accounts, store, telemetry, workbook
from app.store import Locked, NotApproved
from app.workbook import SessionLog, Sheet, WorkbookCard, now_utc

PROJECT = "ek-kadam-test"
HOST = os.getenv("FIRESTORE_EMULATOR_HOST", "127.0.0.1:8786")
FID, OTHER = "FAMILY01", "FAMILY02"
T0 = now_utc()
AUDIO_KEY = re.compile(r"audio|wav|webm|blob|recording|mp3", re.I)


def _up() -> bool:
    try:
        with urllib.request.urlopen(f"http://{HOST}/", timeout=1) as reply:
            return reply.status == 200
    except OSError:
        return False


@pytest.fixture(scope="session")
def emulator():
    """The Firestore emulator's host:port, started for this run if needed."""
    if _up():
        yield HOST
        return
    gcloud = shutil.which("gcloud")
    if not gcloud:
        pytest.skip("gcloud not found: the Firestore half of the store contract did not run")
    host, port = HOST.split(":")
    with socket.socket() as probe:
        if probe.connect_ex((host, int(port))) == 0:
            pytest.skip(f"{HOST} is busy with something that is not the emulator")
    proc = subprocess.Popen([gcloud, "emulators", "firestore", "start", f"--host-port={HOST}",
                             f"--project={PROJECT}"], stdout=subprocess.DEVNULL,
                            stderr=subprocess.DEVNULL)
    try:
        for _ in range(120):
            if _up():
                break
            if proc.poll() is not None:
                pytest.skip("The Firestore emulator did not start (is the gcloud component installed?)")
            time.sleep(0.5)
        else:
            pytest.skip("The Firestore emulator did not answer within 60 s")
        yield HOST
    finally:
        if os.name == "nt":   # gcloud.cmd starts java; end the whole tree
            subprocess.run(["taskkill", "/T", "/F", "/PID", str(proc.pid)], capture_output=True)
        else:
            proc.terminate()


def _clear_emulator():
    request = urllib.request.Request(
        f"http://{HOST}/emulator/v1/projects/{PROJECT}/databases/(default)/documents", method="DELETE")
    urllib.request.urlopen(request, timeout=5).close()


@pytest.fixture(params=["memory", "firestore"])
def db(request, monkeypatch):
    if request.param == "memory":
        made = store.MemoryStore()
    else:
        request.getfixturevalue("emulator")
        monkeypatch.setenv("FIRESTORE_EMULATOR_HOST", HOST)
        monkeypatch.setenv("GCP_PROJECT", PROJECT)
        _clear_emulator()
        made = store.FirestoreStore()
    store.reset(made)
    yield made
    store.reset()


def u16(**extra) -> dict:
    return {"track": "under16", "subject": "EVS", "title": "Plants", "cards": [{
        "card_id": "q1", "question_literal": "Why do plants need sunlight?",
        "concept_rubric": {"text": "to make food", "required": [["food", "khana"], ["energy"]]},
        "glossary_terms": [{"term": "sunlight", "gloss": "light from the sun"}],
        "clues": ["Look at the leaf.", "Think of a kitchen.", "Food or water?"]}], **extra}


def adult(**extra) -> dict:
    return {"track": "16plus", "learner_18_plus": True, "subject": "Economics",
            "title": "RBI repo rate", "links": [{
        "link_id": n, "label": f"Link {n}", "prompt": f"Explain step {n}.",
        "expected_slots": [{"slot_id": "s1", "label": "cause", "keywords": ["repo", "rate"]}],
        "forbidden_answer_phrases": ["old loans stay the same"]} for n in (1, 2, 3, 4)], **extra}


def snapshot(db) -> list:
    """Every stored value, to scan for audio."""
    if isinstance(db, store.MemoryStore):
        return [vars(db)]
    found = []

    def walk(collections):
        for collection in collections:
            for ref in collection.list_documents():   # also parents that only hold subcollections
                snap = ref.get()
                if snap.exists:
                    found.append({ref.id: snap.to_dict()})
                walk(ref.collections())

    walk(db.db.collections())
    return found


def keys(value) -> list[str]:
    if isinstance(value, dict):
        return [str(k) for k in value] + [k for v in value.values() for k in keys(v)]
    if isinstance(value, (list, tuple)):
        return [k for v in value for k in keys(v)]
    return []


# Models (no store)

def test_retention_constants_match_the_users_rules():
    assert workbook.U16_DAYS == accounts.SESSION_DAYS == 90
    assert workbook.UNDO_SECONDS == 10
    assert not hasattr(workbook, "LOG_DAYS")      # logs live as long as their sheet (user, 11 Dec)


def test_models_refuse_unknown_keys_so_audio_cannot_be_stored():
    with pytest.raises(ValidationError):
        SessionLog(log_id="lg-1", sheet_id="sh-1", event_type="turn_end", audio=b"x")
    with pytest.raises(ValidationError):
        Sheet(sheet_id="sh-1", family_id=FID, track="under16", audio_b64="AAAA")
    with pytest.raises(ValidationError):
        WorkbookCard(card_id="q1", question_literal="Q?", recording="x")
    assert not [k for k in SessionLog.model_fields if AUDIO_KEY.search(k)]


def test_session_log_has_no_free_text_field():
    # Frozen: ids, an event name, numbers, a flag and times. Adding a field is a contract change.
    assert set(SessionLog.model_fields) == {"log_id", "sheet_id", "event_type", "card_id",
                                            "link_id", "input_source", "silence_held_ms",
                                            "clue_rung", "leak_blocked", "ts", "expires_at"}
    with pytest.raises(ValidationError):
        SessionLog(log_id="lg-1", sheet_id="sh-1", event_type="turn_end", input_source="typed",
                   card_id="x" * 81)


def test_session_log_rows_are_about_one_item_and_turns_say_how():
    with pytest.raises(ValidationError):
        SessionLog(log_id="lg-1", sheet_id="sh-1", event_type="clue_shown", card_id="q1", link_id=1)
    with pytest.raises(ValidationError):
        SessionLog(log_id="lg-1", sheet_id="sh-1", event_type="turn_end", card_id="q1")
    with pytest.raises(ValidationError):
        SessionLog(log_id="lg-1", sheet_id="sh-1", event_type="turn_end", card_id="q1",
                   input_source="microphone")
    with pytest.raises(ValidationError):
        SessionLog(log_id="lg-1", sheet_id="sh-1", event_type="spoke_words")


def test_strings_are_bounded():
    with pytest.raises(ValidationError):
        Sheet(sheet_id="sh-1", family_id=FID, track="16plus", title="x" * 501)
    with pytest.raises(ValidationError):
        WorkbookCard(card_id="q1", question_literal="Q?", clues=["a", "b", "c", "d"])
    with pytest.raises(ValidationError):
        SessionLog(log_id="lg-1", sheet_id="sh-1", event_type="clue_shown", clue_rung=4)


def test_active_link_must_exist():
    with pytest.raises(ValidationError):
        Sheet.model_validate({**adult(), "links": adult()["links"][:2], "active_link_idx": 2,
                              "sheet_id": "sh-1", "family_id": FID})


def test_a_sheet_holds_one_kind_of_work():
    with pytest.raises(ValidationError):
        Sheet.model_validate({**adult(), "track": "under16", "sheet_id": "sh-1", "family_id": FID})
    with pytest.raises(ValidationError):
        Sheet.model_validate({**u16(), "track": "16plus", "sheet_id": "sh-1", "family_id": FID})


def test_parent_approved_follows_approval_status():
    card = WorkbookCard(card_id="q1", question_literal="Q?", approval_status="approved")
    assert card.parent_approved is True
    assert WorkbookCard(card_id="q1", question_literal="Q?", parent_approved=True).parent_approved is False


# Store contract (both stores)

def test_sheet_crud_and_family_scope(db):
    made = db.create_sheet(FID, u16(), now=T0)
    sid = made["sheet_id"]
    got = db.get_sheet(FID, sid, now=T0)
    assert got == made
    assert got["cards"][0]["concept_rubric"]["required"] == [["food", "khana"], ["energy"]]
    assert got["cards"][0]["approval_status"] == "pending" and got["status"] == "prep"
    assert db.get_sheet(OTHER, sid, now=T0) is None                # another family sees nothing
    db.update_card(FID, sid, "q1", {"approval_status": "approved"}, now=T0)
    changed = db.update_sheet(FID, sid, {"status": "in_progress",
                                         "session_note": {"text": "Calm today.", "wispr": True}},
                              now=T0 + timedelta(minutes=1))
    assert changed["status"] == "in_progress" and changed["updated_at"] == T0 + timedelta(minutes=1)
    assert db.get_sheet(FID, sid, now=T0)["session_note"]["wispr"] is True
    with pytest.raises(ValueError):
        db.update_sheet(FID, sid, {"expires_at": None})            # retention is not patchable
    with pytest.raises(ValueError):
        db.update_sheet(FID, sid, {"status": "soft_deleted"})      # only soft_delete_sheet does that
    with pytest.raises(ValueError):
        db.create_sheet(FID, {**u16(), "sheet_id": sid}, now=T0)    # no silent overwrite
    assert db.update_sheet(FID, "sh-nothere", {"title": "x"}, now=T0) is None


def test_list_sheets_newest_first(db):
    first = db.create_sheet(FID, u16(), now=T0)
    second = db.create_sheet(FID, adult(), now=T0 + timedelta(seconds=5))
    db.create_sheet(OTHER, u16(), now=T0)
    assert [s["sheet_id"] for s in db.list_sheets(FID, now=T0 + timedelta(seconds=6))] == \
        [second["sheet_id"], first["sheet_id"]]
    db.update_sheet(FID, first["sheet_id"], {"title": "Plants again"}, now=T0 + timedelta(seconds=9))
    assert db.list_sheets(FID, now=T0 + timedelta(seconds=10))[0]["sheet_id"] == first["sheet_id"]


def test_retention_under16_90_days_16plus_kept(db):
    young = db.create_sheet(FID, u16(), now=T0)
    older = db.create_sheet(FID, adult(), now=T0)
    assert young["expires_at"] == T0 + timedelta(days=90)
    assert older["expires_at"] is None
    later = T0 + timedelta(days=90)
    assert db.get_sheet(FID, young["sheet_id"], now=later) is None      # expired, and purged
    assert db._sheet_get(FID, young["sheet_id"]) is None
    assert db.get_sheet(FID, older["sheet_id"], now=T0 + timedelta(days=4000)) is not None


def test_logs_live_as_long_as_their_sheet(db):
    young = db.create_sheet(FID, u16(), now=T0)["sheet_id"]
    row = db.add_log(FID, young, {"event_type": "turn_end", "card_id": "q1", "input_source": "typed",
                                  "silence_held_ms": 900}, now=T0)
    assert row["expires_at"] == T0 + timedelta(days=90)
    assert len(db.list_logs(FID, young, now=T0 + timedelta(days=89))) == 1   # A9 still has data
    assert db.list_logs(FID, young, now=T0 + timedelta(days=90)) == []
    assert db._sub_stream(FID, young, "logs") == []                          # purged with the sheet
    older = db.create_sheet(FID, adult(), now=T0)["sheet_id"]
    row = db.add_log(FID, older, {"event_type": "clue_shown", "link_id": 2, "clue_rung": 1}, now=T0)
    assert row["expires_at"] is None
    assert len(db.list_logs(FID, older, now=T0 + timedelta(days=4000))) == 1


def test_soft_delete_undo_boundary(db):
    sid = db.create_sheet(FID, u16(), now=T0)["sheet_id"]
    db.update_card(FID, sid, "q1", {"approval_status": "approved"}, now=T0)
    db.update_sheet(FID, sid, {"status": "in_progress"}, now=T0)
    assert db.soft_delete_sheet(FID, sid, now=T0) == T0 + timedelta(seconds=10)   # Undo deadline
    assert db.soft_delete_sheet(FID, sid, now=T0) is None                     # no double delete
    assert db.get_sheet(FID, sid, now=T0 + timedelta(seconds=1)) is None    # hidden at once
    assert db.list_sheets(FID, now=T0 + timedelta(seconds=1)) == []
    assert db.restore_sheet(FID, sid, now=T0 + timedelta(seconds=4)) == "restored"
    back = db.get_sheet(FID, sid, now=T0 + timedelta(seconds=5))
    assert back["status"] == "in_progress" and back["deleted_at"] is None
    assert back["expires_at"] == T0 + timedelta(days=90)                   # retention put back

    gone_at = T0 + timedelta(minutes=1)
    assert db.soft_delete_sheet(FID, sid, now=gone_at) is not None
    assert db.restore_sheet(FID, sid, now=gone_at + timedelta(seconds=11)) == "gone"   # the 410
    assert db._sheet_get(FID, sid) is None                                 # purged
    assert db.restore_sheet(FID, sid, now=gone_at + timedelta(seconds=12)) == "missing"


def test_undo_window_ends_at_exactly_10_seconds(db):
    sid = db.create_sheet(FID, adult(), now=T0)["sheet_id"]
    db.soft_delete_sheet(FID, sid, now=T0)
    assert db.restore_sheet(FID, sid, now=T0 + timedelta(seconds=9.999)) == "restored"
    db.soft_delete_sheet(FID, sid, now=T0 + timedelta(seconds=20))
    assert db.restore_sheet(FID, sid, now=T0 + timedelta(seconds=30)) == "gone"
    assert db.restore_sheet(FID, "sh-unknown", now=T0) == "missing"
    assert db.soft_delete_sheet(FID, "sh-unknown", now=T0) is None


def test_a_late_read_purges_a_deleted_sheet(db):
    sid = db.create_sheet(FID, adult(), now=T0)["sheet_id"]
    db.add_doubt(FID, sid, {"link_id": 3, "question_text": "What is a reset date?"}, now=T0)
    db.soft_delete_sheet(FID, sid, now=T0)
    assert all(d["expires_at"] == T0 + timedelta(seconds=10)
               for d in db._sub_stream(FID, sid, "doubts"))                # TTL would clear it too
    db.list_sheets(FID, now=T0 + timedelta(seconds=10))
    assert db._sheet_get(FID, sid) is None and db._sub_stream(FID, sid, "doubts") == []


def test_restore_puts_back_log_and_doubt_retention(db):
    young = db.create_sheet(FID, u16(), now=T0)["sheet_id"]
    db.add_log(FID, young, {"event_type": "clue_shown", "card_id": "q1", "clue_rung": 1}, now=T0)
    db.soft_delete_sheet(FID, young, now=T0 + timedelta(seconds=1))
    assert db._sub_stream(FID, young, "logs")[0]["expires_at"] == T0 + timedelta(seconds=11)
    db.restore_sheet(FID, young, now=T0 + timedelta(seconds=2))
    assert db.list_logs(FID, young, now=T0 + timedelta(days=1))[0]["expires_at"] == T0 + timedelta(days=90)

    older = db.create_sheet(FID, adult(), now=T0)["sheet_id"]
    db.add_log(FID, older, {"event_type": "leak_check", "link_id": 1}, now=T0)
    db.add_doubt(FID, older, {"link_id": 1, "question_text": "What is repo?"}, now=T0)
    db.soft_delete_sheet(FID, older, now=T0 + timedelta(seconds=1))
    db.restore_sheet(FID, older, now=T0 + timedelta(seconds=2))
    assert db.list_logs(FID, older, now=T0)[0]["expires_at"] is None       # 16+: kept
    assert db.list_doubts(FID, older, now=T0)[0]["expires_at"] is None


def test_deleting_a_sheet_deletes_logs_and_doubts_but_keeps_glossary(db):
    sid = db.create_sheet(FID, adult(), now=T0)["sheet_id"]
    db.add_log(FID, sid, {"event_type": "turn_end", "link_id": 1, "input_source": "wispr"}, now=T0)
    doubt = db.add_doubt(FID, sid, {"link_id": 3, "question_text": "What is a reset date?",
                                    "via_wispr": True}, now=T0)
    db.update_doubt(FID, sid, doubt["doubt_id"], {"saved_to_glossary": True,
                                                   "short_answer": "The day a loan's rate is set again."})
    word = db.add_glossary_word(FID, {"term": "reset date", "short_answer": "The day a rate is set again.",
                                      "source_sheet_id": sid, "source_title": "RBI repo rate"}, now=T0)
    db.purge_sheet(FID, sid)
    assert db._sheet_get(FID, sid) is None
    assert db._sub_stream(FID, sid, "logs") == [] and db._sub_stream(FID, sid, "doubts") == []
    kept = db.list_glossary(FID)
    assert [w["word_id"] for w in kept] == [word["word_id"]]
    assert kept[0]["source_sheet_id"] is None and kept[0]["source_title"] == "RBI repo rate"
    assert db.delete_glossary_word(FID, word["word_id"]) is True
    assert db.delete_glossary_word(FID, word["word_id"]) is False
    assert db.list_glossary(FID) == []


def test_doubts_are_16plus_only(db):
    young = db.create_sheet(FID, u16(), now=T0)["sheet_id"]
    with pytest.raises(ValueError):
        db.add_doubt(FID, young, {"link_id": 1, "question_text": "What?"}, now=T0)
    older = db.create_sheet(FID, adult(), now=T0)["sheet_id"]
    with pytest.raises(ValidationError):
        db.add_doubt(FID, older, {"link_id": 4, "question_text": "x" * 501}, now=T0)
    with pytest.raises(ValueError):
        db.add_doubt(FID, older, {"link_id": 5, "question_text": "What?"}, now=T0)   # no such link
    with pytest.raises(KeyError):
        db.add_doubt(FID, "sh-unknown", {"link_id": 1, "question_text": "What?"}, now=T0)
    made = db.add_doubt(FID, older, {"link_id": 2, "question_text": "What is repo?"}, now=T0)
    assert db.get_doubt(FID, older, made["doubt_id"], now=T0) == made
    assert db.get_doubt(OTHER, older, made["doubt_id"], now=T0) is None


def test_no_audio_anywhere_in_the_store(db):
    sid = db.create_sheet(FID, u16(), now=T0)["sheet_id"]
    for event in ("pii_redacted", "turn_end", "audio_deleted", "clue_shown", "leak_check"):
        db.add_log(FID, sid, {"event_type": event, "card_id": "q1", "clue_rung": 1,
                              "input_source": "private_voice"}, now=T0)
    db.update_sheet(FID, sid, {"cards": [{**db.get_sheet(FID, sid, now=T0)["cards"][0],
                                          "answer_text": "to make food"}]}, now=T0)
    with pytest.raises(ValidationError):
        db.add_log(FID, sid, {"event_type": "turn_end", "audio_b64": "AAAA"}, now=T0)
    with pytest.raises(ValidationError):
        db.update_sheet(FID, sid, {"recording": "AAAA"}, now=T0)
    stored = snapshot(db)
    assert stored and not [k for k in keys(stored) if AUDIO_KEY.search(k)]


def test_delete_family_clears_the_workbook(db):
    db.put_family(FID, {"nickname": "Chiku"})
    sid = db.create_sheet(FID, adult(), now=T0)["sheet_id"]
    db.add_log(FID, sid, {"event_type": "turn_end", "link_id": 1, "input_source": "typed"}, now=T0)
    db.add_doubt(FID, sid, {"link_id": 1, "question_text": "What is repo?"}, now=T0)
    db.add_glossary_word(FID, {"term": "repo rate"}, now=T0)
    kept = db.create_sheet(OTHER, u16(), now=T0)["sheet_id"]
    db.delete_family(FID)
    assert db.list_sheets(FID, now=T0) == [] and db.list_glossary(FID) == []
    assert db._sub_stream(FID, sid, "logs") == [] and db._sub_stream(FID, sid, "doubts") == []
    assert db.get_sheet(OTHER, kept, now=T0) is not None


# Telemetry (A9 values come only from SessionLog)

def test_telemetry_aggregates_the_logged_events(db):
    sid = db.create_sheet(FID, u16(), now=T0)["sheet_id"]
    telemetry.log(FID, sid, "pii_redacted", now=T0)
    for card, silence in (("q1", 1200), ("q2", 4200), ("q3", 800)):
        telemetry.log(FID, sid, "turn_end", card_id=card, input_source="private_voice",
                      silence_held_ms=silence, now=T0)
        telemetry.log(FID, sid, "leak_check", card_id=card, now=T0)
        telemetry.log(FID, sid, "audio_deleted", card_id=card, now=T0)
    telemetry.log(FID, sid, "clue_shown", card_id="q2", clue_rung=1, now=T0)
    telemetry.log(FID, sid, "turn_end", card_id="q2", input_source="private_voice",
                  silence_held_ms=300, now=T0)                                  # a retry
    telemetry.log(FID, sid, "audio_deleted", card_id="q2", now=T0)
    assert telemetry.aggregate(FID, sid, now=T0) == {
        "name_hidden": True, "question_count": 3, "max_silence_ms": 4200, "leak_checks": 3,
        "leak_blocks": 0, "max_clue_rung": 1, "voice_turns": 4, "audio_deleted": True}


def test_telemetry_reports_blocks_and_missing_audio_deletion(db):
    sid = db.create_sheet(FID, adult(), now=T0)["sheet_id"]
    telemetry.log(FID, sid, "turn_end", link_id=1, input_source="wispr", now=T0)
    telemetry.log(FID, sid, "turn_end", link_id=3, input_source="typed", now=T0)
    telemetry.log(FID, sid, "leak_check", link_id=3, leak_blocked=True, now=T0)
    got = telemetry.aggregate(FID, sid, now=T0)
    assert got["leak_blocks"] == 1 and got["name_hidden"] is False
    assert got["question_count"] == 2                       # 16+ links count as items
    assert got["voice_turns"] == 0 and got["audio_deleted"] is None   # no audio ever captured
    assert telemetry.aggregate(FID, "sh-unknown", now=T0) is None
    with pytest.raises(ValidationError):
        telemetry.log(FID, sid, "shown_answer", now=T0)                     # unknown event


def test_telemetry_is_empty_for_a_new_sheet_and_off_without_accounts(db):
    sid = db.create_sheet(FID, u16(), now=T0)["sheet_id"]
    assert telemetry.aggregate(FID, sid, now=T0) == {
        "name_hidden": False, "question_count": 0, "max_silence_ms": 0, "leak_checks": 0,
        "leak_blocks": 0, "max_clue_rung": 0, "voice_turns": 0, "audio_deleted": None}
    db.soft_delete_sheet(FID, sid, now=T0)
    assert telemetry.log(FID, sid, "turn_end", card_id="q1", input_source="typed",
                         now=T0) is None                                     # a deleted sheet logs nothing
    store.reset()
    assert telemetry.log(FID, sid, "pii_redacted") is None and telemetry.aggregate(FID, sid) is None


def test_audio_deleted_is_checked_per_voice_turn(db):
    sid = db.create_sheet(FID, u16(), now=T0)["sheet_id"]
    voice = dict(input_source="private_voice", now=T0)
    telemetry.log(FID, sid, "turn_end", card_id="q1", **voice)
    telemetry.log(FID, sid, "turn_end", card_id="q1", **voice)
    telemetry.log(FID, sid, "audio_deleted", card_id="q1", now=T0)
    telemetry.log(FID, sid, "audio_deleted", card_id="q1", now=T0)
    telemetry.log(FID, sid, "turn_end", card_id="q2", **voice)        # its deletion is missing
    telemetry.log(FID, sid, "turn_end", card_id="q3", input_source="typed", now=T0)
    got = telemetry.aggregate(FID, sid, now=T0)
    assert got["voice_turns"] == 3 and got["question_count"] == 3
    assert got["audio_deleted"] is False        # 4 deletes vs 3 turns would hide this if only counted
    telemetry.log(FID, sid, "audio_deleted", card_id="q2", now=T0)
    assert telemetry.aggregate(FID, sid, now=T0)["audio_deleted"] is True


# Rules-only gates (A2) and atomic item updates

def test_under16_starts_only_when_every_card_is_approved(db):
    two = u16()
    two["cards"].append({"card_id": "q2", "question_literal": "What do roots do?"})
    sid = db.create_sheet(FID, two, now=T0)["sheet_id"]
    with pytest.raises(NotApproved):
        db.update_sheet(FID, sid, {"status": "in_progress"}, now=T0)
    db.update_card(FID, sid, "q1", {"approval_status": "approved"}, now=T0)
    with pytest.raises(NotApproved):
        db.update_sheet(FID, sid, {"status": "in_progress"}, now=T0)       # q2 still pending
    sheet = db.update_card(FID, sid, "q2", {"approval_status": "approved"}, now=T0)
    assert all(c["parent_approved"] for c in sheet["cards"])
    assert db.update_sheet(FID, sid, {"status": "in_progress"}, now=T0)["status"] == "in_progress"
    empty = db.create_sheet(FID, {"track": "under16"}, now=T0)["sheet_id"]
    with pytest.raises(NotApproved):
        db.update_sheet(FID, empty, {"status": "in_progress"}, now=T0)


def test_a_new_sheet_cannot_skip_the_approval_gate(db):
    claimed = u16(status="in_progress")
    claimed["cards"][0].update(approval_status="approved", parent_approved=True)
    made = db.create_sheet(FID, claimed, now=T0)
    assert made["status"] == "prep"                                     # the caller cannot start it
    assert made["cards"][0]["approval_status"] == "pending" and not made["cards"][0]["parent_approved"]
    assert db.create_sheet(FID, {"track": "under16", "status": "completed"}, now=T0)["status"] == "prep"


def test_editing_an_approved_card_needs_approval_again(db):
    sid = db.create_sheet(FID, u16(), now=T0)["sheet_id"]
    db.update_card(FID, sid, "q1", {"approval_status": "approved"}, now=T0)
    sheet = db.update_card(FID, sid, "q1", {"clues": ["The answer is food."]}, now=T0)
    assert sheet["cards"][0]["approval_status"] == "pending"           # approval covers the clues too
    sheet = db.update_card(FID, sid, "q1", {"approval_status": "approved",
                                            "tap_choices": [{"label": "food"}]}, now=T0)
    assert sheet["cards"][0]["approval_status"] == "pending"           # edit + approve in one go: no
    with pytest.raises(NotApproved):
        db.update_sheet(FID, sid, {"status": "in_progress"}, now=T0)
    db.update_card(FID, sid, "q1", {"approval_status": "approved"}, now=T0)
    assert db.update_sheet(FID, sid, {"status": "in_progress"}, now=T0)["status"] == "in_progress"


def test_under16_cards_lock_once_started(db):
    sid = db.create_sheet(FID, u16(), now=T0)["sheet_id"]
    db.update_card(FID, sid, "q1", {"question_literal": "Why do green plants need sunlight?",
                                    "edited_via_wispr": True,
                                    "original_prompt": "Why do plants need sunlight?"}, now=T0)
    db.update_card(FID, sid, "q1", {"approval_status": "approved"}, now=T0)
    db.update_sheet(FID, sid, {"status": "in_progress"}, now=T0)
    with pytest.raises(Locked):
        db.update_card(FID, sid, "q1", {"question_literal": "Something else?"}, now=T0)
    with pytest.raises(Locked):
        db.update_card(FID, sid, "q1", {"approval_status": "pending"}, now=T0)
    with pytest.raises(Locked):
        db.update_sheet(FID, sid, {"status": "prep"}, now=T0)
    with pytest.raises(Locked):                                       # clues are locked too
        db.update_card(FID, sid, "q1", {"clues": ["The answer is food."]}, now=T0)
    with pytest.raises(Locked):
        db.update_card(FID, sid, "q1", {"glossary_terms": []}, now=T0)
    done = db.update_card(FID, sid, "q1", {"answer_text": "to make food", "max_clue_rung": 1,
                                           "flagged_for_grownup": True}, now=T0)
    assert done["cards"][0]["answer_text"] == "to make food"           # the child's work still saves
    assert db.get_sheet(FID, sid, now=T0)["cards"][0]["edited_via_wispr"] is True
    with pytest.raises(KeyError):
        db.update_card(FID, sid, "q9", {"answer_text": "x"}, now=T0)
    with pytest.raises(ValueError):
        db.update_card(FID, sid, "q1", {"card_id": "q2"}, now=T0)


def test_update_link_is_atomic_and_validated(db):
    sid = db.create_sheet(FID, adult(status="in_progress"), now=T0)["sheet_id"]
    sheet = db.update_link(FID, sid, 3, {"spoken_text": "Old loans wait for their reset date",
                                         "status": "now", "paused_by_doubt_id": "db-1"}, now=T0)
    link = sheet["links"][2]
    assert link["spoken_text"].startswith("Old loans") and link["paused_by_doubt_id"] == "db-1"
    assert db.get_sheet(FID, sid, now=T0)["links"][2] == link
    with pytest.raises(ValidationError):
        db.update_link(FID, sid, 3, {"status": "finished"}, now=T0)
    with pytest.raises(ValidationError):
        db.update_link(FID, sid, 3, {"spoken_text": "x" * 2001}, now=T0)
    assert db.update_link(FID, "sh-unknown", 1, {"status": "done"}, now=T0) is None


# DPDP option B (user, 11 Dec): 16-17-year-olds are children, so their 16+ work is capped too

def test_16_17_year_olds_get_the_90_day_cap(db):
    teen = db.create_sheet(FID, adult(learner_18_plus=False), now=T0)
    grown = db.create_sheet(FID, adult(), now=T0)
    assert teen["expires_at"] == T0 + timedelta(days=90) and grown["expires_at"] is None
    assert db.create_sheet(FID, {"track": "16plus"}, now=T0)["expires_at"] == T0 + timedelta(days=90)
    log = db.add_log(FID, teen["sheet_id"], {"event_type": "leak_check", "link_id": 1}, now=T0)
    doubt = db.add_doubt(FID, teen["sheet_id"], {"link_id": 1, "question_text": "What is repo?"}, now=T0)
    assert log["expires_at"] == doubt["expires_at"] == T0 + timedelta(days=90)
    db.soft_delete_sheet(FID, teen["sheet_id"], now=T0)                 # restore keeps the cap
    db.restore_sheet(FID, teen["sheet_id"], now=T0 + timedelta(seconds=3))
    assert db.get_sheet(FID, teen["sheet_id"], now=T0)["expires_at"] == T0 + timedelta(days=90)
    assert db.get_sheet(FID, teen["sheet_id"], now=T0 + timedelta(days=90)) is None
    assert db.get_sheet(FID, grown["sheet_id"], now=T0 + timedelta(days=90)) is not None


def test_age_is_set_at_creation_only(db):
    sid = db.create_sheet(FID, adult(learner_18_plus=False), now=T0)["sheet_id"]
    with pytest.raises(ValueError):
        db.update_sheet(FID, sid, {"learner_18_plus": True}, now=T0)      # no lifting the cap
    with pytest.raises(ValidationError):
        db.create_sheet(FID, u16(learner_18_plus=True), now=T0)


def test_glossary_words_of_16_17_year_olds_are_capped(db):
    teen = db.create_sheet(FID, adult(learner_18_plus=False), now=T0)["sheet_id"]
    grown = db.create_sheet(FID, adult(), now=T0)["sheet_id"]
    capped = db.add_glossary_word(FID, {"term": "repo rate", "source_sheet_id": teen}, now=T0)
    kept = db.add_glossary_word(FID, {"term": "reset date", "source_sheet_id": grown}, now=T0)
    loose = db.add_glossary_word(FID, {"term": "inflation"}, now=T0)      # no sheet: under 18 by default
    assert capped["expires_at"] == loose["expires_at"] == T0 + timedelta(days=90)
    assert kept["expires_at"] is None
    adult_word = db.add_glossary_word(FID, {"term": "yield"}, now=T0, learner_18_plus=True)
    assert adult_word["expires_at"] is None
    later = [w["term"] for w in db.list_glossary(FID, now=T0 + timedelta(days=90))]
    assert sorted(later) == ["reset date", "yield"]
    assert sorted(w["term"] for w in db.list_glossary(FID, now=T0)) == ["reset date", "yield"]  # purged


# ---------- r5 Google sign-in primitives (both stores) ----------

def test_google_keys_bind_once_and_the_count_keeps_every_key_ever_bound(db):
    now = workbook.now_utc()
    for fid in ("FAMA2345", "FAMB2345"):
        db.put_family(fid, {"pin": "", "salt": "", "settings": {}})
    assert db.google_family("k1") is None and db.count_google() == 0 and not db.google_known("k1")
    assert db.bind_google("k1", "FAMA2345", now) == "FAMA2345"
    assert db.bind_google("k1", "FAMB2345", now) == "FAMA2345"     # taken: never re-bound
    assert db.google_family("k1") == "FAMA2345" and db.count_google() == 1 and db.google_known("k1")
    db.bind_google("k2", "FAMB2345", now)
    db.unbind_google("k2")
    assert db.google_family("k2") is None and db.count_google() == 2   # the cap still counts k2
    db.delete_family("FAMA2345")
    assert db.google_family("k1") is None and db.count_google() == 2 and db.google_known("k1")
    db.bind_google("k1", "FAMB2345", now)                             # bound again: no new slot
    assert db.count_google() == 2


def test_the_daily_quota_counts_per_google_key_and_day_and_survives_the_family(db):
    now = workbook.now_utc()
    db.put_family("FAMA2345", {"pin": "", "salt": "", "settings": {}})
    db.bind_google("k1", "FAMA2345", now)
    assert [db.take_quota("k1", "2026-12-11", 2) for _ in range(3)] == [True, True, False]
    assert db.take_quota("k1", "2026-12-12", 2) is True              # a new day starts again
    assert db.take_quota("nope", "2026-12-11", 2) is False           # a key never bound
    db.delete_family("FAMA2345")
    db.put_family("FAMB2345", {"pin": "", "salt": "", "settings": {}})
    db.bind_google("k1", "FAMB2345", now)
    assert db.take_quota("k1", "2026-12-12", 2) is True and db.take_quota("k1", "2026-12-12", 2) is False


def test_delete_tokens_can_keep_the_current_one(db):
    later = workbook.now_utc() + timedelta(days=1)
    for digest, kind in (("t1", "parent"), ("t2", "parent"), ("t3", "educator")):
        db.put_token(digest, {"family": "FAMA2345", "kind": kind, "expireAt": later})
    db.delete_tokens("FAMA2345", kind="parent", keep="t1")
    assert db.get_token("t1") and db.get_token("t2") is None and db.get_token("t3")
