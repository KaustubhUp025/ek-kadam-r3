import pytest
from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


@pytest.fixture(autouse=True)
def _no_ai(monkeypatch):
    monkeypatch.setattr("app.main._ai_ok", lambda *a, **k: False)


def test_refresh_without_ai_makes_rule_hints_and_saves_nothing():
    r = client.post("/api/cards/refresh", json={"question": "Why do plants need sunlight to make food?"})
    assert r.status_code == 200
    body = r.json()
    assert body["engine"] == "rules"
    assert body["card"]["question_literal"] == "Why do plants need sunlight to make food?"
    assert body["card"]["scaffolding_ladder"]["rung_1_highlights"]
    assert body["card"]["parent_approved"] is False


def test_refresh_scrubs_phone_numbers_before_hints():
    r = client.post("/api/cards/refresh", json={"question": "Call 9876543210 and name three animals that live in water"})
    assert r.status_code == 200
    assert "9876543210" not in str(r.json()["card"]["scaffolding_ladder"])


def test_refresh_rejects_empty_and_extra_fields():
    assert client.post("/api/cards/refresh", json={"question": ""}).status_code == 422
    assert client.post("/api/cards/refresh", json={"question": "abcd", "x": 1}).status_code == 422
