"""Family accounts, educator links, the adaptive profile and the shared AI cap (memory store)."""
import pytest
from fastapi.testclient import TestClient

from app import adaptive, guard, store
from app.main import app


@pytest.fixture(autouse=True)
def fresh(monkeypatch):
    store.reset(store.MemoryStore())
    monkeypatch.setattr(guard, "access_code", lambda: "")
    guard._events.clear()
    guard._hits.clear()
    yield
    store.reset()


client = TestClient(app)
bearer = lambda token: {"authorization": f"Bearer {token}"}   # noqa: E731


def family(pin="482913", nickname="Chiku"):
    reply = client.post("/api/family", json={"pin": pin, "nickname": nickname})
    assert reply.status_code == 200, reply.text
    return reply.json()


def session(sid="s-0000001", started="2026-12-08T10:00:00Z", gaps=(), first_break=None, **entry):
    return {"id": sid, "startedAt": started, "entries": [{
        "question": "Why do plants need sunlight?", "subject": "evs", "answer": "to make food",
        "how": "voice", "rung": 1, "helps": 0, "heard": "uh to make food", "cleaned": "to make food",
        "gapsMs": list(gaps), **entry}], "meta": {"firstBreakMs": first_break},
        "notes": {"text": "Did it alone after one clue.", "wispr": True}}


def test_accounts_are_off_without_a_store():
    store.reset()
    assert client.get("/api/accounts").json() == {"accounts": False}
    assert client.post("/api/family", json={"pin": "482913"}).status_code == 404


def test_create_and_sign_in_with_family_code_and_pin():
    made = family()
    assert len(made["family"]) == 9 and made["family"][4] == "-"
    db = store.get()
    fid = made["family"].replace("-", "")
    assert "482913" not in str(db.families[fid])          # only a salted hash is kept
    assert made["token"] not in str(db.tokens)            # tokens too
    again = client.post("/api/family/signin", json={"family": made["family"].lower(), "pin": "482913"})
    assert again.status_code == 200 and again.json()["nickname"] == "Chiku"


@pytest.mark.parametrize("pin", ["111111", "123456", "987654", "12345", "abcdef"])
def test_easy_or_malformed_pins_are_refused(pin):
    assert client.post("/api/family", json={"pin": pin}).status_code in (400, 422)


def test_wrong_pins_lock_the_family_for_everyone():
    made = family()
    for _ in range(5):
        wrong = client.post("/api/family/signin", json={"family": made["family"], "pin": "000001"})
        assert wrong.status_code == 401
    right = client.post("/api/family/signin", json={"family": made["family"], "pin": "482913"})
    assert right.status_code == 429                        # even the right PIN waits 15 minutes


def test_one_address_cannot_keep_guessing_across_families():
    for _ in range(20):
        client.post("/api/family/signin", json={"family": "ABCD-EFGH", "pin": "000001"})
    assert client.post("/api/family/signin", json={"family": "ABCD-EFGH", "pin": "000001"}).status_code == 429


def test_creating_needs_the_access_code_when_one_is_set(monkeypatch):
    monkeypatch.setattr(guard, "access_code", lambda: "secret-code")
    assert client.post("/api/family", json={"pin": "482913"}).status_code == 403
    ok = client.post("/api/family", json={"pin": "482913"}, headers={"x-access-code": "secret-code"})
    assert ok.status_code == 200


def test_saved_sessions_drop_raw_transcripts_and_expire():
    made = family()
    assert client.post("/api/sessions", json=session(), headers=bearer(made["token"])).status_code == 200
    saved = store.get().sessions[made["family"].replace("-", "")]["s-0000001"]
    entry = saved["entries"][0]
    assert entry["answer"] == "to make food" and "heard" not in entry and "cleaned" not in entry
    assert saved["notes"] == {"text": "Did it alone after one clue.", "wispr": True}
    assert (saved["expireAt"] - saved["savedAt"]).days == 90


def test_delete_one_session_keeps_the_others_and_is_parent_only():
    made = family()
    head = bearer(made["token"])
    client.post("/api/sessions", json=session(sid="s-0000001"), headers=head)
    client.post("/api/sessions", json=session(sid="s-0000002", started="2026-12-09T10:00:00Z"), headers=head)
    link = client.post("/api/share", headers=head).json()["token"]
    assert client.delete("/api/sessions/s-0000001", headers=bearer(link)).status_code == 403
    assert client.delete("/api/sessions/bad id!", headers=head).status_code == 422
    assert client.delete("/api/sessions/s-0000001", headers=head).json() == {"deleted": 1}
    left = client.get("/api/sessions", headers=head).json()["sessions"]
    assert [s["id"] for s in left] == ["s-0000002"]
    assert client.delete("/api/sessions/s-0000001", headers=head).status_code == 200   # already gone: still fine


def test_educator_link_reads_but_never_writes():
    made = family()
    client.post("/api/sessions", json=session(), headers=bearer(made["token"]))
    link = client.post("/api/share", headers=bearer(made["token"])).json()["token"]
    seen = client.get("/api/sessions", headers=bearer(link)).json()
    assert seen["kind"] == "educator" and len(seen["sessions"]) == 1
    assert seen["sessions"][0]["notes"]["text"].startswith("Did it alone")
    for method, path, body in [("post", "/api/sessions", session()), ("post", "/api/share", None),
                               ("post", "/api/suggestions/approve", {"setting": "patience", "value": 5}),
                               ("post", "/api/consent", {"given": True, "at": "x"}), ("delete", "/api/family", None)]:
        reply = client.request(method.upper(), path, json=body, headers=bearer(link))
        assert reply.status_code == 403, path


def test_educator_link_never_sees_the_family_code():
    made = family()
    link = client.post("/api/share", headers=bearer(made["token"])).json()["token"]
    for path in ("/api/sessions", "/api/family/me"):
        reply = client.get(path, headers=bearer(link)).json()
        assert made["family"] not in str(reply) and made["family"].replace("-", "") not in str(reply), path


def test_pin_tries_are_counted_before_the_pin_is_checked():
    """Five tries sent together cannot all pass the lock: each is counted first."""
    made = family()
    fid = made["family"].replace("-", "")
    db = store.get()
    verdicts = [db.reserve_pin_try(fid, 1000.0, 5, 900) for _ in range(7)]
    assert verdicts == ["ok"] * 5 + ["locked", "locked"]
    assert db.reserve_pin_try("NOSUCHID", 1000.0, 5, 900) == "unknown"


def test_a_new_link_or_stop_sharing_ends_the_old_link():
    made = family()
    first = client.post("/api/share", headers=bearer(made["token"])).json()["token"]
    second = client.post("/api/share", headers=bearer(made["token"])).json()["token"]
    assert client.get("/api/sessions", headers=bearer(first)).status_code == 401
    assert client.get("/api/sessions", headers=bearer(second)).status_code == 200
    client.delete("/api/share", headers=bearer(made["token"]))
    assert client.get("/api/sessions", headers=bearer(second)).status_code == 401


def test_approving_a_change_updates_the_childs_settings_and_keeps_a_record():
    made = family()
    reply = client.post("/api/suggestions/approve", json={"setting": "patience", "value": 6},
                        headers=bearer(made["token"]))
    assert reply.json()["settings"]["patience"] == 6
    me = client.get("/api/family/me", headers=bearer(made["token"])).json()
    assert me["settings"] == {"patience": 6, "breakAfter": 0}
    changes = client.get("/api/sessions", headers=bearer(made["token"])).json()["changes"]
    assert changes[-1]["from"] == 4 and changes[-1]["to"] == 6


@pytest.mark.parametrize("setting,value", [("patience", 30), ("patience", 1), ("breakAfter", -1),
                                           ("code", 1), ("patience", True)])
def test_only_safe_changes_can_be_approved(setting, value):
    made = family()
    reply = client.post("/api/suggestions/approve", json={"setting": setting, "value": value},
                        headers=bearer(made["token"]))
    assert reply.status_code in (400, 422)


def test_consent_is_recorded_with_its_wording_version():
    made = family()
    client.post("/api/consent", json={"given": True, "at": "2026-12-08T10:00:00Z", "lang": "hi"},
                headers=bearer(made["token"]))
    client.post("/api/consent", json={"given": False, "at": "2026-12-09T10:00:00Z"}, headers=bearer(made["token"]))
    records = store.get().list_consents(made["family"].replace("-", ""))
    assert [r["given"] for r in records] == [True, False] and records[0]["version"]


def test_deleting_the_family_erases_everything():
    made = family()
    client.post("/api/sessions", json=session(), headers=bearer(made["token"]))
    link = client.post("/api/share", headers=bearer(made["token"])).json()["token"]
    assert client.delete("/api/family", headers=bearer(made["token"])).status_code == 200
    db = store.get()
    assert not db.families and not db.sessions and not db.tokens
    assert client.get("/api/sessions", headers=bearer(link)).status_code == 401


def test_sign_out_ends_only_that_sign_in():
    made = family()
    other = client.post("/api/family/signin", json={"family": made["family"], "pin": "482913"}).json()["token"]
    client.post("/api/family/signout", headers=bearer(made["token"]))
    assert client.get("/api/family/me", headers=bearer(made["token"])).status_code == 401
    assert client.get("/api/family/me", headers=bearer(other)).status_code == 200


# Adaptive profile: deterministic, and it only suggests.

def _s(day, gaps=(), first_break=None, **entry):
    return {"startedAt": f"2026-12-0{day}T10:00:00Z", "meta": {"firstBreakMs": first_break},
            "entries": [{"answer": "x", "subject": "evs", "rung": 0, "gapsMs": list(gaps), **entry}]}


def test_long_pauses_suggest_one_more_second_of_wait():
    sessions = [_s(3, gaps=[3200, 3500, 3600]), _s(2, gaps=[3400, 3900])]
    built = adaptive.build(sessions, {"patience": 4})
    assert built["median_pause_s"] == 3.5
    assert built["suggestions"][0] | {} == {"setting": "patience", "value": 5, "current": 4,
                                           "reason": "edu.whyWait", "params": {"pause": 3.6, "wait": 4}}


def test_short_pauses_or_too_few_suggest_nothing():
    assert adaptive.build([_s(1, gaps=[800, 900, 1000, 1100, 1200])], {"patience": 4})["suggestions"] == []
    assert adaptive.build([_s(1, gaps=[3900, 3900])], {"patience": 4})["suggestions"] == []


def test_regular_breaks_suggest_a_reminder_a_minute_earlier():
    sessions = [_s(3, first_break=12.5 * 60_000), _s(2, first_break=11.2 * 60_000), _s(1)]
    built = adaptive.build(sessions, {})
    assert built["first_break_min"] == 11.8
    assert built["suggestions"] == [{"setting": "breakAfter", "value": 10, "current": 0,
                                     "reason": "edu.whyBreak", "params": {"minute": 11, "remind": 10}}]
    assert adaptive.build(sessions, {"breakAfter": 10})["suggestions"] == []   # already set


def test_trend_reads_oldest_first_with_plain_support_levels():
    sessions = [_s(3), _s(2, rung=2), _s(1, prompted=True)]
    trend = adaptive.build(sessions, {})["trend"]
    assert [t["date"] for t in trend] == ["2026-12-01", "2026-12-02", "2026-12-03"]
    assert [t["prompted"] for t in trend] == [1, 0, 0] and trend[1]["withHint"] == 1


# One daily AI cap for every instance.

def test_instances_share_one_daily_ai_cap(monkeypatch):
    monkeypatch.setattr(guard, "DAILY_AI_CALLS", 25)
    shared = store.get()
    used = 0
    for _ in range(3):                                     # three instances in turn
        guard._day.update(date="", count=0)
        guard._block.update(date="", left=0, shared_out=False)
        while guard.spend():
            used += 1
            if used > 100:
                break
    assert used == 25 and sum(shared.ai.values()) == 25


def test_shared_cap_outage_falls_back_to_the_instance_cap():
    class Down(store.MemoryStore):
        def claim_ai(self, *_):
            raise RuntimeError("firestore unreachable")
    store.reset(Down())
    guard._day.update(date="", count=0)
    guard._block.update(date="", left=0, shared_out=False)
    assert guard.spend() and guard.spend()


# Neon review of slice 6 (A1-A3).

def test_delete_all_progress_clears_the_account_copy_but_keeps_the_family():
    made = family()
    client.post("/api/sessions", json=session(), headers=bearer(made["token"]))
    reply = client.delete("/api/sessions", headers=bearer(made["token"]))
    assert reply.json() == {"deleted": 1}
    assert client.get("/api/sessions", headers=bearer(made["token"])).json()["sessions"] == []
    assert client.get("/api/family/me", headers=bearer(made["token"])).status_code == 200
    link = client.post("/api/share", headers=bearer(made["token"])).json()["token"]
    assert client.delete("/api/sessions", headers=bearer(link)).status_code == 403


def test_consent_record_keeps_only_known_scopes():
    made = family()
    client.post("/api/consent", json={"given": True, "at": "2026-12-08T10:00:00Z",
                                      "scope": {"voiceHints": True, "olderWispr": False, "marketing": True}},
                headers=bearer(made["token"]))
    record = store.get().list_consents(made["family"].replace("-", ""))[0]
    assert record["scope"] == {"voiceHints": True, "olderWispr": False}


def test_a_shared_address_is_limited_per_device_not_as_one(monkeypatch):
    monkeypatch.setattr(guard, "PER_MINUTE", 3)
    monkeypatch.setattr(guard, "IP_PER_MINUTE", 10)
    guard._hits.clear()
    calls = lambda device: [client.get("/api/status", headers={"x-device": device}).status_code   # noqa: E731
                            for _ in range(3)]
    assert calls("device-aaaa-1111") == [200] * 3
    assert calls("device-bbbb-2222") == [200] * 3          # a second child at the same school
    assert client.get("/api/status", headers={"x-device": "device-aaaa-1111"}).status_code == 429
    for n in range(4):                                     # the address ceiling still holds
        client.get("/api/status", headers={"x-device": f"device-cccc-{n:04d}"})
    assert client.get("/api/status", headers={"x-device": "device-dddd-9999"}).status_code == 429
    guard._hits.clear()


def test_sign_in_stays_limited_per_address_whatever_the_device(monkeypatch):
    monkeypatch.setattr(guard, "PER_MINUTE", 2)
    guard._hits.clear()
    codes = [client.post("/api/family/signin", json={"family": "ABCD-EFGH", "pin": "000001"},
                         headers={"x-device": f"device-x-{n:05d}"}).status_code for n in range(3)]
    assert codes[-1] == 429
    guard._hits.clear()


def test_busy_school_phones_do_not_block_a_parents_sign_in(monkeypatch):
    monkeypatch.setattr(guard, "PER_MINUTE", 3)
    monkeypatch.setattr(guard, "IP_PER_MINUTE", 50)
    guard._hits.clear()
    for n in range(8):                                     # 8 phones, 2 requests each
        for _ in range(2):
            client.get("/api/status", headers={"x-device": f"school-phone-{n:04d}"})
    made_code = client.post("/api/family/signin", json={"family": "ABCD-EFGH", "pin": "000001"}).status_code
    assert made_code == 401                                # a real answer, not 429
    guard._hits.clear()


def test_family_me_reports_the_latest_voice_consent():
    token = family()["token"]
    assert client.get("/api/family/me", headers=bearer(token)).json()["consent"] is None
    body = {"given": True, "at": "2026-12-12T05:47:31Z", "lang": "en", "scope": {"voiceHints": True}}
    assert client.post("/api/consent", json=body, headers=bearer(token)).status_code == 200
    me = client.get("/api/family/me", headers=bearer(token)).json()
    assert me["consent"] == {"given": True, "at": "2026-12-12T05:47:31Z"}
    withdrawn = {**body, "given": False, "at": "2026-12-13T08:00:00Z"}
    client.post("/api/consent", json=withdrawn, headers=bearer(token))
    assert client.get("/api/family/me", headers=bearer(token)).json()["consent"]["given"] is False


def test_family_me_ignores_consent_records_that_are_not_about_voice():
    token = family()["token"]
    body = {"given": True, "at": "2026-12-12T05:47:31Z", "lang": "en", "scope": {"account": True}}
    client.post("/api/consent", json=body, headers=bearer(token))
    assert client.get("/api/family/me", headers=bearer(token)).json()["consent"] is None
