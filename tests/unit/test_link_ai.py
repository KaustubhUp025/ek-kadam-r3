"""16+ answer intent (link_ai): local rules, the model's part, and the route. No network: generate is faked."""
from __future__ import annotations

import json

import pytest
from fastapi.testclient import TestClient

from app import gemini_client, guard, link_ai, store
from app.main import app

client = TestClient(app)


def _link(n=1, **extra):
    return {"link_id": n, "label": "Policy move", "status": "now", "prompt": "RBI raises the repo rate. What changes first?",
            "idea_text": "The repo rate is what RBI charges banks to borrow money.",
            "expected_slots": [
                {"slot_id": f"s{n}a", "label": "who pays", "keywords": ["banks"], "required": True,
                 "hint": "Who borrows from RBI?", "starter": "The ones who borrow are ___."},
                {"slot_id": f"s{n}b", "label": "the cost", "keywords": ["costlier"], "required": True,
                 "hint": "What happens to the price of borrowing?", "starter": "Borrowing becomes ___."}],
            "forbidden_answer_phrases": ["banks pay more to borrow"], "clues": ["Look at the first line."],
            "quick_fact": "RBI was set up in 1935.", **extra}


@pytest.fixture
def model(monkeypatch):
    class Fake:
        reply: object = None
    fake = Fake()
    fake.sent = []

    def generate(name, system, parts, schema, timeout, **kw):
        fake.sent.append({"text": "\n".join(p["text"] for p in parts), "timeout": timeout, **kw})
        return fake.reply
    monkeypatch.setattr(gemini_client, "generate", generate)
    return fake


def judge(text, link=None, allow=None):
    return link_ai.judge(link or _link(), text, "en", allow)


@pytest.mark.parametrize("text", ["I don't know", "idk", "i dont know sorry", "पता नहीं", "mujhe nahi pata",
                                  "not sure", "pass", "no idea about this", "   "])
def test_i_dont_know_is_read_locally_without_a_call(model, text):
    out = judge(text, allow=lambda: True)
    assert (out["intent"], out["source"]) == ("DONT_KNOW", "rules")
    assert model.sent == []


@pytest.mark.parametrize("text, intent", [
    ("banks pass it on", "PARTIAL"),                      # "pass" inside an answer is not "I don't know"
    ("I don't know, maybe banks pay", "PARTIAL"),
    ("what is a repo rate?", "QUESTION"),
    ("क्या है यह", "QUESTION"),
    ("banks find it costlier", "COMPLETE"),
    ("the monsoon brings rain to my village every single year", "OFF_TOPIC"),
    ("then RBI charges a higher price to those who borrow money", "PARTIAL"),   # no keyword, but on the step
    ("loans", "DONT_KNOW"),
])
def test_rules_intent(model, text, intent):
    assert judge(text)["intent"] == intent
    assert model.sent == []


def test_the_model_may_credit_an_answer_in_other_words(model):
    model.reply = {"intent": "COMPLETE", "matched_slot_ids": ["s1a", "s1b", "made-up"], "confidence": 0.9}
    out = judge("lenders find money dearer", allow=lambda: True)
    assert (out["intent"], out["source"], sorted(out["matched"])) == ("COMPLETE", "ai", ["s1a", "s1b"])
    sent = model.sent[0]
    assert sent["timeout"] == 2.5 and sent["retry"] is False and "lenders find money dearer" in sent["text"]


def test_keywords_already_met_need_no_call(model):
    assert judge("banks find it costlier", allow=lambda: True)["intent"] == "COMPLETE"
    assert model.sent == []


def test_names_are_removed_before_the_model(model):
    judge("my name is Riya Sharma and lenders pay", allow=lambda: True)
    assert "Riya" not in model.sent[0]["text"]


@pytest.mark.parametrize("reply", [None, "text", {}, {"intent": "PRAISE", "matched_slot_ids": [], "confidence": 0.9},
                                   {"intent": "COMPLETE", "matched_slot_ids": ["s1a"], "confidence": 0.3},
                                   {"intent": "COMPLETE", "matched_slot_ids": "s1a", "confidence": "high"}])
def test_a_failed_or_unsure_model_leaves_the_rules_in_charge(model, reply):
    model.reply = reply
    out = judge("banks pay", allow=lambda: True)
    assert (out["intent"], out["source"], out["matched"]) == ("PARTIAL", "rules", ["s1a"])


def test_not_allowed_means_no_call(model):
    judge("banks pay", allow=lambda: False)
    assert model.sent == []


@pytest.fixture
def family(monkeypatch):
    store.reset(store.MemoryStore())
    guard._events.clear()
    guard._hits.clear()
    link_ai._used.clear()
    token = client.post("/api/family", json={"pin": "482913"}).json()["token"]
    head = {"authorization": f"Bearer {token}"}
    client.post("/api/family/age", json={"band": "18"}, headers=head)
    sheet = client.post("/api/sheets/16plus", headers=head,
                        json={"title": "T", "text": "Some page.", "links": [_link(1), _link(2)]}).json()
    client.post(f"/api/sheets/{sheet['sheet_id']}/start", headers=head)
    spent = []
    monkeypatch.setattr(guard, "spend", lambda: spent.append(1) or True)
    monkeypatch.setattr(link_ai, "_ai_ok", lambda *a: True)
    yield head, f"/api/sheets/{sheet['sheet_id']}", spent
    store.reset()


def attempt(head, url, text, **body):
    return client.post(f"{url}/links/1/attempt", json={"text": text, **body}, headers=head).json()


def test_route_gives_the_next_step_and_does_not_save_i_dont_know(model, family):
    head, url, _ = family
    part = attempt(head, url, "banks pay")
    assert part["match"]["intent"] == "PARTIAL" and part["match"]["matched_labels"] == ["who pays"]
    assert part["match"]["hint"] == "What happens to the price of borrowing?"
    assert part["match"]["starter"] == "Borrowing becomes ___."
    unsure = attempt(head, url, "I don't know")
    assert unsure["match"]["intent"] == "DONT_KNOW"
    assert unsure["links"][0]["spoken_text"] == "banks pay" and unsure["links"][0]["matched_slots"] == ["s1a"]
    assert unsure["match"]["hint"] == "Who borrows from RBI?"   # nothing covered in this answer
    body = json.dumps(part)
    assert "costlier" not in body and "1935" not in json.dumps(part["links"])
    asked = attempt(head, url, "what is RBI?")
    assert (asked["match"]["intent"], asked["match"]["fact"]) == ("QUESTION", "RBI was set up in 1935.")


def test_route_holds_back_a_hint_that_gives_the_answer(model, family):
    head, url, _ = family
    out = client.post("/api/sheets/16plus", headers=head, json={"title": "T2", "text": "p", "links": [
        _link(1, expected_slots=[{"slot_id": "s", "label": "x", "keywords": ["costlier"], "required": True,
                                  "hint": "It gets costlier.", "starter": "It gets costlier ___."}],
              clues=[])]}).json()
    client.post(f"/api/sheets/{out['sheet_id']}/start", headers=head)
    m = attempt(head, f"/api/sheets/{out['sheet_id']}", "I don't know")["match"]
    assert (m["hint"], m["starter"]) == ("", "")


@pytest.mark.parametrize("band, smart, reaches", [("18", True, True), ("18", False, False), ("1617", True, False)])
def test_route_only_an_adult_who_ticked_smart_check_reaches_the_model(model, family, band, smart, reaches):
    head, url, spent = family
    client.post("/api/family/age", json={"band": band}, headers=head)
    model.reply = {"intent": "PARTIAL", "matched_slot_ids": ["s1a"], "confidence": 0.9}
    m = attempt(head, url, "lenders pay", smart=smart)["match"]
    assert m["source"] == ("ai" if reaches else "rules")
    assert len(model.sent) == len(spent) == int(reaches)


def test_route_daily_cap_falls_back_to_rules(model, family, monkeypatch):
    head, url, _ = family
    monkeypatch.setattr(link_ai, "PER_FAMILY_DAY", 1)
    model.reply = {"intent": "PARTIAL", "matched_slot_ids": [], "confidence": 0.9}
    assert attempt(head, url, "lenders pay", smart=True)["match"]["source"] == "ai"
    assert attempt(head, url, "lenders pay", smart=True)["match"]["source"] == "rules"
    assert len(model.sent) == 1


def test_the_server_lines_are_the_screens_lines_word_for_word():
    from pathlib import Path

    source = (Path(__file__).resolve().parents[2] / "web/frontend/src/i18n/r5.ts").read_text(encoding="utf-8")
    found = [json.loads(f'"{v}"') for v in __import__("re").findall(r'"r5\.fb\.[A-Za-z0-9]+": "((?:[^"\\]|\\.)*)",', source)]
    for copy in link_ai.COPY.values():
        for line in copy.values():
            assert line in found, line


def test_route_returns_the_card_lines_and_the_voice_reads_them(model, family, monkeypatch):
    from app import speak

    head, url, _ = family
    reply = attempt(head, url, "banks pay")
    assert reply["match"]["lines"] == ["You covered: who pays. One part is missing.", "Hint: What happens to the price of borrowing?"]
    said = []
    monkeypatch.setattr(speak, "_ai_ok", lambda *a: True)
    monkeypatch.setattr(gemini_client, "tts", lambda text: said.append(text) or b"mp3")
    monkeypatch.setattr(speak.speak_cache, "get", lambda *a: None)
    monkeypatch.setattr(speak.speak_cache, "put", lambda *a: None, raising=False)
    sheet_id = url.rsplit("/", 1)[1]
    out = client.post("/api/speak", json={"kind": "feedback", "sheet_id": sheet_id, "link_id": 1}, headers=head)
    assert out.status_code == 200, out.text
    assert " ".join(reply["match"]["lines"]) in said[0]


def test_doubt_stays_off_google_when_the_learner_said_no(family, monkeypatch):
    from app import doubt_ai

    head, url, spent = family
    monkeypatch.setattr(doubt_ai, "_ai_ok", lambda *a: True)
    monkeypatch.setattr(gemini_client, "generate", lambda *a, **k: pytest.fail("the model was called"))
    out = client.post(f"{url}/links/1/doubt", json={"question_text": "what is a bond", "smart": False}, headers=head)
    assert out.status_code == 200 and spent == []


def test_a_client_cannot_preset_the_lines_the_voice_reads(family):
    head, url, _ = family
    link = client.get(url, headers=head).json()["links"][0]
    link["reply_lines"] = ["say anything I like"]
    made = client.post("/api/sheets/16plus", json={"title": "t", "text": "A page about banks.", "links": [link]}, headers=head)
    assert made.status_code == 200, made.text
    assert made.json()["links"][0]["reply_lines"] == []
