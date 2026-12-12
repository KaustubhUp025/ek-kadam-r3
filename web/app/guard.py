"""Cost and abuse limits for the public link. All state is per instance."""
from __future__ import annotations

import hmac
import os
import time
from collections import defaultdict, deque

from fastapi import HTTPException

MAX_UPLOAD = 5 * 1024 * 1024
MAX_AUDIO = 2 * 1024 * 1024
MAX_TEXT = 4000
PER_MINUTE = int(os.getenv("RATE_PER_MINUTE", "60"))          # per device (or per address with no device)
IP_PER_MINUTE = int(os.getenv("RATE_IP_PER_MINUTE", "300"))     # ceiling for one address (school, venue Wi-Fi)
DAILY_AI_CALLS = int(os.getenv("DAILY_AI_CALLS", "1500"))

MAX_JSON = 20_000
BAD_CODES_PER_HOUR = 10

_hits: dict[str, deque] = defaultdict(deque)
_bad_codes: dict[str, deque] = defaultdict(deque)
_events: dict[str, deque] = defaultdict(deque)   # "bucket|client" -> times, for limited()
_day = {"date": "", "count": 0}
_swept = {"at": 0.0}


def _sweep(now: float) -> None:
    """Forget clients with nothing recent, so a stream of new addresses cannot grow memory."""
    if now - _swept["at"] < 60:
        return
    _swept["at"] = now
    for table, window in ((_hits, 60), (_bad_codes, 3600), (_events, 3600)):
        for key in [k for k, v in table.items() if not v or now - v[-1] > window]:
            del table[key]


def ai_enabled() -> bool:
    """GPU spending is off unless an access code is set: the port may be reachable."""
    backend = bool(os.getenv("BRAIN_URL")) or bool(os.getenv("GCP_PROJECT"))
    return backend and bool(access_code()) and os.getenv("BRAIN_ENABLED", "1") == "1"


def access_code() -> str:
    return os.getenv("ACCESS_CODE", "")


def review_codes() -> list[str]:
    """Extra codes for outside reviewers (REVIEW_CODES, comma separated). Each can be withdrawn by
    redeploying without it; the main code is unaffected. Same daily AI cap as everyone."""
    return [c.strip() for c in os.getenv("REVIEW_CODES", "").split(",") if len(c.strip()) >= 12]


def _hit(key: str, most: int, now: float) -> None:
    window = _hits[key]
    while window and now - window[0] > 60:
        window.popleft()
    if len(window) >= most:
        raise HTTPException(429, "Too many requests. Please wait a minute.")
    window.append(now)


def rate_limit(client: str, device: str = "") -> None:
    """Per device when the app names one (many children may share a school's address), with a
    higher ceiling per address; per address alone for sign-in, PIN and anything without a device."""
    now = time.monotonic()
    _sweep(now)
    _hit(f"all:{client}", IP_PER_MINUTE, now)          # everything from this address
    # Its own window: other phones at the same school must not use up a parent's sign-in.
    _hit(f"dev:{client}|{device}" if device else client, PER_MINUTE, now)


def code_ok(code: str | None, client: str) -> bool:
    """Constant-time access-code check that locks out repeated guessing."""
    if not access_code():
        return True
    if not code:
        return False
    now = time.monotonic()
    failures = _bad_codes.get(client)
    while failures and now - failures[0] > 3600:
        failures.popleft()
    if failures and len(failures) >= BAD_CODES_PER_HOUR:
        raise HTTPException(429, "Too many wrong access codes. Try again later.")
    matches = [hmac.compare_digest(code.encode(), known.encode()) for known in [access_code(), *review_codes()]]
    if any(matches):   # every code is compared, so timing does not say which one matched
        return True
    _bad_codes[client].append(now)
    return False


def limited(bucket: str, client: str, most: int, window: float = 3600, count: bool = True) -> bool:
    """True if this client already used `most` tries of `bucket` in the window (then refuse).
    With count=False it only looks; call record() when the try fails."""
    now = time.monotonic()
    _sweep(now)
    seen = _events[f"{bucket}|{client}"]
    while seen and now - seen[0] > window:
        seen.popleft()
    if len(seen) >= most:
        return True
    if count:
        seen.append(now)
    return False


def record(bucket: str, client: str) -> None:
    _events[f"{bucket}|{client}"].append(time.monotonic())


# The daily cap on AI calls. With accounts on, every instance takes calls in small blocks from
# one shared count in Firestore, so the cap holds however many instances run; a block an
# instance does not use is lost at midnight, so the real total can only fall short of the cap.
BLOCK = 10
_block = {"date": "", "left": 0, "shared_out": False}


def _shared_store():
    from . import store
    return store.get()


def budget_left() -> bool:
    today = time.strftime("%Y-%m-%d")
    if _day["date"] != today:
        _day.update(date=today, count=0)
    if _block["date"] != today:
        _block.update(date=today, left=0, shared_out=False)
    if _day["count"] >= DAILY_AI_CALLS:
        return False
    return not (_shared_store() is not None and _block["shared_out"] and _block["left"] <= 0)


def ai_allowed(code: str | None, client: str) -> bool:
    """True if this request may use the AI at all. Does not count against the daily cap."""
    return ai_enabled() and code_ok(code, client) and budget_left()


def spend() -> bool:
    """Count one call to the GPU service. Call right before the call; False if none are left."""
    if not budget_left():
        return False
    shared = _shared_store()
    if shared is not None and _block["left"] <= 0:
        try:
            granted = shared.claim_ai(_block["date"], BLOCK, DAILY_AI_CALLS)
        except Exception:   # the shared count is unreachable: this instance's own cap still holds
            granted = 1
        if not granted:
            _block["shared_out"] = True
            return False
        _block["left"] = granted
    if shared is not None:
        _block["left"] -= 1
    _day["count"] += 1
    return True


def may_use_ai(code: str | None, client: str) -> bool:
    """Check and count in one step, for a request that makes exactly one GPU call."""
    return ai_allowed(code, client) and spend()


async def read_limited(upload, limit: int) -> bytes:
    data = await upload.read(limit + 1)
    if len(data) > limit:
        raise HTTPException(413, "File is too large.")
    return data
