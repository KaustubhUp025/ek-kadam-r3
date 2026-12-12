"""test3 B8/B12 backend: no English clue on a rules-made card; a too-short Google credential is a 401."""
from __future__ import annotations

from fastapi.testclient import TestClient

from app import cards, guard, store
from app.main import app

client = TestClient(app)


def test_rules_cards_leave_clue_2_to_the_screen_language():
    made = cards.compile_offline("1. पौधों को धूप क्यों चाहिए?\n2. Which animal can smell food from far away?")
    assert made and all(c["scaffolding_ladder"]["rung_2_similar_example"] == "" for c in made)


def test_short_google_credential_is_401_not_422(monkeypatch):
    store.reset(store.MemoryStore())
    monkeypatch.setenv("GOOGLE_CLIENT_ID", "test-client.apps.googleusercontent.com")
    monkeypatch.setenv("GOOGLE_ID_PEPPER", "test-pepper-0123456789abcdef")
    monkeypatch.setattr(guard, "access_code", lambda: "")
    reply = client.post("/api/family/google", json={"credential": "short", "attest": True})
    assert reply.status_code == 401
