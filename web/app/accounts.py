"""Light family accounts: a family code and a 6-digit PIN. No email, no password, no real name.

A parent's sign-in token can save sessions, record consent, share and approve changes.
An educator link carries a read-only token: it can look, never write.
Tokens and PINs are stored only as hashes.
"""
from __future__ import annotations

import hashlib
import hmac
import logging
import os
import re
import secrets
import time
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Header, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field

from . import adaptive as profile, guard, speak_cache, store

log = logging.getLogger("accounts")
router = APIRouter(prefix="/api")

ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"   # no 0/O or 1/I to misread
PARENT_DAYS, EDUCATOR_DAYS, SESSION_DAYS = 180, 30, 90   # sessions: one school term (Neon)
PIN_TRIES, PIN_LOCK = 5, 15 * 60                 # per family, shared by every instance
CLIENT_PIN_FAILS, CLIENT_CREATES = 20, 5         # per address, per hour
MAX_ENTRIES, MAX_SESSIONS_SHOWN = 40, 20
CONSENT_VERSION = "2026-12-08"
CONSENT_SCOPES = ("voiceHints", "olderWispr", "account", "guardian1617", "adultOrGuardian")   # what the parent agreed to, each on its own

_client = None   # set by main.py, so addresses are read the same way everywhere
_limit = None    # main.py: per-device rate limit with a per-address ceiling


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _db():
    db = store.get()
    if db is None:
        raise HTTPException(404, "Family accounts are not set up on this server.")
    return db


def _hash_pin(pin: str, salt: bytes) -> str:
    return hashlib.scrypt(pin.encode(), salt=salt, n=2 ** 14, r=8, p=1, dklen=32).hex()


def _digest(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _bearer_digest(authorization: str | None) -> str:
    return _digest((authorization or "").removeprefix("Bearer ").strip())


def _new_token(db, fid: str, kind: str, days: int) -> str:
    token = secrets.token_urlsafe(32)
    db.put_token(_digest(token), {"family": fid, "kind": kind, "createdAt": _now(),
                                  "expireAt": _now() + timedelta(days=days)})
    return token


def _family_code(raw: str) -> str:
    code = re.sub(r"[^A-Z0-9]", "", raw.upper())
    if len(code) != 8 or any(c not in ALPHABET for c in code):
        raise HTTPException(400, "A family code has 8 letters and numbers.")
    return code


def show_code(fid: str) -> str:
    return f"{fid[:4]}-{fid[4:]}"


def _who(authorization: str | None, need: str = "parent") -> tuple[str, str]:
    """(family, kind) for a bearer token; a parent token can do anything an educator's can."""
    token = (authorization or "").removeprefix("Bearer ").strip()
    if not token or len(token) > 100:
        raise HTTPException(401, "Please sign in to your family again.")
    found = _db().get_token(_digest(token))
    if not found or found["expireAt"] < _now():
        raise HTTPException(401, "This sign-in or link has ended. Ask the parent for a new one.")
    if need == "parent" and found["kind"] != "parent":
        raise HTTPException(403, "An educator link can only look, not change anything.")
    return found["family"], found["kind"]


class NewFamily(BaseModel):
    pin: str = Field(pattern=r"^\d{6}$")
    nickname: str = Field("", max_length=30)


class SignIn(BaseModel):
    family: str = Field(max_length=20)
    pin: str = Field(pattern=r"^\d{6}$")


@router.post("/family")
def create_family(body: NewFamily, request: Request, x_access_code: str | None = Header(None)):
    client = _client(request)
    guard.rate_limit(client)
    db = _db()
    if not guard.code_ok(x_access_code, client):   # while testing, only people with the code
        raise HTTPException(403, "Enter the access code first.")
    if guard.limited("create", client, CLIENT_CREATES):
        raise HTTPException(429, "Too many new families from here. Try again later.")
    if len(set(body.pin)) == 1 or body.pin in "0123456789" or body.pin in "9876543210":
        raise HTTPException(400, "Choose a PIN that is harder to guess.")
    fid = ""
    while not fid or db.get_family(fid) is not None:   # 32^8 codes: a clash is very rare
        fid = "".join(secrets.choice(ALPHABET) for _ in range(8))
    salt = secrets.token_bytes(16)
    db.put_family(fid, {"pin": _hash_pin(body.pin, salt), "salt": salt.hex(),
                        "nickname": body.nickname.strip(), "createdAt": _now(),
                        "settings": dict(profile.DEFAULTS), "failedPins": [], "lockedUntil": 0,
                        "changes": []})
    return {"family": show_code(fid), "token": _new_token(db, fid, "parent", PARENT_DAYS),
            "nickname": body.nickname.strip()}


@router.post("/family/signin")
def sign_in(body: SignIn, request: Request):
    client = _client(request)
    guard.rate_limit(client)
    db = _db()
    if guard.limited("pin", client, CLIENT_PIN_FAILS, count=False):
        raise HTTPException(429, "Too many wrong PINs from here. Try again in an hour.")
    fid = _family_code(body.family)
    verdict = db.reserve_pin_try(fid, time.time(), PIN_TRIES, PIN_LOCK)
    if verdict == "locked":
        raise HTTPException(429, "This family is locked for 15 minutes after wrong PINs.")
    family = db.get_family(fid) if verdict == "ok" else None
    if family and family.get("pin") and hmac.compare_digest(
            _hash_pin(body.pin, bytes.fromhex(family["salt"])), family["pin"]):
        db.update_family(fid, {"failedPins": [], "lockedUntil": 0})
        return {"family": show_code(fid), "token": _new_token(db, fid, "parent", PARENT_DAYS),
                "nickname": family.get("nickname", "")}
    guard.record("pin", client)
    raise HTTPException(401, "That family code and PIN do not match.")


@router.get("/family/me")
def me(request: Request, authorization: str | None = Header(None)):
    _limit(request)
    fid, kind = _who(authorization, need="educator")
    family = _db().get_family(fid) or {}
    # The parent's latest voice consent: only records that name the voice scope count (the guardian
    # declaration and any other record do not), newest by the SERVER's clock, never the client's.
    records = sorted((c for c in _db().list_consents(fid) if "voiceHints" in (c.get("scope") or {})),
                     key=lambda c: str(c.get("recordedAt", "")))
    consent = ({"given": bool(records[-1].get("given")) and bool(records[-1]["scope"].get("voiceHints")),
                "at": str(records[-1].get("at", ""))} if records else None)
    # The family code is half of a parent's sign-in: never sent to a teacher link.
    return {"family": show_code(fid) if kind == "parent" else "", "kind": kind, "nickname": family.get("nickname", ""),
            "consent": consent if kind == "parent" else None,
            "settings": {**profile.DEFAULTS, **family.get("settings", {})},
            "sharing": bool(family.get("sharing")),
            "learnerAge": family.get("learnerAge", ""), "guardianDeclared": guardian_declared(family),
            "google": bool(family.get("googleKey")), "hasPin": bool(family.get("pin"))}


# r5 (DPDP option B, 11 Dec): the 16+ learner's age band. "18" means a confirmed adult, whose
# sheets are kept until deleted; "1617" is a child under DPDP s.2(f): a parent's one-time
# declaration is needed and every sheet has the 90-day cap. A band only shapes sheets made
# after it is set: a sheet's learner_18_plus is fixed when the sheet is created.
AGE_BANDS = ("1617", "18")


def learner_18_plus(family: dict | None) -> bool:
    return (family or {}).get("learnerAge") == "18"


def guardian_declared(family: dict | None) -> bool:
    return bool(((family or {}).get("guardianDeclaration") or {}).get("given"))


def may_create_16plus(family: dict | None) -> bool:
    """A 16+ sheet needs a known band: 18+, or 16-17 with the parent's declaration."""
    band = (family or {}).get("learnerAge")
    return band == "18" or (band == "1617" and guardian_declared(family))


class AgeBand(BaseModel):
    band: str = Field(pattern=r"^(1617|18)$")


@router.post("/family/age")
def set_age(body: AgeBand, request: Request, authorization: str | None = Header(None)):
    """The parent's settings choice (ek.settings.ageBand). Applies to sheets made from now on."""
    _limit(request)
    fid, _ = _who(authorization)
    _db().update_family(fid, {"learnerAge": body.band})
    return {"learnerAge": body.band, "learner_18_plus": body.band == "18"}


class GuardianDeclaration(BaseModel):
    given: bool
    at: str = Field(max_length=40)
    lang: str = Field("en", pattern=r"^(en|hi)$")
    # True only when the parent ticked the text that says doubts go to Google's AI (user, 11 Dec).
    covers_doubts: bool = False


@router.post("/family/guardian-declaration")
def guardian_declaration(body: GuardianDeclaration, request: Request,
                         authorization: str | None = Header(None)):
    """A parent's one-time declaration for a 16-17-year-old (not per card). Kept with the
    consent records too, so a withdrawal and its time stay on file."""
    _limit(request)
    fid, _ = _who(authorization)
    db = _db()
    record = {"given": body.given, "at": body.at, "lang": body.lang, "version": CONSENT_VERSION,
              "recordedAt": _now(), "coversDoubts": body.given and body.covers_doubts}
    db.update_family(fid, {"guardianDeclaration": record})
    db.add_consent(fid, {**record, "scope": {"guardian1617": body.given}})
    return {"recorded": True, "guardianDeclared": body.given}


@router.delete("/family")
def delete_family(request: Request, authorization: str | None = Header(None)):
    """Erase the family: sessions, notes, consent records, links and the account itself."""
    _limit(request)
    fid, _ = _who(authorization)
    _db().delete_family(fid)
    speak_cache.clear(fid)
    return {"deleted": True}


@router.post("/family/signout")
def sign_out(request: Request, authorization: str | None = Header(None)):
    _limit(request)
    _who(authorization)
    _db().delete_token(_digest((authorization or "").removeprefix("Bearer ").strip()))
    return {"signedOut": True}


@router.delete("/sessions")
def delete_sessions(request: Request, authorization: str | None = Header(None)):
    """"Delete all progress": every saved session and note; the family, PIN and links stay."""
    _limit(request)
    fid, _ = _who(authorization)
    speak_cache.clear(fid)
    return {"deleted": _db().delete_sessions(fid)}


@router.delete("/sessions/{sid}")
def delete_one_session(sid: str, request: Request, authorization: str | None = Header(None)):
    """"Delete this session" on the sheet: that one session leaves the family account too (the parent only)."""
    _limit(request)
    if not re.fullmatch(r"[A-Za-z0-9-]{8,40}", sid):
        raise HTTPException(422, "bad session id")
    fid, _ = _who(authorization)
    speak_cache.clear(fid)
    _db().delete_session(fid, sid)
    return {"deleted": 1}


class Consent(BaseModel):
    given: bool
    at: str = Field(max_length=40)
    lang: str = Field("en", pattern=r"^(en|hi)$")
    scope: dict[str, bool] = Field(default_factory=dict, max_length=5)


@router.post("/consent")
def record_consent(body: Consent, request: Request, authorization: str | None = Header(None)):
    _limit(request)
    fid, _ = _who(authorization)
    _db().add_consent(fid, {"given": body.given, "at": body.at, "lang": body.lang,
                            "version": CONSENT_VERSION, "recordedAt": _now(),
                            "scope": {k: v for k, v in body.scope.items() if k in CONSENT_SCOPES}})
    return {"recorded": True}


ENTRY_TEXT = {"question": 500, "subject": 40, "answer": 1000, "how": 10}
ENTRY_COUNTS = ("pauses", "echoes", "redirects", "helps", "rung", "fillers", "selfCorrections")


def _clean_entry(raw: dict) -> dict:
    """Keep what the sheet and the profile need. Raw transcripts (heard, cleaned) stay in the browser."""
    entry = {k: str(raw.get(k) or "")[:n] for k, n in ENTRY_TEXT.items()}
    for k in ENTRY_COUNTS:
        value = raw.get(k, 0)
        entry[k] = int(value) if isinstance(value, (int, float)) and 0 <= value < 1000 else 0
    entry["prompted"] = bool(raw.get("prompted"))
    gaps = raw.get("gapsMs") if isinstance(raw.get("gapsMs"), list) else []
    entry["gapsMs"] = [int(g) for g in gaps[:50] if isinstance(g, (int, float)) and 0 < g < 60_000]
    return entry


def _ms(value) -> int | None:
    return int(value) if isinstance(value, (int, float)) and 0 <= value < 6 * 3600_000 else None


class Session(BaseModel):
    id: str = Field(pattern=r"^[A-Za-z0-9-]{8,40}$")
    startedAt: str = Field(max_length=40)
    lang: str = Field("en", pattern=r"^(en|hi)$")
    entries: list[dict] = Field(max_length=MAX_ENTRIES)
    meta: dict = Field(default_factory=dict)
    notes: dict = Field(default_factory=dict)


@router.post("/sessions")
async def save_session(body: Session, request: Request, authorization: str | None = Header(None)):
    _limit(request)
    fid, _ = await run_in_threadpool(_who, authorization)
    notes = body.notes or {}
    data = {
        "startedAt": body.startedAt, "lang": body.lang, "savedAt": _now(),
        "expireAt": _now() + timedelta(days=SESSION_DAYS),   # Firestore TTL removes it after this
        "entries": [_clean_entry(e) for e in body.entries if isinstance(e, dict)],
        "meta": {k: _ms(body.meta.get(k)) for k in ("firstBreakMs", "firstDriftMs")},
        "notes": {"text": str(notes.get("text") or "")[:2000], "wispr": bool(notes.get("wispr"))},
    }
    await run_in_threadpool(_db().put_session, fid, body.id, data)
    return {"saved": True}


def _shown(session: dict) -> dict:
    out = {k: v for k, v in session.items() if k not in ("expireAt", "savedAt")}
    return out


@router.get("/sessions")
def list_sessions(request: Request, authorization: str | None = Header(None)):
    """For the educator view (parent sign-in or educator link): sessions and the profile."""
    _limit(request)
    fid, kind = _who(authorization, need="educator")
    db = _db()
    family = db.get_family(fid) or {}
    sessions = db.list_sessions(fid, MAX_SESSIONS_SHOWN)
    settings = {**profile.DEFAULTS, **family.get("settings", {})}
    token = db.get_token(_digest((authorization or "").removeprefix("Bearer ").strip())) or {}
    ends = token.get("expireAt")
    return {"family": show_code(fid) if kind == "parent" else "", "kind": kind,
            "expires": ends.isoformat() if ends and kind == "educator" else "",
            "nickname": family.get("nickname", ""), "sessions": [_shown(s) for s in sessions], "profile": profile.build(sessions, settings),
            "changes": family.get("changes", [])[-10:]}


@router.post("/share")
def share(request: Request, authorization: str | None = Header(None)):
    """A new read-only educator link. Any earlier link stops working."""
    _limit(request)
    fid, _ = _who(authorization)
    db = _db()
    db.delete_tokens(fid, kind="educator")
    db.update_family(fid, {"sharing": True})
    return {"token": _new_token(db, fid, "educator", EDUCATOR_DAYS), "days": EDUCATOR_DAYS}


@router.delete("/share")
def stop_sharing(request: Request, authorization: str | None = Header(None)):
    _limit(request)
    fid, _ = _who(authorization)
    db = _db()
    db.delete_tokens(fid, kind="educator")
    db.update_family(fid, {"sharing": False})
    return {"sharing": False}


class Approve(BaseModel):
    setting: str = Field(max_length=20)
    value: int


@router.post("/suggestions/approve")
def approve(body: Approve, request: Request, authorization: str | None = Header(None)):
    """Only a parent's own sign-in changes the child's settings."""
    _limit(request)
    fid, _ = _who(authorization)
    if not profile.valid_change(body.setting, body.value):
        raise HTTPException(400, "That change is not allowed.")
    db = _db()
    family = db.get_family(fid) or {}
    before = {**profile.DEFAULTS, **family.get("settings", {})}.get(body.setting)
    changes = (family.get("changes", []) + [{"setting": body.setting, "from": before, "to": body.value,
                                             "at": _now().isoformat(timespec="seconds")}])[-20:]
    db.update_family(fid, {f"settings.{body.setting}": body.value, "changes": changes})
    return {"settings": {**profile.DEFAULTS, **family.get("settings", {}), body.setting: body.value}}


# ---------- Continue with Google (r5, 11 Dec; decisions in HANDOFF_r5_backend) ----------
# We keep one thing from Google: HMAC-SHA256(pepper, sub), Google's account id keyed with a
# server secret that never changes. No email, no name, no picture, no Google token is stored
# or logged. A first sign-in creates a family only after the "I am 18+ or a parent/guardian"
# step (attest). It needs no access code; AI spend is capped per family per day instead.
GOOGLE_DAILY_DOUBTS = 20         # 16+ doubts answered by AI each day, counted apart from compiles
GOOGLE_DAILY_COMPILES = 10       # AI compiles a Google family may run each day without the code
GOOGLE_FAMILIES_CAP = 100        # new Google families this deployment will create
GOOGLE_CLOCK_SKEW = 10           # seconds our clock may differ from Google's; 0 refuses fresh sign-ins
GOOGLE_ISSUERS = ("accounts.google.com", "https://accounts.google.com")


def google_client_id() -> str:
    return os.getenv("GOOGLE_CLIENT_ID", "").strip()


def _pepper() -> bytes:
    return os.getenv("GOOGLE_ID_PEPPER", "").encode()


def google_enabled() -> bool:
    """On only with a client id, a real pepper and a store: never hash without the secret."""
    return bool(google_client_id()) and len(_pepper()) >= 16 and store.get() is not None


def _verify_google(credential: str, client_id: str) -> dict | None:
    """Google's checks (signature, audience = our client id, issuer, expiry), or None.
    Only the error's type is logged: its text can carry the token."""
    from google.auth.transport import requests as transport
    from google.oauth2 import id_token
    try:
        claims = id_token.verify_oauth2_token(credential, transport.Request(), audience=client_id,
                                               clock_skew_in_seconds=GOOGLE_CLOCK_SKEW)
    except Exception as error:   # noqa: BLE001 - any failure is "not confirmed"
        log.warning("Google sign-in refused: %s", type(error).__name__)
        return None
    if claims.get("iss") not in GOOGLE_ISSUERS or not claims.get("sub"):
        return None
    return claims


def _google_key(credential: str) -> str:
    """Verify the ID token and keep only the keyed hash of its sub; every other claim is dropped here."""
    if not google_enabled():
        raise HTTPException(404, "Google sign-in is not set up on this server.")
    if len(credential) < 20:   # no real ID token is this short: answer like any token Google refuses
        raise HTTPException(401, "Google could not confirm this sign-in. Please try again.")
    claims = _verify_google(credential, google_client_id())
    if claims is None:
        raise HTTPException(401, "Google could not confirm this sign-in. Please try again.")
    return hmac.new(_pepper(), str(claims["sub"]).encode(), hashlib.sha256).hexdigest()


class GoogleSignIn(BaseModel):
    credential: str = Field(max_length=4096)   # too short is a bad sign-in (401), checked below
    attest: bool = False            # "I am 18+ or a parent/guardian" (needed to create a family)
    lang: str = Field("en", pattern=r"^(en|hi)$")
    nickname: str = Field("", max_length=30)


@router.post("/family/google")
def google_sign_in(body: GoogleSignIn, request: Request):
    """Sign in with Google; the first time (with attest) this creates the family.
    The reply has the code sign-in's shape, so ek.account works unchanged."""
    client = _client(request)
    guard.rate_limit(client)
    if not google_enabled():
        raise HTTPException(404, "Google sign-in is not set up on this server.")
    db = _db()
    key = _google_key(body.credential)
    fid = db.google_family(key)
    if fid and db.get_family(fid) is None:   # its family was deleted: the key is free again
        db.unbind_google(key)
        fid = None
    created = False
    if fid is None:
        if not body.attest:
            raise HTTPException(422, "attest_required")
        if guard.limited("create", client, CLIENT_CREATES):
            raise HTTPException(429, "Too many new families from here. Try again later.")
        if not db.google_known(key) and db.count_google() >= GOOGLE_FAMILIES_CAP:
            raise HTTPException(503, "New Google sign-ups are full for now. "
                                     "Use a family code and PIN instead.")
        fid = ""
        while not fid or db.get_family(fid) is not None:
            fid = "".join(secrets.choice(ALPHABET) for _ in range(8))
        db.put_family(fid, {"pin": "", "salt": "", "nickname": body.nickname.strip(), "createdAt": _now(),
                            "settings": dict(profile.DEFAULTS), "failedPins": [], "lockedUntil": 0,
                            "changes": [], "googleKey": key})
        owner = db.bind_google(key, fid, _now())
        if owner != fid:                  # the same account signed in twice at once: keep one
            db.delete_family(fid)
            fid = owner
        else:
            created = True
            db.add_consent(fid, {"given": True, "at": _now().isoformat(timespec="seconds"),
                                 "lang": body.lang, "version": CONSENT_VERSION, "recordedAt": _now(),
                                 "scope": {"adultOrGuardian": True}})
    family = db.get_family(fid) or {}
    return {"family": show_code(fid), "token": _new_token(db, fid, "parent", PARENT_DAYS),
            "nickname": family.get("nickname", ""), "needs_code": False, "created": created,
            "google": True, "hasPin": bool(family.get("pin"))}


def _check_pin(db, fid: str, family: dict, pin: str, message: str) -> None:
    """The family's current PIN. Wrong tries count toward the same lockout as sign-in, so a
    stolen token cannot be used to guess it."""
    if db.reserve_pin_try(fid, time.time(), PIN_TRIES, PIN_LOCK) == "locked":
        raise HTTPException(429, "This family is locked for 15 minutes after wrong PINs.")
    if not (pin and family.get("salt") and hmac.compare_digest(
            _hash_pin(pin, bytes.fromhex(family["salt"])), family["pin"])):
        raise HTTPException(403, message)
    db.update_family(fid, {"failedPins": [], "lockedUntil": 0})


class GoogleLink(BaseModel):
    credential: str = Field(max_length=4096)   # too short is a bad sign-in (401), checked below
    pin: str = Field("", max_length=6)   # the family's current PIN: a token alone cannot link


@router.post("/family/google/link")
def google_link(body: GoogleLink, request: Request, authorization: str | None = Header(None)):
    """A code + PIN family adds Google. Never merges two families (user, 11 Dec): a merge would
    move one family's sessions and consents into another, a purpose the parent never agreed to."""
    _limit(request)
    fid, _ = _who(authorization)
    if not google_enabled():
        raise HTTPException(404, "Google sign-in is not set up on this server.")
    db = _db()
    key = _google_key(body.credential)
    family = db.get_family(fid) or {}
    if family.get("googleKey") == key:
        return {"google": True}
    if family.get("googleKey"):
        raise HTTPException(409, "This family already has a Google account. Unlink it first.")
    # Security review, 11 Dec: a stolen token must not add the thief's Google account as a
    # lasting way in, so linking needs the PIN, a second factor the token does not carry.
    if family.get("pin"):
        _check_pin(db, fid, family, body.pin, "Enter the family PIN to link Google.")
    owner = db.bind_google(key, fid, _now())
    if owner != fid and db.get_family(owner) is None:   # a deleted family's leftover key
        db.unbind_google(key)
        owner = db.bind_google(key, fid, _now())
    if owner != fid:
        raise HTTPException(409, "This Google account already opens another family. Delete that "
                                 "family, or unlink Google there, first.")
    db.update_family(fid, {"googleKey": key})
    db.delete_tokens(fid, kind="parent", keep=_bearer_digest(authorization))
    return {"google": True}


def _reauth(family: dict, credential: str) -> None:
    """A fresh Google sign-in by the family's own account (new3 review, 11 Dec): a stolen
    Bearer token alone must not add a lasting way in (a first PIN) or remove Google.
    Unlink also takes the family PIN instead, so the owner can remove a wrongly linked account."""
    try:
        key = _google_key(credential) if credential else ""
    except HTTPException as error:
        if error.status_code != 401:
            raise
        key = ""    # a 401 here would read as "signed out" to the browser; this is a refusal
    if not key or not hmac.compare_digest(key, family.get("googleKey") or ""):
        raise HTTPException(403, "google_reauth")


class GoogleUnlink(BaseModel):
    credential: str = Field("", max_length=4096)
    pin: str = Field("", max_length=6)   # instead of Google: the owner can remove a wrong link


@router.delete("/family/google")
def google_unlink(request: Request, body: GoogleUnlink | None = None,
                  authorization: str | None = Header(None)):
    """Remove Google from the family. Refused until the family has a PIN (Neon, 11 Dec):
    otherwise a family made with Google alone could never sign in again. Needs a fresh
    sign-in with the linked account, and signs out every other parent device."""
    _limit(request)
    fid, _ = _who(authorization)
    db = _db()
    family = db.get_family(fid) or {}
    if not family.get("googleKey"):
        return {"google": False}
    if not family.get("pin"):
        raise HTTPException(409, "Set a PIN first, so the family can still sign in with its code.")
    body = body or GoogleUnlink()
    if body.pin:
        _check_pin(db, fid, family, body.pin, "Enter the family PIN to unlink Google.")
    else:
        _reauth(family, body.credential)
    db.unbind_google(family["googleKey"])
    db.update_family(fid, {"googleKey": None})
    db.delete_tokens(fid, kind="parent", keep=_bearer_digest(authorization))
    return {"google": False}


class SetPin(BaseModel):
    pin: str = Field(pattern=r"^\d{6}$")
    old_pin: str = Field("", max_length=6)
    credential: str = Field("", max_length=4096)   # a Google family's first PIN needs a fresh sign-in


@router.post("/family/pin")
def set_pin(body: SetPin, request: Request, authorization: str | None = Header(None)):
    """Give a Google family a PIN (the second way in), or change one with the old PIN."""
    _limit(request)
    fid, _ = _who(authorization)   # need="parent": an educator link gets 403
    db = _db()
    family = db.get_family(fid) or {}
    if family.get("pin"):
        _check_pin(db, fid, family, body.old_pin, "Enter the current PIN to change it.")
    first_google_pin = not family.get("pin") and bool(family.get("googleKey"))
    if first_google_pin:
        _reauth(family, body.credential)
    if len(set(body.pin)) == 1 or body.pin in "0123456789" or body.pin in "9876543210":
        raise HTTPException(400, "Choose a PIN that is harder to guess.")
    salt = secrets.token_bytes(16)
    db.update_family(fid, {"pin": _hash_pin(body.pin, salt), "salt": salt.hex()})
    if first_google_pin:
        db.delete_tokens(fid, kind="parent", keep=_bearer_digest(authorization))
    return {"hasPin": True, "family": show_code(fid)}


def google_doubt_pass(authorization: str | None) -> bool:
    """As google_ai_pass, for a 16+ doubt: its own count, so asking never uses up the compiles."""
    return google_ai_pass(authorization, GOOGLE_DAILY_DOUBTS, "doubtQuota")


def google_ai_pass(authorization: str | None, cap: int = GOOGLE_DAILY_COMPILES,
                   field: str = "aiQuota") -> bool:
    """A Google family may use the AI without the access code, up to `cap` times a day.
    Takes one from today's allowance; False for anyone else or when it is used up."""
    if not authorization or not google_enabled():
        return False
    try:
        fid, _ = _who(authorization)
    except HTTPException:
        return False
    db = _db()
    key = (db.get_family(fid) or {}).get("googleKey")
    if not key:
        return False
    # Counted per Google key, not per family: deleting or unlinking does not reset it.
    return db.take_quota(key, time.strftime("%Y-%m-%d"), cap, field)
