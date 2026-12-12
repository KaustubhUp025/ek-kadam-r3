"""The doubt route with real answers (gap 1): AI gate, spend, pause and resume, and the 16-17 agreement."""
from __future__ import annotations

import json

import pytest
from fastapi.testclient import TestClient

from app import doubt_ai, guard, leak_guard, store
from app.main import app
from test_doubt_ai import _link, model   # noqa: F401  (model is a fixture)

client = TestClient(app)


@pytest.fixture
def family(monkeypatch):
    store.reset(store.MemoryStore())
    guard._events.clear()
    guard._hits.clear()
    token = client.post("/api/family", json={"pin": "482913"}).json()["token"]
    head = {"authorization": f"Bearer {token}"}
    client.post("/api/family/age", json={"band": "18"}, headers=head)
    sheet = client.post("/api/sheets/16plus", headers=head,
                        json={"title": "T", "text": "Some page.", "links": [_link(1), _link(2, ("demand",), ())]}).json()
    client.post(f"/api/sheets/{sheet['sheet_id']}/start", headers=head)
    spent = []
    monkeypatch.setattr(guard, "spend", lambda: spent.append(1) or True)
    yield head, f"/api/sheets/{sheet['sheet_id']}/links/1", spent
    store.reset()


def test_route_uses_the_gate_spends_once_and_keeps_the_pause(model, family, monkeypatch):
    head, url, spent = family
    codes = []
    monkeypatch.setattr(doubt_ai, "_ai_ok", lambda code, request, auth: codes.append(code) or code == "good")
    ask_it = lambda code: client.post(f"{url}/doubt", json={"question_text": "what is a bond"},   # noqa: E731
                                      headers={**head, "x-access-code": code})
    assert ask_it("bad").json()["doubt"]["short_answer"] == leak_guard.STUB
    assert spent == [] and model.sent == []
    assert ask_it("good").status_code == 409            # still paused by the first doubt: no call either
    assert spent == [] and codes == ["bad"]
    assert client.post(f"{url}/resume", headers=head).status_code == 200
    reply = ask_it("good")
    assert reply.json()["doubt"]["short_answer"] == "A rate for short loans." and spent == [1]
    assert "pay more" not in json.dumps(reply.json())   # the key stays on the server
    assert client.post(f"{url}/attempt", json={"text": "x"}, headers=head).status_code == 409
    assert client.post(f"{url}/resume", headers=head).status_code == 200


def _as_1617(head, *agreements):
    client.post("/api/family/age", json={"band": "1617"}, headers=head)
    for given, covers in agreements:
        body = {"given": given, "at": "2030-01-01T00:00:00Z", **({"covers_doubts": True} if covers else {})}
        assert client.post("/api/family/guardian-declaration", headers=head, json=body).status_code == 200


# (given, ticked the text that names Google's AI) in order; may the doubt reach Google?
@pytest.mark.parametrize("agreements, reaches", [
    ([(True, False)], False),                  # the older text
    ([(True, False), (True, False)], False),   # the setup page sends the same old tick again
    ([(True, True)], True),
    ([(True, True), (False, False)], False),   # withdrawn while the sheet is open
])
def test_route_16_17_follows_the_parents_latest_agreement(model, family, monkeypatch, agreements, reaches):
    head, url, spent = family
    monkeypatch.setattr(doubt_ai, "_ai_ok", lambda *a: True)
    _as_1617(head, *agreements)
    doubt = client.post(f"{url}/doubt", json={"question_text": "what is a bond"}, headers=head).json()["doubt"]
    assert (doubt["short_answer"] != leak_guard.STUB) == reaches
    assert len(model.sent) == len(spent) == int(reaches)
