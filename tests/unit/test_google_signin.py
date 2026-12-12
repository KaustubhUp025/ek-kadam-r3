"""r5: Continue with Google. Tokens are signed here with a test RSA key and checked by
google-auth's own verifier (only the certificate download is replaced), so audience, issuer,
expiry and signature are really checked."""
import json
import time

import google.auth.crypt
import google.auth.jwt
import google.oauth2.id_token
import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient

from app import accounts, guard, store
from app.main import app

client = TestClient(app)
bearer = lambda token: {"authorization": f"Bearer {token}"}   # noqa: E731
CLIENT_ID = "1234-test.apps.googleusercontent.com"


def _keypair():
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    private = key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                serialization.NoEncryption())
    public = key.public_key().public_bytes(serialization.Encoding.PEM,
                                           serialization.PublicFormat.SubjectPublicKeyInfo)
    return google.auth.crypt.RSASigner.from_string(private, key_id="k1"), public.decode()


SIGNER, PUBLIC = _keypair()
OTHER_SIGNER, _ = _keypair()


def token(sub="111222333444555666777", aud=CLIENT_ID, iss="https://accounts.google.com",
          expires_in=600, signer=SIGNER):
    now = int(time.time())
    return google.auth.jwt.encode(signer, {
        "iss": iss, "aud": aud, "sub": sub, "iat": now - 10, "exp": now + expires_in,
        "email": "asha.parent@gmail.com", "name": "Asha Parent", "email_verified": True}).decode()


@pytest.fixture(autouse=True)
def fresh(monkeypatch):
    store.reset(store.MemoryStore())
    monkeypatch.setenv("GOOGLE_CLIENT_ID", CLIENT_ID)
    monkeypatch.setenv("GOOGLE_ID_PEPPER", "test-pepper-0123456789abcdef")
    monkeypatch.setattr(google.oauth2.id_token, "_fetch_certs", lambda request, url: {"k1": PUBLIC})
    monkeypatch.setattr(guard, "access_code", lambda: "")
    guard._events.clear()
    guard._hits.clear()
    yield
    store.reset()


def gsign(cred=None, attest=True, **extra):
    return client.post("/api/family/google", json={"credential": cred or token(), "attest": attest, **extra})


def pin_family(pin="482913"):
    return client.post("/api/family", json={"pin": pin}).json()


# ---------- Config and switches ----------

def test_config_gives_the_client_id_only_when_google_is_on(monkeypatch):
    assert client.get("/api/config").json() == {"googleClientId": CLIENT_ID}
    monkeypatch.delenv("GOOGLE_CLIENT_ID")
    assert client.get("/api/config").json() == {"googleClientId": ""}


def test_no_client_id_or_no_store_or_weak_pepper_is_404(monkeypatch):
    monkeypatch.delenv("GOOGLE_CLIENT_ID")
    assert gsign().status_code == 404
    monkeypatch.setenv("GOOGLE_CLIENT_ID", CLIENT_ID)
    monkeypatch.setenv("GOOGLE_ID_PEPPER", "short")
    assert gsign().status_code == 404
    monkeypatch.setenv("GOOGLE_ID_PEPPER", "test-pepper-0123456789abcdef")
    store.reset()
    assert gsign().status_code == 404


# ---------- The token checks ----------

@pytest.mark.parametrize("bad", [
    lambda: token(aud="someone-else.apps.googleusercontent.com"),   # wrong audience
    lambda: token(expires_in=-120),                                  # expired
    lambda: token(iss="https://evil.example.com"),                   # wrong issuer
    lambda: token(signer=OTHER_SIGNER),                              # not signed by Google's key
    lambda: "x" * 40,                                                # not a token
])
def test_unconfirmed_tokens_are_401_and_create_nothing(bad):
    reply = gsign(bad())
    assert reply.status_code == 401
    assert "asha" not in reply.text.lower()
    assert store.get().families == {} and store.get().google == {}


def test_a_first_sign_in_needs_the_attest_step():
    reply = gsign(attest=False)
    assert reply.status_code == 422 and reply.json()["detail"] == "attest_required"
    assert store.get().families == {}


def test_a_good_token_creates_a_family_and_keeps_no_google_details():
    reply = gsign(nickname="Chiku")
    assert reply.status_code == 200, reply.text
    made = reply.json()
    assert set(made) == {"family", "token", "nickname", "needs_code", "created", "google", "hasPin"}
    assert made["created"] is True and made["needs_code"] is False and made["hasPin"] is False
    assert len(made["family"]) == 9 and made["nickname"] == "Chiku"
    dump = json.dumps({"f": store.get().families, "g": store.get().google, "t": store.get().tokens,
                       "c": store.get().consents}, default=str)
    for secret in ("asha", "Asha Parent", "111222333444555666777", "test-pepper"):
        assert secret not in dump
    fid = made["family"].replace("-", "")
    assert store.get().list_consents(fid)[-1]["scope"] == {"adultOrGuardian": True}
    me = client.get("/api/family/me", headers=bearer(made["token"])).json()
    assert me["google"] is True and me["hasPin"] is False


def test_signing_in_again_opens_the_same_family_without_attest():
    first = gsign().json()
    again = gsign(attest=False).json()
    assert again["family"] == first["family"] and again["created"] is False
    assert len(store.get().families) == 1


def test_another_google_account_gets_its_own_family():
    a, b = gsign().json(), gsign(token(sub="999")).json()
    assert a["family"] != b["family"]


def test_no_access_code_on_the_google_path(monkeypatch):
    monkeypatch.setattr(guard, "access_code", lambda: "letmein")
    assert client.post("/api/family", json={"pin": "482913"}).status_code == 403   # code + PIN still needs it
    assert gsign().status_code == 200


def test_the_cap_on_new_google_families(monkeypatch):
    monkeypatch.setattr(accounts, "GOOGLE_FAMILIES_CAP", 1)
    assert gsign().status_code == 200
    assert gsign(token(sub="999")).status_code == 503
    assert gsign(attest=False).status_code == 200            # the existing one still signs in


def test_pin_sign_in_on_a_google_family_without_a_pin_is_refused_not_a_crash():
    fam = gsign().json()["family"]
    assert client.post("/api/family/signin", json={"family": fam, "pin": "482913"}).status_code == 401


# ---------- Link and unlink ----------

def test_a_pin_family_can_link_google_and_then_sign_in_with_it():
    fam = pin_family()
    assert client.post("/api/family/google/link", json={"credential": token(), "pin": "482913"},
                       headers=bearer(fam["token"])).json() == {"google": True}
    again = gsign(attest=False).json()
    assert again["family"] == fam["family"] and again["created"] is False


def test_linking_a_google_account_that_opens_another_family_is_409_never_a_merge():
    gsign()                                                    # this account opens family A
    fam = pin_family()                                          # family B
    reply = client.post("/api/family/google/link", json={"credential": token(), "pin": "482913"}, headers=bearer(fam["token"]))
    assert reply.status_code == 409
    assert len(store.get().families) == 2 and not store.get().get_family(fam["family"].replace("-", "")).get("googleKey")


def test_a_family_with_google_cannot_link_a_second_account():
    fam = pin_family()
    h = bearer(fam["token"])
    client.post("/api/family/google/link", json={"credential": token(), "pin": "482913"}, headers=h)
    assert client.post("/api/family/google/link", json={"credential": token(), "pin": "482913"}, headers=h).status_code == 200
    assert client.post("/api/family/google/link", json={"credential": token(sub="999"), "pin": "482913"}, headers=h).status_code == 409


def unlink(h, cred=None):
    return client.request("DELETE", "/api/family/google", headers=h,
                          json={"credential": cred} if cred else None)


def test_unlink_needs_a_pin_first_and_then_frees_the_account():
    made = gsign().json()
    h = bearer(made["token"])
    assert unlink(h, token()).status_code == 409
    assert client.post("/api/family/pin", json={"pin": "551934", "credential": token()},
                       headers=h).json()["hasPin"] is True
    assert unlink(h, token()).json() == {"google": False}
    assert client.post("/api/family/signin", json={"family": made["family"], "pin": "551934"}).status_code == 200
    assert gsign(attest=False).status_code == 422                # the account is free: a new family needs attest


def test_changing_a_pin_needs_the_old_one():
    fam = pin_family()
    h = bearer(fam["token"])
    assert client.post("/api/family/pin", json={"pin": "551934"}, headers=h).status_code == 403
    assert client.post("/api/family/pin", json={"pin": "551934", "old_pin": "000000"}, headers=h).status_code == 403
    assert client.post("/api/family/pin", json={"pin": "551934", "old_pin": "482913"}, headers=h).status_code == 200
    assert client.post("/api/family/pin", json={"pin": "111111", "old_pin": "551934"}, headers=h).status_code == 400


def test_deleting_the_family_deletes_the_google_key():
    made = gsign().json()
    client.delete("/api/family", headers=bearer(made["token"]))
    assert store.get().google == {}
    assert gsign(attest=False).status_code == 422


# ---------- The daily AI allowance ----------

def test_a_google_family_gets_ten_ai_compiles_a_day_and_others_none():
    made = gsign().json()
    passes = [accounts.google_ai_pass(f"Bearer {made['token']}") for _ in range(11)]
    assert passes == [True] * 10 + [False]
    assert accounts.google_ai_pass(f"Bearer {pin_family()['token']}") is False
    assert accounts.google_ai_pass(None) is False and accounts.google_ai_pass("Bearer nope" + "x" * 30) is False


def test_wrong_old_pins_lock_the_family_and_educator_links_cannot_manage_sign_in():
    fam = pin_family()
    h = bearer(fam["token"])
    codes = [client.post("/api/family/pin", json={"pin": "551934", "old_pin": "000000"}, headers=h).status_code
             for _ in range(6)]
    assert codes[:5] == [403] * 5 and codes[5] == 429
    assert client.post("/api/family/signin", json={"family": fam["family"], "pin": "482913"}).status_code == 429
    fresh_fam = pin_family("551934")
    edu = client.post("/api/share", headers=bearer(fresh_fam["token"])).json()["token"]
    for call in (lambda: client.post("/api/family/pin", json={"pin": "736251", "old_pin": "551934"}, headers=bearer(edu)),
                 lambda: client.post("/api/family/google/link", json={"credential": token()}, headers=bearer(edu)),
                 lambda: client.delete("/api/family/google", headers=bearer(edu))):
        assert call().status_code == 403


# ---------- new3 review (11 Dec): a stolen token, and resets of the quota and cap ----------

def test_a_first_pin_on_a_google_family_needs_a_fresh_matching_google_sign_in():
    made = gsign().json()
    h = bearer(made["token"])
    for body in ({"pin": "551934"}, {"pin": "551934", "credential": token(sub="999")},
                 {"pin": "551934", "credential": token(signer=OTHER_SIGNER)}):
        reply = client.post("/api/family/pin", json=body, headers=h)
        assert reply.status_code == 403 and not store.get().get_family(made["family"].replace("-", ""))["pin"]
    assert client.post("/api/family/pin", json={"pin": "551934"}, headers=h).json()["detail"] == "google_reauth"
    assert client.post("/api/family/pin", json={"pin": "551934", "credential": token()}, headers=h).status_code == 200


def test_unlink_needs_a_fresh_matching_google_sign_in():
    made = gsign().json()
    h = bearer(made["token"])
    client.post("/api/family/pin", json={"pin": "551934", "credential": token()}, headers=h)
    assert client.delete("/api/family/google", headers=h).status_code == 403
    assert unlink(h, token(sub="999")).status_code == 403
    assert store.get().get_family(made["family"].replace("-", ""))["googleKey"]
    assert unlink(h, token()).json() == {"google": False}


def test_a_first_pin_and_an_unlink_sign_out_every_other_parent_device():
    first = gsign().json()
    other = gsign(attest=False).json()["token"]
    h = bearer(first["token"])
    client.post("/api/family/pin", json={"pin": "551934", "credential": token()}, headers=h)
    assert client.get("/api/family/me", headers=bearer(other)).status_code == 401
    assert client.get("/api/family/me", headers=h).status_code == 200
    other = gsign(attest=False).json()["token"]
    unlink(h, token())
    assert client.get("/api/family/me", headers=bearer(other)).status_code == 401
    assert client.get("/api/family/me", headers=h).status_code == 200


def test_changing_an_existing_pin_still_needs_only_the_old_pin():
    made = gsign().json()
    h = bearer(made["token"])
    client.post("/api/family/pin", json={"pin": "551934", "credential": token()}, headers=h)
    assert client.post("/api/family/pin", json={"pin": "736251", "old_pin": "551934"}, headers=h).status_code == 200


def _use_up(made):
    return [accounts.google_ai_pass(f"Bearer {made['token']}") for _ in range(11)]


def test_deleting_the_family_does_not_reset_the_daily_allowance():
    first = gsign().json()
    assert _use_up(first) == [True] * 10 + [False]
    client.delete("/api/family", headers=bearer(first["token"]))
    again = gsign().json()
    assert again["created"] is True and accounts.google_ai_pass(f"Bearer {again['token']}") is False


def test_unlinking_and_linking_again_does_not_reset_the_daily_allowance():
    fam = pin_family()
    h = bearer(fam["token"])
    client.post("/api/family/google/link", json={"credential": token(), "pin": "482913"}, headers=h)
    assert _use_up(fam)[-1] is False
    unlink(h, token())
    client.post("/api/family/google/link", json={"credential": token(), "pin": "482913"}, headers=h)
    assert accounts.google_ai_pass(f"Bearer {fam['token']}") is False


def test_the_cap_counts_deleted_families_but_lets_a_known_account_back(monkeypatch):
    monkeypatch.setattr(accounts, "GOOGLE_FAMILIES_CAP", 1)
    made = gsign().json()
    client.delete("/api/family", headers=bearer(made["token"]))
    assert gsign(token(sub="999")).status_code == 503             # the deleted key still holds the slot
    assert gsign().status_code == 200                              # the same account may come back


def test_a_stolen_token_cannot_link_another_google_account_without_the_pin():
    fam = pin_family()
    h = bearer(fam["token"])
    thief = token(sub="999")
    assert client.post("/api/family/google/link", json={"credential": thief}, headers=h).status_code == 403
    codes = [client.post("/api/family/google/link", json={"credential": thief, "pin": "000000"}, headers=h).status_code
             for _ in range(5)]
    assert codes[:4] == [403] * 4 and codes[4] == 429   # the PIN-less try counted too: lockout after 5
    assert not store.get().get_family(fam["family"].replace("-", "")).get("googleKey")


def test_linking_signs_out_every_other_parent_device():
    fam = pin_family()
    other = client.post("/api/family/signin", json={"family": fam["family"], "pin": "482913"}).json()["token"]
    h = bearer(fam["token"])
    assert client.post("/api/family/google/link", json={"credential": token(), "pin": "482913"}, headers=h).status_code == 200
    assert client.get("/api/family/me", headers=bearer(other)).status_code == 401
    assert client.get("/api/family/me", headers=h).status_code == 200


def test_the_owner_can_unlink_with_the_pin_instead_of_google():
    fam = pin_family()
    h = bearer(fam["token"])
    client.post("/api/family/google/link", json={"credential": token(), "pin": "482913"}, headers=h)
    wrong = client.request("DELETE", "/api/family/google", headers=h, json={"pin": "000000"})
    assert wrong.status_code == 403
    right = client.request("DELETE", "/api/family/google", headers=h, json={"pin": "482913"})
    assert right.json() == {"google": False}
