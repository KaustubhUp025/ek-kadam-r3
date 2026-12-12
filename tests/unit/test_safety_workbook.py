"""Part 3 safety and correctness tests: leak guard, doubt pause lock, draft stitcher, 16+ sheet, notebook.

All routes exercised via TestClient (no server started).
"""
from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app import accounts, guard, store
from app.leak_guard import check_reply, safe_answer, cached_gloss, stub
from app.draft_stitcher import stitch, verify_no_new_facts, build_draft, strip_fillers
from app.links import match_slots, advance_link, split_text_into_links
from app.doubt import create_doubt, can_ask_doubt

client = TestClient(app)
bearer = lambda token: {"authorization": f"Bearer {token}"}   # noqa: E731


@pytest.fixture(autouse=True)
def fresh(monkeypatch):
    store.reset(store.MemoryStore())
    monkeypatch.setattr(guard, "access_code", lambda: "")
    monkeypatch.setattr(guard, "ai_allowed", lambda *a: False)
    guard._events.clear()
    guard._hits.clear()
    yield
    store.reset()


# ---------- Helpers ----------

def _make_family(age: str = "18") -> str:
    resp = client.post("/api/family", json={"pin": "482913"})
    assert resp.status_code == 200, resp.text
    token = resp.json()["token"]
    fid = resp.json()["family"]
    client.post("/api/family/age", json={"band": age}, headers=bearer(token))
    if age == "1617":
        client.post("/api/family/guardian-declaration",
                    json={"given": True, "at": "2026-12-11T10:00:00Z"}, headers=bearer(token))
    return token


def _make_16plus_sheet(token: str) -> dict:
    links = [
        {"label": "Policy move", "prompt": "What changes first?",
         "idea_text": "The repo rate is what RBI charges banks.",
         "expected_slots": [{"slot_id": "banks", "label": "banks", "keywords": ["banks", "bank"], "required": True}],
         "forbidden_answer_phrases": ["old loans wait for their reset date"],
         "clues": ["Look at repo rate"]},
        {"label": "Bank cost", "prompt": "What do banks do?",
         "idea_text": "Banks pass costs on.", "expected_slots": [], "forbidden_answer_phrases": [],
         "clues": ["Look at loans"]},
        {"label": "EMIs", "prompt": "New vs old loans?",
         "idea_text": "Old loans reset later.",
         "expected_slots": [{"slot_id": "new_first", "label": "new loans first", "keywords": ["new", "fresh"], "required": True},
                            {"slot_id": "old_reset", "label": "old loans at reset", "keywords": ["reset"], "required": True}],
         "forbidden_answer_phrases": ["quarterly", "half-yearly"],
         "clues": ["New vs old"]},
        {"label": "Spending", "prompt": "Why the lag?",
         "idea_text": "Demand softens gradually.", "expected_slots": [], "forbidden_answer_phrases": [],
         "clues": ["Spending and demand"]},
    ]
    resp = client.post("/api/sheets/16plus", json={
        "title": "RBI repo rate", "text": "When the Reserve Bank of India raises the repo rate...",
        "subject": "Economics", "links": links,
    }, headers=bearer(token))
    assert resp.status_code == 200, resp.text
    return resp.json()


# ---------- Leak guard ----------

class TestLeakGuard:
    def test_blocks_forbidden_phrase(self):
        link = {"forbidden_answer_phrases": ["old loans wait for their reset date"], "expected_slots": [], "stem_options": None}
        text, blocked = check_reply("Old loans wait for their reset date every quarter.", link)
        assert blocked
        assert text == ""

    def test_blocks_slot_keyword(self):
        link = {"forbidden_answer_phrases": [], "expected_slots": [{"slot_id": "s1", "keywords": ["quarterly"], "required": True}], "stem_options": None}
        text, blocked = check_reply("The rate changes quarterly.", link)
        assert blocked

    def test_blocks_stem_option(self):
        link = {"forbidden_answer_phrases": [], "expected_slots": [],
                "stem_options": {"options": ["𝑣 = 𝑢 + 𝑎𝑡", "𝑠 = 𝑢𝑡 + ½𝑎𝑡²"], "known_vars": [], "find_var": ""}}
        text, blocked = check_reply("Use 𝑣 = 𝑢 + 𝑎𝑡 to solve this.", link)
        assert blocked

    def test_passes_safe_text(self):
        link = {"forbidden_answer_phrases": ["quarterly"], "expected_slots": [], "stem_options": None}
        text, blocked = check_reply("Think about what happens to bank costs.", link)
        assert not blocked
        assert "bank costs" in text

    def test_trims_long_reply(self):
        link = {"forbidden_answer_phrases": [], "expected_slots": [], "stem_options": None}
        text, _ = check_reply("First sentence. Second sentence. Third sentence. Fourth sentence.", link)
        assert text.count(".") <= 3

    def test_cached_gloss(self):
        assert cached_gloss("repo rate", "en") is not None
        assert cached_gloss("repo rate", "hi") is not None
        assert cached_gloss("unknown term xyz", "en") is None

    def test_stub(self):
        assert "question" in stub("en").lower()
        assert "सवाल" in stub("hi")

    def test_safe_answer_uses_cached(self):
        link = {"forbidden_answer_phrases": [], "expected_slots": [], "stem_options": None}
        answer, blocked = safe_answer("repo rate", None, link, "en")
        assert not blocked
        assert "repo rate" in answer.lower() or "Reserve Bank" in answer

    def test_safe_answer_falls_back_to_stub(self):
        link = {"forbidden_answer_phrases": ["bank"], "expected_slots": [], "stem_options": None}
        answer, blocked = safe_answer("something obscure", "Banks do this.", link, "en")
        assert blocked
        assert answer == stub("en")


# ---------- Slot matcher ----------

class TestSlotMatcher:
    def test_complete_match(self):
        link = {"expected_slots": [
            {"slot_id": "banks", "label": "banks", "keywords": ["banks", "bank"], "required": True}]}
        result = match_slots(link, "The banks pay more money")
        assert result["result"] == "COMPLETE"
        assert "banks" in result["matched"]

    def test_partial_match(self):
        link = {"expected_slots": [
            {"slot_id": "new_first", "label": "new loans", "keywords": ["new", "fresh"], "required": True},
            {"slot_id": "old_reset", "label": "old reset", "keywords": ["reset"], "required": True}]}
        result = match_slots(link, "New loans change first")
        assert result["result"] == "PARTIAL_ONE_LEFT"
        assert "new_first" in result["matched"]

    def test_need_clue(self):
        link = {"expected_slots": [
            {"slot_id": "a", "label": "a", "keywords": ["alpha"], "required": True},
            {"slot_id": "b", "label": "b", "keywords": ["beta"], "required": True},
            {"slot_id": "c", "label": "c", "keywords": ["gamma"], "required": True}]}
        result = match_slots(link, "nothing relevant")
        assert result["result"] == "NEED_CLUE"
        assert result["missing_count"] == 3


# ---------- Advance link ----------

class TestAdvanceLink:
    def test_done_advances_next(self):
        sheet = {"links": [
            {"link_id": 1, "status": "now"}, {"link_id": 2, "status": "next"},
            {"link_id": 3, "status": "next"}, {"link_id": 4, "status": "next"}]}
        patch = advance_link(sheet, 1, "done")
        assert patch["links"][0]["status"] == "done"
        assert patch["links"][1]["status"] == "now"

    def test_all_done_completes(self):
        sheet = {"links": [
            {"link_id": 1, "status": "done"}, {"link_id": 2, "status": "done"},
            {"link_id": 3, "status": "done"}, {"link_id": 4, "status": "now"}]}
        patch = advance_link(sheet, 4, "done")
        assert patch.get("status") == "completed"

    def test_last_link_done_goes_back_to_a_partial_link(self):
        sheet = {"links": [
            {"link_id": 1, "status": "partial"}, {"link_id": 2, "status": "done"},
            {"link_id": 3, "status": "done"}, {"link_id": 4, "status": "now"}]}
        patch = advance_link(sheet, 4, "done")
        assert patch["active_link_idx"] == 0
        assert "status" not in patch   # not completed while link 1 waits
        assert patch["links"][0]["status"] == "partial"

    def test_partial_on_the_last_link_goes_back_to_an_earlier_partial(self):
        sheet = {"links": [
            {"link_id": 1, "status": "partial"}, {"link_id": 2, "status": "now"}]}
        assert advance_link(sheet, 2, "partial")["active_link_idx"] == 0


# ---------- Draft stitcher ----------

class TestDraftStitcher:
    def test_strip_fillers(self):
        assert strip_fillers("um so the bank umm raises it") == "so the bank raises it"

    def test_stitch_basic(self):
        links = [
            {"link_id": 1, "spoken_text": "banks pay more"},
            {"link_id": 2, "spoken_text": "loans get costly"},
            {"link_id": 3, "spoken_text": ""},
        ]
        result = stitch(links)
        assert len(result) == 2
        assert result[0]["source_link_id"] == 1

    def test_verify_is_a_provenance_lock_on_the_learners_own_words(self):
        """B9: the passage is not the source; the learner's words for that link are."""
        link = {"link_id": 1, "spoken_text": "the RBI manages liquidity so the call rate follows"}
        assert verify_no_new_facts([{"text": "The RBI manages liquidity so the call rate follows.", "source_link_id": 1}], [link])
        # A word the learner never said for this link (even one on the page) fails.
        assert not verify_no_new_facts([{"text": "The RBI manages liquidity via the repo window.", "source_link_id": 1}], [link])

    def test_build_draft_rbi_run(self):
        """The real 11 Dec RBI run: ordinary words pass, fillers go, acronyms stay, retries never repeat."""
        sheet = {"original_text": "The Monetary Policy Committee (MPC) ...", "links": [
            {"link_id": 1, "label": "Who and why", "status": "done", "max_clue_rung": 1,
             "spoken_text": "um the monetary policy committee sets it so that inflation stays on target"},
            {"link_id": 2, "label": "How it travels", "status": "done",
             "spoken_text": "matlab the RBI manages liquidity so the call rate follows the repo rate"},
            {"link_id": 3, "label": "The corridor", "status": "partial", "spoken_text": "the SDF rate is the floor"},
        ]}
        draft = build_draft(sheet, {1: 2, 2: 1})
        assert draft["verified"]
        assert [s["text"] for s in draft["sentences"]] == [
            "The monetary policy committee sets it so that inflation stays on target.",
            "The RBI manages liquidity so the call rate follows the repo rate.",
            "The SDF rate is the floor."]
        assert draft["path"][0] == {"link_id": 1, "label": "Who and why", "status": "done", "clue_used": True,
                                    "max_clue_rung": 1, "tries": 2}
        assert draft["path"][2]["status"] == "partial" and draft["path"][2]["tries"] == 0

    def test_matlab_inside_a_sentence_is_a_word(self):
        assert strip_fillers("repo rate ka matlab hai bank ka rate") == "repo rate ka matlab hai bank ka rate"
        assert strip_fillers("matlab, toh the bank pays more") == "the bank pays more"


# ---------- Doubt creation ----------

class TestDoubt:
    def test_create_doubt(self):
        sheet = {"sheet_id": "s1", "lang": "en"}
        link = {"link_id": 1, "forbidden_answer_phrases": [], "expected_slots": [], "stem_options": None}
        d = create_doubt(sheet, link, "What is repo rate?", lang="en")
        assert d["doubt_id"].startswith("d")
        assert d["sheet_id"] == "s1"
        assert d["short_answer"]

    def test_can_ask_doubt(self):
        assert can_ask_doubt({"link_id": 1})
        assert not can_ask_doubt({"link_id": 1, "paused_by_doubt_id": "d_123"})


# ---------- 16+ Route tests via TestClient ----------

class TestRoutes16Plus:
    @pytest.fixture(autouse=True)
    def _setup(self):
        self.token = _make_family("18")

    def test_create_16plus_needs_age_band(self):
        no_age = client.post("/api/family", json={"pin": "111222"}).json()["token"]
        resp = client.post("/api/sheets/16plus", json={
            "title": "Test", "text": "Some text", "links": [
                {"label": "L1", "prompt": "Q?", "idea_text": "I",
                 "expected_slots": [], "forbidden_answer_phrases": [], "clues": []}]
        }, headers=bearer(no_age))
        assert resp.status_code == 403

    def test_create_16plus_takes_a_whole_page(self):
        """B13: a real ~200-word passage (over the 1000-character note limit) is accepted."""
        page = "The MPC determines the policy repo rate required to achieve the inflation target. " * 20
        assert len(page) > 1500
        resp = client.post("/api/sheets/16plus", json={
            "title": "RBI", "text": page, "links": [
                {"label": "L1", "prompt": "Q?", "idea_text": "I",
                 "expected_slots": [], "forbidden_answer_phrases": [], "clues": []}]
        }, headers=bearer(self.token))
        assert resp.status_code == 200, resp.text
        too_long = client.post("/api/sheets/16plus", json={
            "title": "RBI", "text": "x" * 20_001, "links": [{"label": "L1"}]}, headers=bearer(self.token))
        assert too_long.status_code == 422

    def test_create_16plus_success(self):
        sheet = _make_16plus_sheet(self.token)
        assert sheet["track"] == "16plus"
        assert len(sheet["links"]) == 4
        assert sheet["links"][0]["status"] == "now"
        assert sheet["links"][1]["status"] == "next"

    def test_attempt_complete(self):
        sheet = _make_16plus_sheet(self.token)
        sid = sheet["sheet_id"]
        client.post(f"/api/sheets/{sid}/start", headers=bearer(self.token))
        resp = client.post(f"/api/sheets/{sid}/links/1/attempt", json={
            "text": "The banks pay more to RBI"
        }, headers=bearer(self.token))
        assert resp.status_code == 200
        data = resp.json()
        assert data["match"]["result"] == "COMPLETE"

    def test_attempt_paused_409(self):
        sheet = _make_16plus_sheet(self.token)
        sid = sheet["sheet_id"]
        client.post(f"/api/sheets/{sid}/start", headers=bearer(self.token))
        client.post(f"/api/sheets/{sid}/links/1/doubt", json={
            "question_text": "What is repo rate?"
        }, headers=bearer(self.token))
        resp = client.post(f"/api/sheets/{sid}/links/1/attempt", json={
            "text": "Banks pay more"
        }, headers=bearer(self.token))
        assert resp.status_code == 409

    def test_doubt_and_resume(self):
        sheet = _make_16plus_sheet(self.token)
        sid = sheet["sheet_id"]
        client.post(f"/api/sheets/{sid}/start", headers=bearer(self.token))
        d_resp = client.post(f"/api/sheets/{sid}/links/1/doubt", json={
            "question_text": "repo rate"
        }, headers=bearer(self.token))
        assert d_resp.status_code == 200
        doubt = d_resp.json()["doubt"]
        assert doubt["short_answer"]
        assert doubt["doubt_id"]

        link1 = d_resp.json()["sheet"]["links"][0]
        assert link1["paused_by_doubt_id"] == doubt["doubt_id"]

        r_resp = client.post(f"/api/sheets/{sid}/links/1/resume", headers=bearer(self.token))
        assert r_resp.status_code == 200
        assert r_resp.json()["links"][0]["paused_by_doubt_id"] is None

    def test_save_partial(self):
        sheet = _make_16plus_sheet(self.token)
        sid = sheet["sheet_id"]
        client.post(f"/api/sheets/{sid}/start", headers=bearer(self.token))
        resp = client.post(f"/api/sheets/{sid}/links/1/save-partial", json={
            "text": "Some partial answer"
        }, headers=bearer(self.token))
        assert resp.status_code == 200
        link1 = resp.json()["links"][0]
        assert link1["status"] == "partial"
        again = client.get(f"/api/sheets/{sid}", headers=bearer(self.token)).json()
        assert again["links"][0]["status"] == "partial"
        assert again["links"][0]["spoken_text"] == "Some partial answer"

    def test_a_partial_link_can_still_be_finished(self):
        sheet = _make_16plus_sheet(self.token)
        sid = sheet["sheet_id"]
        h = bearer(self.token)
        client.post(f"/api/sheets/{sid}/start", headers=h)
        client.post(f"/api/sheets/{sid}/links/1/save-partial", json={"text": "not sure"}, headers=h)
        for lid, words in ((2, "costs"), (3, "new loans first, old at reset"), (4, "slowly")):
            r = client.post(f"/api/sheets/{sid}/links/{lid}/attempt", json={"text": words}, headers=h)
            assert r.json()["match"]["result"] == "COMPLETE", (lid, r.text)
        mid = client.get(f"/api/sheets/{sid}", headers=h).json()
        assert mid["active_link_idx"] == 0 and mid["status"] == "in_progress"
        done = client.post(f"/api/sheets/{sid}/links/1/attempt", json={"text": "the banks pay more"}, headers=h).json()
        assert done["match"]["result"] == "COMPLETE"
        assert done["status"] == "completed"

    def test_link_clue_rung_is_kept_and_never_goes_back(self):
        sheet = _make_16plus_sheet(self.token)
        sid = sheet["sheet_id"]
        early = client.post(f"/api/sheets/{sid}/links/1/clue", json={"rung": 1}, headers=bearer(self.token))
        assert early.status_code == 409   # not started yet
        client.post(f"/api/sheets/{sid}/start", headers=bearer(self.token))
        resp = client.post(f"/api/sheets/{sid}/links/1/clue", json={"rung": 2}, headers=bearer(self.token))
        assert resp.status_code == 200, resp.text
        assert resp.json()["links"][0]["max_clue_rung"] == 2
        back = client.post(f"/api/sheets/{sid}/links/1/clue", json={"rung": 1}, headers=bearer(self.token))
        assert back.json()["links"][0]["max_clue_rung"] == 2
        assert client.post(f"/api/sheets/{sid}/links/1/clue", json={"rung": 4},
                           headers=bearer(self.token)).status_code == 422
        assert client.post(f"/api/sheets/{sid}/links/2/clue", json={"rung": 1},
                           headers=bearer(self.token)).status_code == 409   # link 2 is "next"
        assert client.post(f"/api/sheets/{sid}/links/1/clue", json={"rung": 1}).status_code == 401
        # /judge reads the log: one clue_shown per new clue, none for the repeat.
        fid = store.get().get_token(accounts._digest(self.token))["family"]
        shown = [(r["link_id"], r["clue_rung"]) for r in store.get().list_logs(fid, sid)
                 if r["event_type"] == "clue_shown"]
        assert sorted(shown) == [(1, 1), (1, 2)]

    def test_draft(self):
        sheet = _make_16plus_sheet(self.token)
        sid = sheet["sheet_id"]
        client.post(f"/api/sheets/{sid}/start", headers=bearer(self.token))
        client.post(f"/api/sheets/{sid}/links/1/attempt", json={
            "text": "The banks pay more to RBI"
        }, headers=bearer(self.token))
        resp = client.get(f"/api/sheets/{sid}/draft", headers=bearer(self.token))
        assert resp.status_code == 200
        data = resp.json()
        assert "sentences" in data
        assert "path" in data

    def test_draft_text_save(self):
        sheet = _make_16plus_sheet(self.token)
        sid = sheet["sheet_id"]
        client.post(f"/api/sheets/{sid}/start", headers=bearer(self.token))
        resp = client.put(f"/api/sheets/{sid}/links/1/draft-text", json={
            "text": "My edited draft text"
        }, headers=bearer(self.token))
        assert resp.status_code == 200
        assert resp.json()["saved"]

    def test_save_to_glossary(self):
        sheet = _make_16plus_sheet(self.token)
        sid = sheet["sheet_id"]
        client.post(f"/api/sheets/{sid}/start", headers=bearer(self.token))
        d_resp = client.post(f"/api/sheets/{sid}/links/1/doubt", json={
            "question_text": "repo rate"
        }, headers=bearer(self.token))
        did = d_resp.json()["doubt"]["doubt_id"]
        resp = client.post(f"/api/doubts/{did}/save-glossary", headers=bearer(self.token))
        assert resp.status_code == 200
        assert resp.json()["saved"]

    def test_notebook(self):
        _make_16plus_sheet(self.token)
        resp = client.get("/api/notebook", headers=bearer(self.token))
        assert resp.status_code == 200
        data = resp.json()
        assert "sheets" in data
        assert "revisit_links" in data
        assert "glossary_words" in data
        # B3: each sheet carries its links, or the notebook card crashes on s.links.
        assert data["sheets"] and all(isinstance(sh["links"], list) and sh["links"] for sh in data["sheets"])
        assert all("original_text" not in sh for sh in data["sheets"])

    def test_judge_numbers_count_16plus_links_and_leak_checks(self):
        """B14: /judge showed 0 questions and 0 leak checks after a whole 16+ sheet."""
        sid = _make_16plus_sheet(self.token)["sheet_id"]
        client.post(f"/api/sheets/{sid}/start", headers=bearer(self.token))
        # The cached "repo rate" gloss says "banks", which is link 1's answer word: the learner gets the stub.
        d = client.post(f"/api/sheets/{sid}/links/1/doubt", json={"question_text": "repo rate"},
                        headers=bearer(self.token)).json()["doubt"]
        assert d["short_answer"] == stub("en")
        client.post(f"/api/sheets/{sid}/links/1/resume", headers=bearer(self.token))
        miss = client.post(f"/api/sheets/{sid}/links/1/attempt", json={"text": "I am not sure"},
                           headers=bearer(self.token)).json()["match"]
        # This link's slot label is its own answer word ("banks"): the hint is blanked, not sent.
        assert miss["result"] != "COMPLETE" and miss["missing_prompt"] == ""
        client.post(f"/api/sheets/{sid}/links/1/attempt", json={"text": "The banks pay more to RBI"},
                    headers=bearer(self.token))
        got = client.get(f"/judge/telemetry/{sid}", headers=bearer(self.token)).json()
        assert got["question_count"] == 1          # one link, two attempts
        assert got["leak_checks"] == 3             # the doubt answer and both attempt replies
        assert got["leak_blocks"] == 2             # the gloss and the label

    def test_answer_key_never_reaches_the_browser(self):
        """B11: no slot keywords, slot labels or forbidden phrases in any 16+ reply."""
        sid = _make_16plus_sheet(self.token)["sheet_id"]
        replies = [client.post(f"/api/sheets/{sid}/start", headers=bearer(self.token)).json(),
                   client.get(f"/api/sheets/{sid}", headers=bearer(self.token)).json(),
                   client.post(f"/api/sheets/{sid}/links/1/attempt", json={"text": "not sure"},
                               headers=bearer(self.token)).json()]
        nb = client.get("/api/notebook", headers=bearer(self.token)).json()
        replies += [nb["resume_sheet"], *nb["sheets"]]
        for reply in replies:
            for link in reply["links"]:
                assert link["forbidden_answer_phrases"] == []
                assert all(s["keywords"] == [] and s["label"] == "" for s in link["expected_slots"])
            text = str(reply)
            assert "old loans wait for their reset date" not in text and "'fresh'" not in text
        # The server still grades with the full key.
        done = client.post(f"/api/sheets/{sid}/links/1/attempt", json={"text": "The banks pay more to RBI"},
                           headers=bearer(self.token)).json()
        assert done["match"]["result"] == "COMPLETE"

    def test_retry_replaces_and_draft_has_the_real_receipt(self):
        """B9: a retry replaces the link's words; the draft carries tries and the doubt/word counts."""
        sid = _make_16plus_sheet(self.token)["sheet_id"]
        client.post(f"/api/sheets/{sid}/start", headers=bearer(self.token))
        d = client.post(f"/api/sheets/{sid}/links/1/doubt", json={"question_text": "transmission lag"},
                        headers=bearer(self.token)).json()["doubt"]
        client.post(f"/api/doubts/{d['doubt_id']}/save-glossary", headers=bearer(self.token))
        client.post(f"/api/sheets/{sid}/links/1/resume", headers=bearer(self.token))
        client.post(f"/api/sheets/{sid}/links/1/attempt", json={"text": "um I think it is the government"},
                    headers=bearer(self.token))
        done = client.post(f"/api/sheets/{sid}/links/1/attempt", json={"text": "The banks pay more to RBI"},
                           headers=bearer(self.token)).json()
        assert done["links"][0]["spoken_text"] == "The banks pay more to RBI"
        draft = client.get(f"/api/sheets/{sid}/draft", headers=bearer(self.token)).json()
        assert draft["sentences"][0]["text"] == "The banks pay more to RBI."
        assert "government" not in str(draft["sentences"])
        assert draft["verified"] and draft["path"][0]["tries"] == 2
        assert draft["doubt_count"] == 1 and draft["words_saved"] == 1

    def test_1617_with_guardian(self):
        teen_token = _make_family("1617")
        sheet = _make_16plus_sheet(teen_token)
        assert not sheet["learner_18_plus"]
