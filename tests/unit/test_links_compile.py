"""B5: a 16+ sheet from a pasted page (POST /api/sheets/16plus/compile), the rules fallback and
the link cleaner that keeps model-written clues from leaking the answer."""
from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app import gemini_client, guard, sheets, store
from app.links import clean_links, links_offline
from app.main import app

client = TestClient(app)
bearer = lambda token: {"authorization": f"Bearer {token}"}   # noqa: E731

PAGE = ("The operating framework of monetary policy aims at aligning the operating target, the weighted "
        "average call rate, with the policy repo rate through proactive liquidity management. "
        "The MPC determines the policy repo rate required to achieve the inflation target. "
        "The MPC is required to meet at least four times in a year. "
        "The SDF rate is placed at 25 basis points below the policy repo rate. "
        "The MSF rate is placed at 25 basis points above the policy repo rate.")

MODEL_LINKS = [
    {"label": "Who decides", "idea_title": "The committee", "prompt": "Who sets the repo rate, and why?",
     "idea_text": "A committee meets several times a year.",
     "expected_slots": [{"label": "who", "keywords": ["mpc", "monetary policy committee"]},
                        {"label": "aim", "keywords": ["inflation target"]}],
     "forbidden_answer_phrases": ["the mpc sets it to hit the inflation target"],
     "clues": ["Look at the second sentence.", "The MPC decides it."]},          # 2nd clue leaks "mpc"
    {"label": "No slots", "idea_title": "", "prompt": "Anything?", "idea_text": "",
     "expected_slots": [], "forbidden_answer_phrases": [], "clues": []},           # dropped: no slot
    {"label": "Leaky prompt", "idea_title": "", "prompt": "Why is the SDF 25 basis points below?",
     "idea_text": "", "expected_slots": [{"label": "floor", "keywords": ["floor"]}],
     "forbidden_answer_phrases": ["25 basis points below"], "clues": []},          # dropped: prompt leaks
]


@pytest.fixture(autouse=True)
def fresh(monkeypatch):
    store.reset(store.MemoryStore())
    monkeypatch.setattr(guard, "access_code", lambda: "")
    monkeypatch.setattr(sheets, "_ai_ok", lambda *a: False)
    guard._events.clear()
    guard._hits.clear()
    yield
    store.reset()


def _family(age: str | None = "18") -> str:
    token = client.post("/api/family", json={"pin": "482913"}).json()["token"]
    if age:
        client.post("/api/family/age", json={"band": age}, headers=bearer(token))
    return token


def test_rules_fallback_makes_up_to_four_links_with_slots():
    made = links_offline(PAGE, "en")
    assert 1 <= len(made) <= 4
    for link in made:
        assert link["expected_slots"] and all(s["keywords"] for s in link["expected_slots"])
        assert link["prompt"] == "Explain this part in your own words."
        # A slot's label is shown as a hint: it must never be the keyword itself.
        assert all(s["label"] not in s["keywords"] for s in link["expected_slots"])
    assert links_offline("", "en") == []
    assert links_offline(PAGE, "hi")[0]["prompt"].startswith("इस हिस्से")


def test_clean_links_drops_leaky_clues_and_bad_links():
    made = clean_links(MODEL_LINKS)
    assert [l["label"] for l in made] == ["Who decides"]
    assert made[0]["clues"] == ["Look at the second sentence."]
    assert [s["slot_id"] for s in made[0]["expected_slots"]] == ["s11", "s12"]
    assert clean_links("not a list") == []


def test_compile_needs_sign_in_and_age_band():
    assert client.post("/api/sheets/16plus/compile", json={"text": PAGE}).status_code == 401
    no_band = _family(None)
    assert client.post("/api/sheets/16plus/compile", json={"text": PAGE},
                       headers=bearer(no_band)).status_code == 403


def test_compile_with_ai_off_uses_rules_and_stores_a_started_sheet_shape():
    token = _family("18")
    resp = client.post("/api/sheets/16plus/compile", json={"text": PAGE, "title": "RBI"}, headers=bearer(token))
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["engine"] == "rules" and body["track"] == "16plus"
    assert [l["status"] for l in body["links"]][0] == "now"
    assert all(l["status"] == "next" for l in body["links"][1:])
    again = client.get(f"/api/sheets/{body['sheet_id']}", headers=bearer(token))
    assert again.status_code == 200


def test_compile_with_ai_uses_the_cleaned_model_links(monkeypatch):
    token = _family("18")
    monkeypatch.setattr(sheets, "_ai_ok", lambda *a: True)
    monkeypatch.setattr(guard, "spend", lambda: True)
    seen = {}
    def fake(text, lang):
        seen["text"] = text
        return MODEL_LINKS
    monkeypatch.setattr(gemini_client, "compile_links", fake)
    resp = client.post("/api/sheets/16plus/compile",
                       json={"text": "Name: Riya Sharma\n" + PAGE, "lang": "en"}, headers=bearer(token))
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["engine"] == "model" and len(body["links"]) == 1
    assert "Riya" not in seen["text"]          # names are scrubbed before the model sees the page


def test_compile_falls_back_to_rules_when_the_model_fails(monkeypatch):
    token = _family("18")
    monkeypatch.setattr(sheets, "_ai_ok", lambda *a: True)
    monkeypatch.setattr(guard, "spend", lambda: True)
    monkeypatch.setattr(gemini_client, "compile_links", lambda *a: None)
    resp = client.post("/api/sheets/16plus/compile", json={"text": PAGE}, headers=bearer(token))
    assert resp.status_code == 200 and resp.json()["engine"] == "rules"


def test_compile_refuses_an_empty_page():
    token = _family("18")
    assert client.post("/api/sheets/16plus/compile", json={"text": "   "},
                       headers=bearer(token)).status_code == 422


def test_clean_links_keeps_safe_next_step_lines_and_drops_leaky_ones():
    made = clean_links([{"label": "A", "idea_title": "t", "prompt": "What changes first?", "idea_text": "x",
                         "expected_slots": [{"label": "cost", "keywords": ["costlier"], "hint": "What happens to the price?",
                                             "starter": "Loans get costlier ___."}],
                         "forbidden_answer_phrases": [], "clues": [], "quick_fact": "A rate is a price."}])
    assert made[0]["expected_slots"][0]["hint"] == "What happens to the price?"
    assert made[0]["expected_slots"][0]["starter"] == "" and made[0]["quick_fact"] == "A rate is a price."


# ---- an uploaded photo or PDF makes the same 16+ sheet as a pasted page ----
def _upload_setup(monkeypatch, lines):
    import app.main as main
    monkeypatch.setattr(main, "_ai_ok", lambda *a: True)
    monkeypatch.setattr(sheets, "_ai_ok", lambda *a: True)
    monkeypatch.setattr(guard, "spend", lambda: True)
    monkeypatch.setattr(main.ingest, "to_images", lambda data: [b"page"])
    seen = {}
    class Reader:
        @staticmethod
        def compile_cards(text="", images=None):
            return {"cards": [], "transcript": lines}
    monkeypatch.setattr(main, "_vision", lambda: Reader)
    monkeypatch.setattr(gemini_client, "compile_links", lambda text, lang: seen.setdefault("text", text) and MODEL_LINKS)
    return seen


def test_upload_makes_a_16plus_sheet_from_the_page_it_read(monkeypatch):
    seen = _upload_setup(monkeypatch, ["Name: Riya Sharma", *PAGE.split(". ")])
    token = _family("18")
    resp = client.post("/api/sheets/16plus/compile-file", files={"file": ("p.pdf", b"%PDF", "application/pdf")},
                       headers=bearer(token))
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["track"] == "16plus" and body["engine"] == "model" and len(body["links"]) == 1
    assert "Riya" not in seen["text"] and "repo rate" in seen["text"]


def test_upload_keeps_a_long_page(monkeypatch):
    seen = _upload_setup(monkeypatch, [f"line {i}" for i in range(70)])
    token = _family("18")
    resp = client.post("/api/sheets/16plus/compile-file", files={"file": ("p.pdf", b"%PDF", "application/pdf")},
                       headers=bearer(token))
    assert resp.status_code == 200, resp.text
    assert "line 69" in seen["text"]


def test_upload_needs_sign_in_age_band_and_a_readable_page(monkeypatch):
    _upload_setup(monkeypatch, [])
    f = {"file": ("p.pdf", b"%PDF", "application/pdf")}
    assert client.post("/api/sheets/16plus/compile-file", files=f).status_code == 401
    assert client.post("/api/sheets/16plus/compile-file", files=f, headers=bearer(_family(None))).status_code == 403
    assert client.post("/api/sheets/16plus/compile-file", files=f, headers=bearer(_family("18"))).status_code == 422


def _teen(covers_doubts: bool) -> str:
    token = _family("1617")
    resp = client.post("/api/family/guardian-declaration", headers=bearer(token),
                       json={"given": True, "at": "2026-12-13T10:00:00Z", "covers_doubts": covers_doubts})
    assert resp.status_code == 200, resp.text
    return token


def test_a_16_17_page_goes_to_google_only_if_the_guardian_agreed_to_that(monkeypatch):
    monkeypatch.setattr(sheets, "_ai_ok", lambda *a: True)
    monkeypatch.setattr(guard, "spend", lambda: True)
    calls = []
    monkeypatch.setattr(gemini_client, "compile_links", lambda *a: calls.append(a) or MODEL_LINKS)
    no = client.post("/api/sheets/16plus/compile", json={"text": PAGE}, headers=bearer(_teen(False)))
    assert no.status_code == 200 and no.json()["engine"] == "rules" and calls == []      # the page stayed here
    yes = client.post("/api/sheets/16plus/compile", json={"text": PAGE}, headers=bearer(_teen(True)))
    assert yes.status_code == 200 and yes.json()["engine"] == "model" and len(calls) == 1


def test_a_16_17_upload_is_read_by_google_only_if_the_guardian_agreed_to_that(monkeypatch):
    import app.main as main
    _upload_setup(monkeypatch, PAGE.split(". "))
    seen = []
    class Reader:
        @staticmethod
        def compile_cards(text="", images=None):
            seen.append(images)
            return {"cards": [], "transcript": PAGE.split(". ")}
    monkeypatch.setattr(main, "_vision", lambda: Reader)
    f = {"file": ("p.pdf", b"%PDF", "application/pdf")}
    no = client.post("/api/sheets/16plus/compile-file", files=f, headers=bearer(_teen(False)))
    assert no.status_code == 403 and "Paste the page as text" in no.json()["detail"] and seen == []   # nothing was sent
    yes = client.post("/api/sheets/16plus/compile-file", files=f, headers=bearer(_teen(True)))
    assert yes.status_code == 200 and len(seen) == 1
