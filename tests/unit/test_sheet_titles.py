"""compileText title/lang (test3): a signed-in compile names the sheet and keeps its language."""
from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app import guard, store
from app.sheets import _auto_title

client = TestClient(app)


@pytest.fixture(autouse=True)
def fresh(monkeypatch):
    store.reset(store.MemoryStore())
    monkeypatch.setattr(guard, "access_code", lambda: "")
    monkeypatch.setattr(guard, "ai_allowed", lambda *a: False)
    guard._events.clear()


def test_auto_title_skips_a_name_header_and_trims():
    assert _auto_title("Name: ________  Roll no: ____\nWhy do we need sunlight?\n1. Plants...") == "Why do we need sunlight?"
    assert _auto_title("Name: [hidden]  Roll no: [hidden]\nSuper senses") == "Super senses"
    assert _auto_title("Chapter 1: Super senses") == "Chapter 1: Super senses"
    long = "a" * 120
    assert len(_auto_title(long)) == 80 and _auto_title(long).endswith("…")
    assert _auto_title("\n  \n") == ""


def test_signed_in_compile_keeps_title_and_lang():
    token = client.post("/api/family", json={"pin": "482913"}).json()["token"]
    auth = {"authorization": f"Bearer {token}"}
    made = client.post("/api/compile/text", headers=auth,
                       json={"text": "Super senses\n1. Which animal can smell food from far away?", "lang": "hi"})
    assert made.status_code == 200, made.text
    sheet = client.get(f"/api/sheets/{made.json()['sheet_id']}", headers=auth).json()
    assert sheet["title"] == "Super senses"
    assert sheet["lang"] == "hi"
    named = client.post("/api/compile/text", headers=auth,
                        json={"text": "1. Which animal can smell food?", "title": "EVS chapter 1", "lang": "en"})
    assert client.get(f"/api/sheets/{named.json()['sheet_id']}", headers=auth).json()["title"] == "EVS chapter 1"
