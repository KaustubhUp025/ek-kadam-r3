"""Client for the private GPU service. Every call may fail; callers fall back to rules."""
from __future__ import annotations

import base64
import logging
import os
import time

import httpx

log = logging.getLogger("brain")
TURN_TIMEOUT = float(os.getenv("BRAIN_TURN_TIMEOUT", "6"))
COMPILE_TIMEOUT = 180.0
_token = {"value": "", "expires": 0.0}


def _url() -> str:
    return os.getenv("BRAIN_URL", "").rstrip("/")


def _auth_headers() -> dict:
    """Cloud Run service-to-service identity token. Empty outside Google Cloud."""
    if not _url().startswith("https://"):
        return {}
    if time.time() >= _token["expires"]:
        try:
            response = httpx.get(
                "http://metadata.google.internal/computeMetadata/v1/instance/"
                "service-accounts/default/identity",
                params={"audience": _url()}, headers={"Metadata-Flavor": "Google"}, timeout=3)
            response.raise_for_status()
            _token.update(value=response.text, expires=time.time() + 3000)
        except httpx.HTTPError as error:
            log.warning("no identity token: %s", error)
            return {}
    return {"Authorization": f"Bearer {_token['value']}"}


def _post(path: str, payload: dict, timeout: float) -> dict | None:
    try:
        response = httpx.post(_url() + path, json=payload, headers=_auth_headers(), timeout=timeout)
        response.raise_for_status()
        return response.json()
    except (httpx.HTTPError, ValueError) as error:
        log.warning("brain %s failed: %s", path, error)
        return None


_health = {"ready": False, "until": 0.0}


def health(timeout: float = 4.0) -> bool:
    """Cached so that page polling cannot keep hitting the GPU service."""
    if time.time() >= _health["until"]:
        _health.update(ready=_probe(timeout), until=time.time() + 10)
    return _health["ready"]


def _probe(timeout: float) -> bool:
    try:
        response = httpx.get(_url() + "/health", headers=_auth_headers(), timeout=timeout)
        return response.status_code == 200 and bool(response.json().get("ready"))
    except (httpx.HTTPError, ValueError):
        return False


def transcribe(audio: bytes, hints: list[str]) -> str | None:
    data = _post("/stt", {"audio_b64": base64.b64encode(audio).decode(), "hints": hints[:30]},
                 TURN_TIMEOUT)
    return None if data is None else data.get("text", "")


def judge(card: dict, text: str) -> str | None:
    data = _post("/judge", {"question": card.get("question_literal", ""),
                            "rubric": card.get("concept_rubric", {}).get("text", ""),
                            "speech": text}, TURN_TIMEOUT)
    return None if data is None else data.get("state")


def compile_cards(text: str = "", images: list[bytes] | None = None) -> dict | None:
    """Return {"cards": [...], "transcript": [...]} or None if the service failed."""
    data = _post("/compile", {"text": text, "images_b64": [
        base64.b64encode(i).decode() for i in images or []]}, COMPILE_TIMEOUT)
    return data
