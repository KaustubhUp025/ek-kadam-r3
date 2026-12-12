"""Gemini client: request shape, failure handling, card limits. No network."""
import json

import httpx
import pytest

from app import gemini_client


class Reply:
    def __init__(self, payload, status=200):
        self.payload, self.status_code = payload, status

    def raise_for_status(self):
        if self.status_code >= 400:
            raise httpx.HTTPStatusError("bad", request=None, response=None)

    def json(self):
        return self.payload


def answer(obj):
    return {"candidates": [{"content": {"parts": [{"text": json.dumps(obj)}]}}],
            "usageMetadata": {"promptTokenCount": 10, "candidatesTokenCount": 5}}


@pytest.fixture
def sent(monkeypatch):
    monkeypatch.setenv("GCP_PROJECT", "test-project")
    monkeypatch.setattr(gemini_client, "_access_token", lambda: "token")
    class Calls(list):
        reply = None

    calls = Calls()

    def fake_post(url, json=None, timeout=None, headers=None):
        calls.append({"url": url, "body": json, "timeout": timeout})
        return calls.reply
    calls.reply = Reply(answer({"transcript": "cow", "contains_repetition": False}))
    monkeypatch.setattr(gemini_client.httpx, "post", fake_post)
    return calls


def test_off_without_project(monkeypatch):
    monkeypatch.delenv("GCP_PROJECT", raising=False)
    assert gemini_client.transcribe(b"x", []) is None
    assert gemini_client.compile_cards(text="1. What is 2+2?") is None


def test_transcribe_request_is_verbatim_and_minimal(sent):
    assert gemini_client.transcribe(b"audio", ["milk", "cow"], "audio/webm") == "cow"
    body = sent[0]["body"]
    config = body["generationConfig"]
    assert config["temperature"] == 0
    assert config["thinkingConfig"] == {"thinkingLevel": "MINIMAL"}
    assert config["responseMimeType"] == "application/json"
    assert "word for word" in body["systemInstruction"]["parts"][0]["text"]
    assert body["contents"][0]["parts"][0]["inlineData"]["mimeType"] == "audio/webm"
    assert "milk, cow" in body["contents"][0]["parts"][1]["text"]
    assert "asia-south1-aiplatform.googleapis.com" in sent[0]["url"]


@pytest.mark.parametrize("reply", [Reply({}, 500), Reply({"candidates": []}),
                                   Reply({"candidates": [{"content": {"parts": [
                                       {"text": "not json"}]}}]})])
def test_failures_return_none(sent, reply):
    sent.reply = reply
    assert gemini_client.transcribe(b"audio", []) is None


def test_one_quick_retry_on_429_then_success(sent, monkeypatch):
    monkeypatch.setattr(gemini_client, "RETRY_PAUSE", 0)
    good = Reply(answer({"transcript": "cow", "contains_repetition": False}))
    replies = iter([Reply({}, 429), good])
    sent.reply = None
    original = gemini_client.httpx.post

    def post(url, json=None, timeout=None, headers=None):
        original(url, json=json, timeout=timeout, headers=headers)
        return next(replies)
    monkeypatch.setattr(gemini_client.httpx, "post", post)
    assert gemini_client.transcribe(b"audio", []) == "cow"
    assert len(sent) == 2


def test_retries_only_once_and_not_on_400(sent, monkeypatch):
    monkeypatch.setattr(gemini_client, "RETRY_PAUSE", 0)
    sent.reply = Reply({}, 503)
    assert gemini_client.transcribe(b"audio", []) is None
    assert len(sent) == 2
    sent.clear()
    sent.reply = Reply({}, 400)
    assert gemini_client.transcribe(b"audio", []) is None
    assert len(sent) == 1


def test_cards_capped_and_unreadable_photo(sent):
    card = {"question_literal": "Q"}
    sent.reply = Reply(answer({"readable": True, "lines": ["1. Q", "1. Q", "2. R"],
                               "cards": [card] * 5}))
    made = gemini_client.compile_cards(images=[b"jpg"])
    assert len(made["cards"]) == gemini_client.MAX_CARDS
    assert made["transcript"] == ["1. Q", "2. R"]
    sent.reply = Reply(answer({"readable": False, "lines": [], "cards": [card]}))
    assert gemini_client.compile_cards(images=[b"jpg"]) == {"cards": [], "transcript": []}


def test_photos_use_vision_location_text_and_audio_stay(sent, monkeypatch):
    monkeypatch.setattr(gemini_client, "VISION_LOCATION", "global")
    monkeypatch.setattr(gemini_client, "LOCATION", "asia-south1")
    sent.reply = Reply(answer({"readable": True, "lines": ["1. Q"], "cards": []}))
    gemini_client.compile_cards(images=[b"jpg"])
    assert sent[0]["url"].startswith("https://aiplatform.googleapis.com/")
    assert "/locations/global/" in sent[0]["url"]
    assert sent[0]["timeout"] == gemini_client.VISION_TIMEOUT
    sent.reply = Reply(answer({"transcript": "cow", "contains_repetition": False}))
    gemini_client.transcribe(b"audio", [])
    assert "/locations/asia-south1/" in sent[1]["url"]
    sent.reply = Reply(answer({"readable": True, "lines": [], "cards": []}))
    gemini_client.compile_cards(text="1. What is 2+2?")
    assert "/locations/asia-south1/" in sent[2]["url"]
    gemini_client.compile_cards(images=[b"a", b"b", b"c"])
    assert sent[3]["timeout"] == gemini_client.VISION_TIMEOUT + 40


def test_status_reports_reader(monkeypatch):
    from fastapi.testclient import TestClient

    from app import guard, main
    monkeypatch.setattr(guard, "budget_left", lambda: True)
    monkeypatch.setattr(guard, "_bad_codes", type(guard._bad_codes)(guard._bad_codes.default_factory))
    monkeypatch.setattr(guard, "_hits", type(guard._hits)(guard._hits.default_factory))
    monkeypatch.setenv("ACCESS_CODE", "code")
    monkeypatch.setenv("GCP_PROJECT", "p")
    monkeypatch.setenv("VISION_BACKEND", "gemini")
    monkeypatch.delenv("BRAIN_URL", raising=False)
    client = TestClient(main.app)
    assert client.get("/api/status").json()["ai"] == "locked"
    data = client.get("/api/status", headers={"x-access-code": "code"}).json()
    assert data["reads"] == "ready" and data["ai"] == "waking"


def _models_asked(monkeypatch, outcomes):
    """Post outcomes in order; an exception is raised. Returns the (model, timeout, url) of each call."""
    asked, left = [], iter(outcomes)

    def post(url, json=None, timeout=None, headers=None):
        asked.append((url.rsplit("/", 1)[1].split(":")[0], timeout, url))
        one = next(left)
        if isinstance(one, Exception):
            raise one
        return one
    monkeypatch.setattr(gemini_client.httpx, "post", post)
    return asked


@pytest.mark.parametrize("trouble", [Reply({}, 429), Reply({}, 503), gemini_client.httpx.ReadTimeout("slow")])
def test_a_refused_or_slow_page_goes_to_the_backup_model_in_the_same_place(sent, monkeypatch, trouble):
    asked = _models_asked(monkeypatch, [trouble, Reply(answer({"links": [{"label": "A"}]}))])
    assert gemini_client.compile_links("a page") == [{"label": "A"}]
    assert [a[0] for a in asked] == [gemini_client.VISION_MODEL, gemini_client.BACKUP_MODEL]
    assert asked[0][1] == gemini_client.TEXT_FIRST
    assert all(f"/locations/{gemini_client.LOCATION}/" in a[2] for a in asked)   # pasted text stays in Mumbai


def test_a_good_first_reply_never_asks_the_backup(sent, monkeypatch):
    asked = _models_asked(monkeypatch, [Reply(answer({"links": []}))])
    assert gemini_client.compile_links("a page") == []
    assert len(asked) == 1


def test_photos_keep_one_model(sent, monkeypatch):
    asked = _models_asked(monkeypatch, [Reply({}, 400)])
    assert gemini_client.compile_cards(images=[b"jpg"]) is None
    assert [a[0] for a in asked] == [gemini_client.VISION_MODEL]
