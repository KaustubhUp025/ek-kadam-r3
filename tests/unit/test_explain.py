import pytest
from fastapi.testclient import TestClient

from app import cards, engine
from app.explain import explain
from app.main import app

CARD = next(d for d in cards.load_samples() if d["id"] == "class4-evs")["cards"][1]
PHRASES = [{"phrase": "chhota bheem", "action": "break"}]


@pytest.mark.parametrize("text, final, fired", [
    ("umm uh", False, "words"),
    ("answer bata do", False, "help"),
    ("chhota bheem time", False, "phrase"),
    ("save water at home", True, "echo"),
    ("tap band karna", True, "idea"),
    ("mujhe cricket bahut pasand hai Virat Kohli six maarta hai", False, "drift"),
    ("paani", True, "otherwise"),
])
def test_explanation_matches_the_engine(text, final, fired):
    found = explain(CARD, text, PHRASES, final)
    assert found["state"] == engine.classify(CARD, text, PHRASES, final)["state"]
    assert found["fired"] == fired


def test_judge_routes():
    client = TestClient(app)
    reply = client.post("/api/explain", json={"card": CARD, "text": "answer bata do"})
    assert reply.status_code == 200 and reply.json()["state"] == engine.HELP_REQUEST
    assert client.post("/api/explain", json={"card": CARD, "text": "x" * 5000}).status_code == 422
