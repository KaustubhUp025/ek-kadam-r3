"""Turn an uploaded photo or PDF into small images for the vision model."""
from __future__ import annotations

import base64
import io
import json
import subprocess
import sys
import threading
from pathlib import Path

from fastapi import HTTPException
from PIL import Image, ImageOps

MAX_SIDE = 2000   # small print in phone photos is unreadable below this
MAX_PAGES = 3
MAX_PIXELS = 25_000_000
PDF_TIMEOUT = 30
SLOT_WAIT = 2
_pdf_slot = threading.Semaphore(1)   # one render at a time keeps memory bounded


def _shrink(image: Image.Image) -> bytes:
    image = ImageOps.exif_transpose(image).convert("RGB")
    image.thumbnail((MAX_SIDE, MAX_SIDE))
    out = io.BytesIO()
    image.save(out, "JPEG", quality=88)
    return out.getvalue()


def render_pdf(data: bytes) -> list[bytes]:
    """Runs inside app.pdf_worker, never inside the web server process."""
    import fitz  # PyMuPDF

    pages = []
    with fitz.open(stream=data, filetype="pdf") as document:
        selected = list(document)[:MAX_PAGES]
        # Cheap early refusal. Each item is (xref, smask, width, height, ...).
        pixels = sum(abs(item[2] * item[3]) * (2 if item[1] else 1)
                     for page in selected for item in page.get_images(full=True))
        if pixels > MAX_PIXELS:
            raise ValueError("PDF images too large")
        for page in selected:
            scale = min(2.0, MAX_SIDE / max(page.rect.width, page.rect.height))
            pixmap = page.get_pixmap(matrix=fitz.Matrix(scale, scale), annots=False)
            pages.append(_shrink(Image.open(io.BytesIO(pixmap.tobytes("png")))))
    return pages


def _render_isolated(data: bytes) -> list[bytes]:
    # Never queue for long: waiting requests would hold the server's worker threads.
    if not _pdf_slot.acquire(timeout=SLOT_WAIT):
        raise HTTPException(503, "Another PDF is being read. Please try again in a moment.")
    try:
        done = subprocess.run(
            [sys.executable, "-m", "app.pdf_worker"], input=data, capture_output=True,
            timeout=PDF_TIMEOUT, check=True, cwd=Path(__file__).resolve().parent.parent)
    finally:
        _pdf_slot.release()
    return [base64.b64decode(page) for page in json.loads(done.stdout)]


def to_images(data: bytes) -> list[bytes]:
    try:
        if data[:5] == b"%PDF-":
            return _render_isolated(data)
        image = Image.open(io.BytesIO(data), formats=["JPEG", "PNG", "WEBP"])
        if image.width * image.height > MAX_PIXELS:   # checked before decoding
            raise ValueError("image too large")
        return [_shrink(image)]
    except HTTPException:
        raise
    except Exception as error:  # corrupt, unsupported, over a limit, or too slow
        raise HTTPException(400, "This file could not be read. Use a JPG, PNG or PDF.") from error
