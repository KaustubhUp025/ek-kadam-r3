"""The live voice's clips on disk: one folder per family, a day at most (speak.py).

The words are the family's homework, so delete means delete: deleting a sheet, all progress or the
family clears the family's clips. Another sheet's clip is simply made again. With two server
instances, the other one's copy goes within the day; it cannot be played, because speak.py looks the
sheet up first.
This module imports nothing of ours, so accounts.py and sheets.py can clear clips without a cycle.
"""
from __future__ import annotations

import hashlib
import os
import shutil
import tempfile
import threading
import time
from pathlib import Path

CACHE_DIR = Path(os.getenv("SPEAK_CACHE_DIR", Path(tempfile.gettempdir()) / "ek-kadam-speak"))
CACHE_HOURS = 24

_timer: threading.Timer | None = None


def _folder(fid: str) -> Path:
    return CACHE_DIR / hashlib.sha256(fid.encode("utf-8")).hexdigest()[:32]   # no family code on disk


def purge() -> None:
    """Drop every clip older than a day, whoever it belongs to."""
    cutoff = time.time() - CACHE_HOURS * 3600
    for clip in CACHE_DIR.glob("*/*.wav"):
        try:
            if clip.stat().st_mtime <= cutoff:
                clip.unlink(missing_ok=True)
        except OSError:   # another request removed it first
            pass


def _purge_later() -> None:
    """The consent text says a day at most, so old clips go even when nobody asks for another."""
    global _timer
    if _timer is not None and _timer.is_alive():
        return

    def run():
        global _timer
        _timer = None
        purge()
        if any(CACHE_DIR.glob("*/*.wav")):
            _purge_later()

    _timer = threading.Timer(3600, run)
    _timer.daemon = True
    _timer.start()


def get(fid: str, key: str) -> bytes | None:
    purge()
    try:
        return (_folder(fid) / f"{key}.wav").read_bytes()
    except OSError:
        return None


def put(fid: str, key: str, audio: bytes) -> None:
    purge()
    folder = _folder(fid)
    folder.mkdir(parents=True, exist_ok=True)
    (folder / f"{key}.wav").write_bytes(audio)
    _purge_later()


def clear(fid: str) -> None:
    shutil.rmtree(_folder(fid), ignore_errors=True)
