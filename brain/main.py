"""Private GPU service: Whisper for speech, Qwen 2.5 VL (via Ollama) for judging and cards.

Deployed without public access; only the web service's account may call it.
"""
from __future__ import annotations

import base64
import binascii
import json
import logging
import os
import re
import threading
import time

import httpx
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

from audio import UnsupportedAudio
from audio import decode as decode_audio
from prompts import (COMPILE_SCHEMA, COMPILE_SYSTEM, JUDGE_SCHEMA, JUDGE_SYSTEM,
                     TRANSCRIBE_SCHEMA, TRANSCRIBE_SYSTEM)

log = logging.getLogger("brain")
logging.basicConfig(level=logging.INFO)

OLLAMA = os.getenv("OLLAMA_URL", "http://127.0.0.1:11434")
MODEL = os.getenv("VL_MODEL", "qwen2.5vl:7b")   # empty: Whisper only (Round 3 image)
# Whispered or quiet speech: a lower VAD threshold keeps it; a longer silence keeps a pause
# in the middle of an answer from splitting it.
VAD = {"threshold": float(os.getenv("VAD_THRESHOLD", "0.35")),
       "min_silence_duration_ms": int(os.getenv("VAD_MIN_SILENCE_MS", "1000"))}
WHISPER_DIR = os.getenv("WHISPER_DIR", "/models/whisper")
LANGUAGE = os.getenv("WHISPER_LANGUAGE") or None   # None lets Whisper detect it
# Whole /compile request, kept below the web client's wait (brain_client.COMPILE_TIMEOUT, 180s)
# so the GPU never keeps working on a reply nobody is waiting for.
COMPILE_BUDGET = float(os.getenv("COMPILE_BUDGET", "150"))
CARD_RESERVE = 45.0   # left over for making cards after the pages are copied

app = FastAPI(title="Ek Kadam brain", docs_url=None, redoc_url=None)
state = {"whisper": None, "llm": False, "error": ""}
whisper_lock = threading.Lock()
decode_slot = threading.Semaphore(2)   # bounds peak memory


def ask(system: str, user: str, schema: dict, images: list[str] | None = None,
        timeout: float = 90, limit: int = 1500) -> str:
    """Raw model reply. `limit` caps the tokens: a model stuck repeating must not run on."""
    message = {"role": "user", "content": user}
    if images:
        message["images"] = images
    response = httpx.post(f"{OLLAMA}/api/chat", timeout=timeout, json={
        "model": MODEL, "stream": False, "format": schema, "keep_alive": -1,
        "messages": [{"role": "system", "content": system}, message],
        "options": {"temperature": 0, "num_ctx": 8192, "num_predict": limit},
    })
    response.raise_for_status()
    return response.json()["message"]["content"]


def chat(*args, **kwargs) -> dict:
    return json.loads(ask(*args, **kwargs))


def warm() -> None:
    """Load both models once, after the server is already listening."""
    try:
        from faster_whisper import WhisperModel

        started = time.time()
        state["whisper"] = WhisperModel(WHISPER_DIR, device="cuda", compute_type="int8_float16")
        log.info("whisper loaded in %.0fs", time.time() - started)
        if not MODEL:
            return
        # The first load can take minutes. Retry, so one slow start does not leave the service
        # unusable; the last failure is raised and reported.
        deadline = time.time() + 600
        while True:
            try:
                ask(JUDGE_SYSTEM, "Question: warm up\nChild said: hello", JUDGE_SCHEMA,
                    timeout=240, limit=24)
                break
            except httpx.HTTPError:
                if time.time() > deadline:
                    raise
                time.sleep(2)
        state["llm"] = True
        log.info("models ready in %.0fs", time.time() - started)
    except Exception as error:  # report through /health instead of crashing
        state["error"] = str(error)[:300]
        log.exception("model load failed")


@app.on_event("startup")
def start_loading() -> None:
    threading.Thread(target=warm, daemon=True).start()


@app.get("/health")
def health():
    needs_llm = bool(MODEL)
    return {"ready": bool(state["whisper"] and (state["llm"] or not needs_llm)),
            "judge": state["llm"], "error": state["error"]}


def decode(data: str) -> bytes:
    try:
        return base64.b64decode(data, validate=True)
    except (binascii.Error, ValueError) as error:
        raise HTTPException(400, "bad base64") from error


class Speech(BaseModel):
    audio_b64: str = Field(max_length=3_000_000)
    hints: list[str] = Field(default_factory=list, max_length=30)


@app.post("/stt")
def stt(body: Speech):
    if state["whisper"] is None:
        raise HTTPException(503, "loading")
    data = decode(body.audio_b64)
    if not decode_slot.acquire(timeout=10):
        raise HTTPException(503, "busy")
    try:
        samples = decode_audio(data)
    except UnsupportedAudio as error:
        raise HTTPException(415, str(error)) from error
    finally:
        decode_slot.release()
    words = ", ".join(h[:60] for h in body.hints if h)
    if not whisper_lock.acquire(timeout=10):
        raise HTTPException(503, "busy")
    try:
        segments, info = state["whisper"].transcribe(
            samples, language=LANGUAGE, vad_filter=True, vad_parameters=VAD,
            condition_on_previous_text=False, beam_size=3,
            initial_prompt=f"Umm, uh... school homework in Hinglish. {words}"[:400])
        text = " ".join(s.text.strip() for s in segments)
    finally:
        whisper_lock.release()
    return {"text": text, "language": info.language}


class Judge(BaseModel):
    question: str = Field(max_length=500)
    rubric: str = Field("", max_length=500)
    speech: str = Field(max_length=4000)


@app.post("/judge")
def judge(body: Judge):
    if not state["llm"]:
        raise HTTPException(503, "loading")
    user = (f"Question: {body.question}\nAn attempt means: {body.rubric}\n"
            f"Child said: {body.speech}")
    # The label comes first; the model sometimes pads the JSON with blank space after it.
    reply = ask(JUDGE_SYSTEM, user, JUDGE_SCHEMA, timeout=20, limit=24)
    found = re.search(r"THINKING|OFF_TOPIC_DRIFT|ANSWER_REACHED", reply)
    return {"state": found.group(0) if found else "THINKING"}


class Homework(BaseModel):
    text: str = Field("", max_length=4000)
    images_b64: list[str] = Field(default_factory=list, max_length=3)


@app.post("/compile")
def compile_cards(body: Homework):
    if not state["llm"]:
        raise HTTPException(503, "loading")
    for image in body.images_b64:
        if len(image) > 4_000_000:
            raise HTTPException(413, "image too large")
        decode(image)
    # Two steps for photos: copy the words first, then make cards from that copy only.
    # Making cards straight from a hard photo produced questions that were not on the page.
    deadline = time.monotonic() + COMPILE_BUDGET
    lines: list[str] = []
    for page, image in enumerate(body.images_b64):
        left = deadline - time.monotonic() - CARD_RESERVE
        if left < 10:
            log.warning("out of time: %d of %d pages copied", page, len(body.images_b64))
            break
        try:
            seen = chat(TRANSCRIBE_SYSTEM, "Copy the homework on this page.", TRANSCRIBE_SCHEMA,
                        [image], timeout=min(90.0, left))
        except (httpx.HTTPError, ValueError) as error:   # an unreadable page, not a crash
            log.warning("page not transcribed: %s", type(error).__name__)
            continue
        if seen.get("readable"):
            lines += [line.strip() for line in seen.get("lines", []) if line.strip()]
    lines = list(dict.fromkeys(lines))[:30]
    text = "\n".join(lines) if body.images_b64 else body.text
    if not text.strip():
        return {"cards": [], "transcript": []}
    try:
        made = chat(COMPILE_SYSTEM, f"Homework:\n{text[:4000]}", COMPILE_SCHEMA, limit=3500,
                    timeout=max(5.0, min(90.0, deadline - time.monotonic())))
    except (httpx.HTTPError, ValueError) as error:
        raise HTTPException(502, "could not make cards") from error
    return {"cards": made.get("cards", [])[:8], "transcript": lines}
