"""r5 Part 2: the under-16 flow on real data (A2 -> A3b -> A4 -> A5) and the A9 numbers.

Runs the HTTP routes against the memory store: compile creates the sheet, the parent approves,
the child answers through /api/turn, and /judge/telemetry reports only what was logged.
"""
import json
from datetime import timedelta

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app import accounts, guard, pii, store, workbook
from app.main import app

client = TestClient(app)
bearer = lambda token: {"authorization": f"Bearer {token}"}   # noqa: E731

PAGE = ("Name: Asha Kumari   Roll no: 12\nSchool: Govt Primary School, Pune\n"
        "1. Why do plants need sunlight?\n2. Where do fish live?\n3. What do cows eat?")


@pytest.fixture(autouse=True)
def fresh(monkeypatch):
    store.reset(store.MemoryStore())
    monkeypatch.setattr(guard, "access_code", lambda: "")
    monkeypatch.setattr(guard, "ai_allowed", lambda *a: False)   # rules only, no model call
    guard._events.clear()
    guard._hits.clear()
    yield
    store.reset()


def family():
    reply = client.post("/api/family", json={"pin": "482913"})
    assert reply.status_code == 200, reply.text
    return reply.json()["token"]


def compiled(token, text=PAGE):
    reply = client.post("/api/compile/text", json={"text": text, "title": "EVS · Name: Asha Kumari"},
                        headers=bearer(token))
    assert reply.status_code == 200, reply.text
    return reply.json()


def with_rubric(token, sid):
    """Give q1 an answer idea, as a parent's edit of the compiled card would."""
    db, fid = store.get(), _fid(token)
    db.update_card(fid, sid, "q1", {"concept_rubric": {"text": "", "required": [["food", "energy"]]}})


def _fid(token):
    return accounts._who(f"Bearer {token}")[0]


def approve_all(token, sid):
    for card in client.get(f"/api/sheets/{sid}", headers=bearer(token)).json()["cards"]:
        r = client.patch(f"/api/sheets/{sid}/cards/{card['card_id']}", json={"action": "approve"},
                         headers=bearer(token))
        assert r.status_code == 200, r.text


def turn(token, sid, card_id="q1", text="", final=True, **form):
    card = {"card_id": card_id, "question_literal": "ignored: the stored card is used"}
    data = {"card": json.dumps(card), "browser_text": text, "final": str(final).lower(),
            "consent_at": "2026-12-11T10:00:00Z", "sheet_id": sid, **form}
    return client.post("/api/turn", data=data, headers=bearer(token))


def started(token):
    sid = compiled(token)["sheet_id"]
    with_rubric(token, sid)
    approve_all(token, sid)
    assert client.post(f"/api/sheets/{sid}/start", headers=bearer(token)).status_code == 200
    return sid


# ---------- Compile ----------

def test_compile_without_sign_in_is_unchanged():
    reply = client.post("/api/compile/text", json={"text": PAGE})
    assert reply.status_code == 200
    assert set(reply.json()) == {"cards", "engine"}


def test_compile_creates_a_pending_scrubbed_sheet_and_logs_the_check():
    token = family()
    made = compiled(token)
    assert made["approval_status"] == "pending" and made["pii_redacted"] is True
    assert made["skipped_items"] == [{"q_num": 1, "reason": "personal_details"}]
    assert [c["card_id"] for c in made["cards"]] == ["q1", "q2", "q3"]
    assert made["cards"][0]["question_literal"] == "Why do plants need sunlight?"
    assert set(made["glossary_terms"]) == {c["card_id"] for c in made["cards"]}
    assert "Asha" not in json.dumps(made["cards"])
    sheet = store.get().get_sheet(_fid(token), made["sheet_id"])
    assert "Asha" not in sheet["original_text"] and "Govt Primary" not in sheet["original_text"]
    assert "Asha" not in sheet["title"]
    assert "sunlight" in sheet["original_text"]
    assert all(c["approval_status"] == "pending" for c in sheet["cards"])
    events = [r["event_type"] for r in store.get().list_logs(_fid(token), made["sheet_id"])]
    assert events == ["pii_redacted"]


def test_a_browser_never_receives_the_uploaded_page():
    token = family()
    sid = compiled(token)["sheet_id"]
    assert "original_text" not in client.get(f"/api/sheets/{sid}", headers=bearer(token)).json()


def test_compile_with_a_bad_sign_in_is_refused_before_any_work():
    assert client.post("/api/compile/text", json={"text": PAGE},
                       headers=bearer("x" * 40)).status_code == 401


def test_more_than_twelve_questions_are_listed_as_skipped(monkeypatch):
    token = family()
    many = [{"card_id": f"q{i}", "question_literal": f"Question number {i} about plants?"}
            for i in range(1, 15)]
    monkeypatch.setattr("app.cards.compile_offline", lambda text: many)
    made = compiled(token, "anything")
    assert len(made["cards"]) == 12
    assert made["skipped_items"] == [{"q_num": 13, "reason": "over_limit"},
                                     {"q_num": 14, "reason": "over_limit"}]


# ---------- PII scrubber ----------

@pytest.mark.parametrize("text, gone, kept", [
    ("Name: Asha Kumari   Roll no: 12\n1. Why?", ["Asha", "12"], ["1. Why?"]),
    ("नाम: आशा\nविद्यालय: केन्द्रीय विद्यालय\n1. पौधों को पानी क्यों चाहिए?", ["आशा", "केन्द्रीय"], ["पौधों"]),
    ("Call 98765 43210 or +91-98765-43210, mail asha.k@gmail.com", ["98765", "asha.k"], ["Call"]),
    ("1. Name: three animals that live in water", [], ["three animals"]),   # a numbered question
    ("नाम: आशा।\n1. पौधे क्या खाते हैं?", ["आशा"], ["पौधे"]),                # a label ending in ।
    ("Name: Asha?\n1. Why?", ["Asha"], ["1. Why?"]),
    ("What is a river?\nName: Asha", ["Asha"], ["river"]),                 # a label after a question
    ("Name the parts of a plant.", [], ["Name the parts"]),
    ("Solve 12 + 4500 and 2024-25", [], ["4500", "2024-25"]),
])
def test_scrubber(text, gone, kept):
    out, changed = pii.redact(text)
    assert changed == bool(gone)
    assert not any(g in out for g in gone) and all(k in out for k in kept)


# ---------- A2: approval, Wispr edit, undo, start gate ----------

def test_start_is_409_until_every_question_is_approved():
    token = family()
    sid = compiled(token)["sheet_id"]
    client.patch(f"/api/sheets/{sid}/cards/q1", json={"action": "approve"}, headers=bearer(token))
    assert client.post(f"/api/sheets/{sid}/start", headers=bearer(token)).status_code == 409
    approve_all(token, sid)
    reply = client.post(f"/api/sheets/{sid}/start", headers=bearer(token))
    assert reply.status_code == 200 and reply.json()["status"] == "in_progress"


def test_a_wispr_edit_needs_approval_again_and_undo_puts_the_question_back():
    token = family()
    sid = compiled(token)["sheet_id"]
    approve_all(token, sid)
    first = client.get(f"/api/sheets/{sid}", headers=bearer(token)).json()["cards"][0]["question_literal"]
    edited = client.patch(f"/api/sheets/{sid}/cards/q1", headers=bearer(token),
                          json={"action": "edit", "prompt": "Why does a plant need the sun?",
                                "via_wispr": True}).json()["cards"][0]
    assert edited["approval_status"] == "pending" and edited["edited_via_wispr"] is True
    assert edited["original_prompt"] == first
    again = client.patch(f"/api/sheets/{sid}/cards/q1", headers=bearer(token),
                         json={"action": "edit", "prompt": "Why do plants need the sun?"}).json()["cards"][0]
    assert again["original_prompt"] == first            # kept from the first edit
    undone = client.patch(f"/api/sheets/{sid}/cards/q1", headers=bearer(token),
                          json={"action": "undo_edit"}).json()["cards"][0]
    assert undone["question_literal"] == first and undone["original_prompt"] == ""
    assert client.patch(f"/api/sheets/{sid}/cards/q1", headers=bearer(token),
                        json={"action": "undo_edit"}).status_code == 409


def test_questions_are_locked_once_started():
    token = family()
    sid = started(token)
    reply = client.patch(f"/api/sheets/{sid}/cards/q1", headers=bearer(token),
                         json={"action": "edit", "prompt": "A new question?"})
    assert reply.status_code == 409


@pytest.mark.parametrize("body, code", [
    ({"action": "approve", "sneaky": 1}, 422),
    ({"action": "fly"}, 422),
    ({"action": "edit", "prompt": "x" * 501}, 422),
    ({"action": "edit", "prompt": "  "}, 422),
])
def test_bad_card_patches(body, code):
    token = family()
    sid = compiled(token)["sheet_id"]
    assert client.patch(f"/api/sheets/{sid}/cards/q1", json=body, headers=bearer(token)).status_code == code


def test_unknown_sheet_or_card_is_404():
    token = family()
    sid = compiled(token)["sheet_id"]
    assert client.get("/api/sheets/sh-nope", headers=bearer(token)).status_code == 404
    assert client.get("/api/sheets/bad id!", headers=bearer(token)).status_code == 404
    assert client.patch(f"/api/sheets/{sid}/cards/q99", json={"action": "approve"},
                        headers=bearer(token)).status_code == 404


def test_another_family_cannot_see_the_sheet():
    sid = compiled(family())["sheet_id"]
    other = client.post("/api/family", json={"pin": "551934"}).json()["token"]
    assert client.get(f"/api/sheets/{sid}", headers=bearer(other)).status_code == 404


def test_an_educator_link_can_read_but_not_change():
    token = family()
    sid = compiled(token)["sheet_id"]
    edu = client.post("/api/share", headers=bearer(token)).json()["token"]
    assert client.get(f"/api/sheets/{sid}", headers=bearer(edu)).status_code == 200
    assert client.get(f"/judge/telemetry/{sid}", headers=bearer(edu)).status_code == 200
    assert client.patch(f"/api/sheets/{sid}/cards/q1", json={"action": "approve"},
                        headers=bearer(edu)).status_code == 403
    assert client.delete(f"/api/sheets/{sid}", headers=bearer(edu)).status_code == 403


def test_routes_need_a_sign_in_and_a_store():
    sid = compiled(family())["sheet_id"]
    assert client.get(f"/api/sheets/{sid}").status_code == 401
    assert client.get(f"/judge/telemetry/{sid}").status_code == 401
    store.reset()
    assert client.get(f"/api/sheets/{sid}", headers=bearer("x" * 40)).status_code == 404


# ---------- A3: turns, Wispr refusal, logging ----------

def test_wispr_is_refused_under_16_and_nothing_is_logged():
    token = family()
    sid = started(token)
    reply = turn(token, sid, text="plants make food", input_source="wispr")
    assert reply.status_code == 403
    events = [r["event_type"] for r in store.get().list_logs(_fid(token), sid)]
    assert events == ["pii_redacted"]


def test_a_turn_before_start_is_409_and_a_bad_source_is_422():
    token = family()
    sid = compiled(token)["sheet_id"]
    assert turn(token, sid, text="food").status_code == 409
    sid2 = started(token)
    assert turn(token, sid2, text="food", input_source="telepathy").status_code == 422
    assert turn(token, sid2, card_id="q99", text="food").status_code == 404


def test_a_voice_turn_logs_its_audio_deletion_and_no_audio_is_stored():
    token = family()
    sid = started(token)
    reply = client.post("/api/turn", headers=bearer(token), data={
        "card": json.dumps({"card_id": "q1", "question_literal": "x"}), "final": "true",
        "consent_at": "2026-12-11T10:00:00Z", "sheet_id": sid, "browser_text": "they make food",
        "silence_held_ms": "4200"}, files={"audio": ("a.webm", b"\x1aE\xdf\xa3" * 50, "audio/webm")})
    assert reply.status_code == 200, reply.text
    rows = store.get().list_logs(_fid(token), sid)
    assert [r["event_type"] for r in rows] == ["pii_redacted", "turn_end", "leak_check", "audio_deleted"]
    assert rows[1]["input_source"] == "private_voice" and rows[1]["silence_held_ms"] == 4200
    snapshot = json.dumps(store.get().sheets, default=str).lower()
    assert not any(k in snapshot for k in ("webm", "audio\":", "blob", "recording", "wav"))


def test_the_stored_card_is_judged_and_a_reached_answer_is_saved():
    token = family()
    sid = started(token)
    reply = turn(token, sid, text="they make food from it", input_source="typed")
    assert reply.json()["state"] == "ANSWER_REACHED"
    card = client.get(f"/api/sheets/{sid}", headers=bearer(token)).json()["cards"][0]
    assert card["answer_text"] == "they make food from it"


def test_an_interim_turn_logs_nothing():
    token = family()
    sid = started(token)
    turn(token, sid, text="they make", final=False)
    assert len(store.get().list_logs(_fid(token), sid)) == 1


def test_leak_check_drops_answer_words_the_learner_did_not_say():
    from app import sheets
    reply, blocked = sheets.leak_check({"hits": ["food", "energy"]}, "they make food")
    assert reply["hits"] == ["food"] and blocked is True
    assert sheets.leak_check({"hits": ["food"]}, "food")[1] is False


def test_a_turn_without_sheet_id_is_unchanged():
    reply = client.post("/api/turn", data={"card": json.dumps({"card_id": "q1", "question_literal": "Why?"}),
                                           "browser_text": "hello", "input_source": "wispr"})
    assert reply.status_code == 200


# ---------- A3/A5: flags, clues, tally, note ----------

def test_flags_clues_and_the_tally():
    token = family()
    sid = started(token)
    h = bearer(token)
    client.patch(f"/api/sheets/{sid}/cards/q1", json={"action": "progress", "answer_text": "to make food"}, headers=h)
    client.patch(f"/api/sheets/{sid}/cards/q2", json={"action": "progress", "max_clue_rung": 2}, headers=h)
    client.patch(f"/api/sheets/{sid}/cards/q2", json={"action": "progress", "max_clue_rung": 1,
                                                      "answer_text": "in water"}, headers=h)
    client.patch(f"/api/sheets/{sid}/cards/q3", json={"action": "flag", "value": True}, headers=h)
    sheet = client.get(f"/api/sheets/{sid}", headers=h).json()
    assert sheet["cards"][1]["max_clue_rung"] == 2          # a clue rung never goes back
    assert sheet["summary"]["tally"] == {"answered": 2, "on_own": 1, "with_clue": 1}
    assert sheet["summary"]["flagged"] == ["q3"] and sheet["summary"]["total"] == 3
    rungs = [r["clue_rung"] for r in store.get().list_logs(_fid(token), sid) if r["event_type"] == "clue_shown"]
    assert rungs == [1, 2]                                    # one event per clue shown


def test_flag_and_progress_wait_for_the_start():
    token = family()
    sid = compiled(token)["sheet_id"]
    assert client.patch(f"/api/sheets/{sid}/cards/q1", json={"action": "flag", "value": True},
                        headers=bearer(token)).status_code == 409


def test_the_session_note():
    token = family()
    sid = started(token)
    reply = client.patch(f"/api/sheets/{sid}/note", json={"text": "Calm today.", "wispr": True},
                         headers=bearer(token))
    assert reply.json()["summary"]["note"] == {"text": "Calm today.", "wispr": True}
    assert client.patch(f"/api/sheets/{sid}/note", json={"text": "x" * 1001},
                        headers=bearer(token)).status_code == 422


# ---------- A4: completion mirrors into /sessions ----------

def test_completing_a_sheet_feeds_the_educator_profile():
    token = family()
    sid = started(token)
    turn(token, sid, text="they make food", input_source="typed", silence_held_ms="3000")
    assert client.post(f"/api/sheets/{sid}/complete", headers=bearer(token)).json()["status"] == "completed"
    client.post(f"/api/sheets/{sid}/complete", headers=bearer(token))   # twice: still one record
    listed = client.get("/api/sessions", headers=bearer(token)).json()
    assert listed["profile"]["sessions"] == 1
    entry = listed["sessions"][0]["entries"][0]
    assert entry["answer"] == "they make food" and entry["gapsMs"] == [3000]


def test_a_sheet_in_prep_cannot_complete():
    token = family()
    sid = compiled(token)["sheet_id"]
    assert client.post(f"/api/sheets/{sid}/complete", headers=bearer(token)).status_code == 409


# ---------- A5: delete and undo ----------

def _clock(monkeypatch, at):
    monkeypatch.setattr(store, "now_utc", lambda: at)


def test_restore_inside_the_window_and_410_after(monkeypatch):
    token = family()
    start = workbook.now_utc()
    sid = started(token)
    _clock(monkeypatch, start)
    undo = client.delete(f"/api/sheets/{sid}", headers=bearer(token)).json()["undo_until"]
    assert undo.startswith((start + timedelta(seconds=10)).isoformat()[:19])
    assert client.get(f"/api/sheets/{sid}", headers=bearer(token)).status_code == 404
    _clock(monkeypatch, start + timedelta(seconds=4))
    assert client.post(f"/api/sheets/{sid}/restore", headers=bearer(token)).json()["status"] == "in_progress"
    _clock(monkeypatch, start + timedelta(seconds=20))
    client.delete(f"/api/sheets/{sid}", headers=bearer(token))
    _clock(monkeypatch, start + timedelta(seconds=31))
    assert client.post(f"/api/sheets/{sid}/restore", headers=bearer(token)).status_code == 410
    assert client.post(f"/api/sheets/{sid}/restore", headers=bearer(token)).status_code == 404
    assert client.delete("/api/sheets/sh-nope", headers=bearer(token)).status_code == 404


def test_deleting_a_completed_sheet_removes_its_session_mirror_and_undo_restores_it(monkeypatch):
    token = family()
    sid = started(token)
    client.post(f"/api/sheets/{sid}/complete", headers=bearer(token))
    sessions = lambda: client.get("/api/sessions", headers=bearer(token)).json()["sessions"]   # noqa: E731
    assert len(sessions()) == 1
    client.delete(f"/api/sheets/{sid}", headers=bearer(token))
    assert sessions() == []
    client.post(f"/api/sheets/{sid}/restore", headers=bearer(token))
    assert len(sessions()) == 1
    store.get().purge_sheet(_fid(token), sid)
    assert sessions() == []


def test_every_card_field_is_scrubbed(monkeypatch):
    token = family()
    card = {"card_id": "q1", "question_literal": "Why do plants need sunlight?",
            "ncert_keywords": ["plants"], "concept_rubric": {"text": "Ask Asha at 98765 43210", "required": []},
            "scaffolding_ladder": {"rung_1_highlights": [], "rung_2_similar_example": "mail asha.k@gmail.com",
                                   "rung_3_narrow_choices": []}}
    monkeypatch.setattr("app.cards.compile_offline", lambda text: [card])
    made = compiled(token, "anything")
    stored = json.dumps(store.get().get_sheet(_fid(token), made["sheet_id"]), default=str)
    assert "98765" not in stored and "asha.k" not in stored and made["pii_redacted"] is True


# ---------- A9: /judge/telemetry ----------

def test_judge_numbers_equal_the_logged_events():
    token = family()
    sid = started(token)
    h = bearer(token)
    turn(token, sid, "q1", "they make food", silence_held_ms="4200")             # browser voice
    turn(token, sid, "q2", "in the water", input_source="typed", silence_held_ms="1500")
    client.patch(f"/api/sheets/{sid}/cards/q3", json={"action": "progress", "max_clue_rung": 1}, headers=h)
    turn(token, sid, "q3", "grass", input_source="typed")
    numbers = client.get(f"/judge/telemetry/{sid}", headers=h).json()
    rows = store.get().list_logs(_fid(token), sid)
    from app import telemetry
    assert {k: numbers[k] for k in telemetry.summarize(rows)} == telemetry.summarize(rows)
    assert numbers["name_hidden"] is True and numbers["question_count"] == 3
    assert numbers["max_silence_ms"] == 4200 and numbers["leak_checks"] == 3
    assert numbers["max_clue_rung"] == 1 and numbers["voice_turns"] == 1
    assert numbers["audio_deleted"] is True
    assert numbers["track"] == "under16" and numbers["item_count"] == 3
    text = json.dumps(numbers)
    assert "food" not in text and "sunlight" not in text      # numbers only, never words


def test_judge_telemetry_is_404_for_a_missing_sheet():
    token = family()
    assert client.get("/judge/telemetry/sh-nope", headers=bearer(token)).status_code == 404


# ---------- Age band and the 16-17 declaration (DPDP option B) ----------

def test_age_band_and_declaration():
    token = family()
    h = bearer(token)
    fid = _fid(token)
    assert accounts.may_create_16plus(store.get().get_family(fid)) is False   # no band yet
    assert client.post("/api/family/age", json={"band": "17"}, headers=h).status_code == 422
    assert client.post("/api/family/age", json={"band": "1617"}, headers=h).json() == \
        {"learnerAge": "1617", "learner_18_plus": False}
    fam = store.get().get_family(fid)
    assert not accounts.learner_18_plus(fam) and not accounts.may_create_16plus(fam)
    client.post("/api/family/guardian-declaration", json={"given": True, "at": "2026-12-11T10:00:00Z"}, headers=h)
    fam = store.get().get_family(fid)
    assert accounts.may_create_16plus(fam) and not accounts.learner_18_plus(fam)
    assert store.get().list_consents(fid)[-1]["scope"] == {"guardian1617": True}
    me = client.get("/api/family/me", headers=h).json()
    assert me["learnerAge"] == "1617" and me["guardianDeclared"] is True
    client.post("/api/family/age", json={"band": "18"}, headers=h)
    fam = store.get().get_family(fid)
    assert accounts.learner_18_plus(fam) and accounts.may_create_16plus(fam)


def test_withdrawing_the_declaration_blocks_16plus_again():
    token = family()
    h = bearer(token)
    client.post("/api/family/age", json={"band": "1617"}, headers=h)
    client.post("/api/family/guardian-declaration", json={"given": True, "at": "t"}, headers=h)
    client.post("/api/family/guardian-declaration", json={"given": False, "at": "t2"}, headers=h)
    assert not accounts.may_create_16plus(store.get().get_family(_fid(token)))


# ---------- New contract fields ----------

def test_idea_title_and_main_question_are_bounded_with_defaults():
    link = workbook.Link(link_id=1, label="Cause", prompt="What happens first?")
    assert link.idea_title == ""
    assert workbook.Link(link_id=1, label="C", prompt="p", idea_title="Banks pay more").idea_title
    with pytest.raises(ValidationError):
        workbook.Link(link_id=1, label="C", prompt="p", idea_title="x" * 501)
    sheet = workbook.Sheet(sheet_id="sh-1", family_id="F1", track="16plus")
    assert sheet.main_question == ""
    with pytest.raises(ValidationError):
        workbook.Sheet(sheet_id="sh-1", family_id="F1", track="16plus", main_question="x" * 501)
