"""Decode browser recordings, and nothing else, up to a fixed length.

The media library can open hundreds of formats, some of which fetch other files
or web addresses. So the format is chosen from the file signature and forced, no
nested protocol is allowed, and decoding stops at the cap instead of trimming
afterwards.
"""
from __future__ import annotations

import io

import av
import numpy as np

RATE = 16000
MAX_SECONDS = 45
MAX_FRAMES = 20_000
# Limits on what one decoded frame may claim. A 1 Hz file would otherwise be
# blown up thousands of times by resampling to 16 kHz.
SAMPLE_RATES = range(8_000, 192_001)
MAX_CHANNELS = 8
MAX_FRAME_SAMPLES = 200_000


class UnsupportedAudio(ValueError):
    pass


def container_format(data: bytes) -> str | None:
    if data[:4] == b"\x1a\x45\xdf\xa3":
        return "matroska"                       # WebM (Chrome, Edge, Firefox)
    if data[:4] == b"OggS":
        return "ogg"
    if data[:4] == b"RIFF" and data[8:12] == b"WAVE":
        return "wav"
    if data[4:8] == b"ftyp":
        return "mp4"                            # Safari
    return None


def decode(data: bytes, max_seconds: int = MAX_SECONDS) -> np.ndarray:
    """Return mono 16 kHz float32 samples, at most max_seconds long."""
    kind = container_format(data)
    if kind is None:
        raise UnsupportedAudio("unsupported audio")
    limit = max_seconds * RATE
    chunks: list[np.ndarray] = []
    total = 0
    try:
        resampler = av.AudioResampler(format="s16", layout="mono", rate=RATE)
        with av.open(io.BytesIO(data), mode="r", format=kind,
                     options={"protocol_whitelist": "pipe"}) as container:
            for count, frame in enumerate(container.decode(audio=0)):
                # Checked on every frame, since these can change part way through.
                if (frame.sample_rate not in SAMPLE_RATES or frame.samples > MAX_FRAME_SAMPLES
                        or len(frame.layout.channels) > MAX_CHANNELS):
                    raise UnsupportedAudio("unreasonable audio parameters")
                frame.pts = None
                for out in resampler.resample(frame):
                    chunks.append(out.to_ndarray().reshape(-1)[: limit - total])
                    total += chunks[-1].size
                if total >= limit or count >= MAX_FRAMES:
                    break
    except Exception as error:
        raise UnsupportedAudio("unreadable audio") from error
    if not chunks:
        return np.zeros(0, dtype=np.float32)
    return np.concatenate(chunks)[:limit].astype(np.float32) / 32768.0
