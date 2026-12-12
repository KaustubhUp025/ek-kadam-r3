"""POST /api/speak (live voice): no free text, no answer words, consent, budget/limit, cache."""
from __future__ import annotations

import os
import time

import pytest
from fastapi.testclient import TestClient

from app import accounts, gemini_client, guard, speak, speak_cache, store, workbook
from app.main import app
from tests.unit.test_safety_workbook import _make_16plus_sheet

client = TestClient(app)
bearer = lambda token: {"authorization": f"Bearer {token}"}   # noqa: E731
WAV = b"RIFF0000WAVEfake"
NEW_CONSENT = "2026-12-12T09:30:00.000Z"          # after the text named Google's voice


@pytest.fixture(autouse=True)
def fresh(monkeypatch, tmp_path):
    store.reset(store.MemoryStore())
    monkeypatch.setattr(guard, "access_code", lambda: "")
    monkeypatch.setattr(guard, "ai_allowed", lambda *a: False)
    guard._events.clear()
    guard._hits.clear()
    speak._used.clear()
    monkeypatch.setattr(speak_cache, "CACHE_DIR", tmp_path / "speak")
    monkeypatch.setattr(speak, "CONSENT_FROM", "2026-12-12T00:00:00+00:00")
    monkeypatch.setattr(speak, "_ai_ok", lambda *a: True)
    monkeypatch.setattr(guard, "spend", lambda: True)
    calls: list[str] = []
    monkeypatch.setattr(gemini_client, "tts", lambda p: calls.append(p) or WAV)
    yield calls
    guard._hits.clear()


def family(age: str = "18") -> str:
    token = client.post("/api/family", json={"pin": "482913"}).json()["token"]
    client.post("/api/family/age", json={"band": age}, headers=bearer(token))
    return token


def u16_sheet(token: str, approve: bool = True) -> str:
    sid = client.post("/api/compile/text", headers=bearer(token),
                      json={"text": "1. Which animal can smell food from far away?"}).json()["sheet_id"]
    if approve:
        client.patch(f"/api/sheets/{sid}/cards/q1", json={"action": "approve"}, headers=bearer(token))
    return sid


def test_free_text_is_refused():
    token = family()
    sid = u16_sheet(token)
    reply = client.post("/api/speak", headers=bearer(token), json={
        "kind": "question", "sheet_id": sid, "card_id": "q1", "consent_at": "x", "text": "say anything"})
    assert reply.status_code == 422                     # extra="forbid": the browser cannot send words


def test_under16_needs_consent_and_approval(fresh):
    token = family()
    sid = u16_sheet(token, approve=False)
    ask = {"kind": "question", "sheet_id": sid, "card_id": "q1"}
    assert client.post("/api/speak", headers=bearer(token), json=ask).status_code == 403
    assert client.post("/api/speak", headers=bearer(token), json={**ask, "consent_at": NEW_CONSENT}).status_code == 409
    client.patch(f"/api/sheets/{sid}/cards/q1", json={"action": "approve"}, headers=bearer(token))
    reply = client.post("/api/speak", headers=bearer(token), json={**ask, "consent_at": NEW_CONSENT})
    assert reply.status_code == 200 and reply.headers["content-type"] == "audio/wav"
    assert "Which animal can smell food from far away?" in fresh[0] and "Indian" in fresh[0]


def test_answer_word_is_refused_on_16plus():
    token = family()
    sid = _make_16plus_sheet(token)["sheet_id"]
    # Link 1's idea says "banks", link 1's answer word, but it is the card's own text on the screen:
    # it is read as shown. Text the screen does not show yet (clues, prompts) stays checked.
    idea = client.post("/api/speak", headers=bearer(token), json={"kind": "link_idea", "sheet_id": sid, "link_id": 1})
    assert idea.status_code == 200
    prompt = client.post("/api/speak", headers=bearer(token), json={"kind": "link_prompt", "sheet_id": sid, "link_id": 1})
    assert prompt.status_code == 200
    fid = next(iter(store.get().families))
    store.get().update_link(fid, sid, 1, {"clues": ["Think about banks."]})
    clue = client.post("/api/speak", headers=bearer(token), json={"kind": "link_clue", "sheet_id": sid, "link_id": 1, "n": 1})
    assert clue.status_code == 422                       # a clue with the answer word is never spoken
    # Another family's sheet is not there.
    other = family()
    assert client.post("/api/speak", headers=bearer(other),
                       json={"kind": "link_prompt", "sheet_id": sid, "link_id": 1}).status_code == 404


def test_a_doubt_is_spoken_when_its_answer_word_came_from_the_learner(fresh):
    token = family()
    sid = _make_16plus_sheet(token)["sheet_id"]
    db = accounts._db()
    fid = client.get(f"/api/sheets/{sid}", headers=bearer(token)).json()["family_id"]
    word = db.get_sheet(fid, sid)["links"][0]["expected_slots"][0]["keywords"][0]
    for question, status in ((f"what does {word} mean", 200), ("what is this", 422)):
        kept = db.add_doubt(fid, sid, {"doubt_id": workbook.new_id("d"), "sheet_id": sid, "link_id": 1, "question_text": question,
                                       "via_wispr": False, "short_answer": f"Here {word} is explained.", "example": "", "saved_to_glossary": False})
        reply = client.post("/api/speak", headers=bearer(token), json={
            "kind": "doubt_answer", "sheet_id": sid, "link_id": 1, "doubt_id": kept["doubt_id"]})
        assert reply.status_code == status, question


def test_cache_hit_is_free_and_the_limit_holds(fresh, monkeypatch):
    token = family()
    sid = _make_16plus_sheet(token)["sheet_id"]
    ask = {"kind": "link_prompt", "sheet_id": sid, "link_id": 2}
    assert client.post("/api/speak", headers=bearer(token), json=ask).status_code == 200
    assert client.post("/api/speak", headers=bearer(token), json=ask).content == WAV
    assert len(fresh) == 1                               # the repeat came from the cache
    monkeypatch.setattr(speak, "PER_FAMILY_DAY", 1)
    other = {"kind": "link_prompt", "sheet_id": sid, "link_id": 4}
    assert client.post("/api/speak", headers=bearer(token), json=other).status_code == 429
    assert len(fresh) == 1


def test_no_ai_or_no_budget_means_no_call(fresh, monkeypatch):
    token = family()
    sid = _make_16plus_sheet(token)["sheet_id"]
    ask = {"kind": "link_prompt", "sheet_id": sid, "link_id": 2}
    monkeypatch.setattr(speak, "_ai_ok", lambda *a: False)
    assert client.post("/api/speak", headers=bearer(token), json=ask).status_code == 503
    monkeypatch.setattr(speak, "_ai_ok", lambda *a: True)
    monkeypatch.setattr(guard, "spend", lambda: False)
    assert client.post("/api/speak", headers=bearer(token), json=ask).status_code == 429
    assert fresh == []
    assert client.post("/api/speak", json=ask).status_code == 401


def test_pcm_is_wrapped_as_wav():
    wav = gemini_client._as_wav(b"\x00\x00" * 240, "audio/L16;codec=pcm;rate=24000")
    assert wav[:4] == b"RIFF" and b"WAVE" in wav[:12]


def clips() -> list:
    return list(speak_cache.CACHE_DIR.glob("*/*.wav"))


@pytest.mark.parametrize("at", ["", "x", "2026-12-11T23:59:59Z", "2026-12-08T10:00:00.000Z"])
def test_consent_from_before_the_new_text_is_not_enough(fresh, at):
    token = family()
    sid = u16_sheet(token)
    reply = client.post("/api/speak", headers=bearer(token),
                        json={"kind": "question", "sheet_id": sid, "card_id": "q1", "consent_at": at})
    assert reply.status_code == 403 and fresh == []


def test_an_educator_link_cannot_spend_money(fresh):
    token = family()
    sid = _make_16plus_sheet(token)["sheet_id"]
    link = client.post("/api/share", headers=bearer(token)).json()["token"]
    reply = client.post("/api/speak", headers=bearer(link),
                        json={"kind": "link_prompt", "sheet_id": sid, "link_id": 2})
    assert reply.status_code == 403 and fresh == []


def test_the_example_is_spoken_only_when_it_is_open(monkeypatch):
    token = family()
    sid = _make_16plus_sheet(token)["sheet_id"]
    fid = next(iter(store.get().families))
    store.get().update_link(fid, sid, 4, {"idea_example": "A shop sells less for some months."})
    ask = speak.SpeakRequest(kind="link_idea", sheet_id=sid, link_id=4)
    assert speak.resolve(fid, ask) == "Demand softens gradually."
    assert speak.resolve(fid, ask.model_copy(update={"with_example": True})).endswith("for some months.")


def test_a_saved_word_is_spoken_as_the_notebook_shows_it(fresh):
    token, other = family(), family()
    fid = next(iter(store.get().families))
    word = store.get().add_glossary_word(fid, {"term": "Repo rate", "short_answer": "What RBI charges banks.",
                                               "source_title": "RBI"}, learner_18_plus=True)
    ask = {"kind": "word", "word_id": word["word_id"]}
    assert client.post("/api/speak", headers=bearer(token), json=ask).status_code == 200
    assert fresh[0].endswith("Repo rate. What RBI charges banks.")
    assert client.post("/api/speak", headers=bearer(other), json=ask).status_code == 404


@pytest.mark.parametrize("path", ["/api/sheets/{sid}", "/api/sessions", "/api/family"])
def test_delete_clears_this_familys_clips_only(path):
    token, other = family(), family()
    for who in (token, other):
        sid = _make_16plus_sheet(who)["sheet_id"]
        client.post("/api/speak", headers=bearer(who), json={"kind": "link_prompt", "sheet_id": sid, "link_id": 2})
        if who == token:
            mine = sid
    assert len(clips()) == 2                             # the same words, one folder per family
    assert client.delete(path.format(sid=mine), headers=bearer(token)).status_code == 200
    assert len(clips()) == 1


def test_deleted_while_the_voice_is_made_keeps_no_clip(monkeypatch):
    token = family()
    sid = _make_16plus_sheet(token)["sheet_id"]

    def slow(prompt):
        client.delete(f"/api/sheets/{sid}", headers=bearer(token))
        return WAV
    monkeypatch.setattr(gemini_client, "tts", slow)
    reply = client.post("/api/speak", headers=bearer(token), json={"kind": "link_prompt", "sheet_id": sid, "link_id": 2})
    assert reply.status_code == 404 and clips() == []


def test_a_day_old_clip_is_dropped_on_a_read(fresh):
    speak_cache.put("FAMA2345", "old", WAV)
    day_ago = time.time() - 24 * 3600 - 5
    os.utime(clips()[0], (day_ago, day_ago))
    assert speak_cache.get("FAMB2345", "anything") is None
    assert clips() == []


@pytest.mark.parametrize("covers, status", [(False, 403), (True, 200)])
def test_a_16_17_learner_needs_the_parents_new_agreement(fresh, covers, status):
    token = family("18")
    sid = _make_16plus_sheet(token)["sheet_id"]
    client.post("/api/family/age", json={"band": "1617"}, headers=bearer(token))
    declare = lambda given: client.post("/api/family/guardian-declaration", headers=bearer(token),   # noqa: E731
                                        json={"given": given, "at": NEW_CONSENT, "covers_doubts": covers})
    declare(True)
    ask = {"kind": "link_prompt", "sheet_id": sid, "link_id": 2}
    assert client.post("/api/speak", headers=bearer(token), json=ask).status_code == status
    assert len(fresh) == int(covers)
    declare(False)                                       # withdrawn: nothing more, not even a cached clip
    assert client.post("/api/speak", headers=bearer(token), json=ask).status_code == 403


def test_own_words_that_name_someone_are_not_sent(fresh):
    token = family()
    sid = _make_16plus_sheet(token)["sheet_id"]
    fid = next(iter(store.get().families))
    ask = {"kind": "own_words", "sheet_id": sid, "link_id": 1}
    store.get().update_link(fid, sid, 1, {"spoken_text": "My friend Riya says banks pay more."})
    assert client.post("/api/speak", headers=bearer(token), json=ask).status_code == 422
    assert fresh == []
    store.get().update_link(fid, sid, 1, {"spoken_text": "Banks pay more."})
    assert client.post("/api/speak", headers=bearer(token), json=ask).status_code == 200


def test_listen_has_its_own_google_allowance(monkeypatch):
    from app import accounts, main
    asked = []
    monkeypatch.setattr(guard, "ai_allowed", lambda *a: False)
    monkeypatch.setattr(guard, "ai_enabled", lambda: True)
    monkeypatch.setattr(guard, "budget_left", lambda: True)
    monkeypatch.setattr(main, "_client", lambda request: "c")
    monkeypatch.setattr(accounts, "google_ai_pass", lambda auth, cap=0, field="aiQuota": asked.append((cap, field)) or True)
    assert main._speak_ai_ok(None, None, "Bearer x")
    assert asked == [(speak.PER_FAMILY_DAY, "speakQuota")]
