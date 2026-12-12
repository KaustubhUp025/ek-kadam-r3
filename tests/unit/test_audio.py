"""Tests for the GPU service's audio decoder. Skipped if PyAV is not installed."""
import io
import sys
import wave
from pathlib import Path

import pytest

pytest.importorskip("av")
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "brain"))

import av  # noqa: E402
import numpy as np  # noqa: E402

import audio  # noqa: E402


def wav(seconds, rate=16000):
    out = io.BytesIO()
    with wave.open(out, "wb") as f:
        f.setnchannels(1)
        f.setsampwidth(2)
        f.setframerate(rate)
        f.writeframes(b"\x10\x00" * int(seconds * rate))
    return out.getvalue()


def webm_opus(seconds):
    out = io.BytesIO()
    with av.open(out, "w", format="webm") as container:
        stream = container.add_stream("libopus", rate=48000, layout="mono")
        for i in range(int(seconds * 50)):
            frame = av.AudioFrame.from_ndarray(np.zeros((1, 960), dtype=np.int16), format="s16", layout="mono")
            frame.sample_rate, frame.pts = 48000, i * 960
            for packet in stream.encode(frame):
                container.mux(packet)
        for packet in stream.encode(None):
            container.mux(packet)
    return out.getvalue()


@pytest.mark.parametrize("data", [wav(2), webm_opus(2)])
def test_browser_formats_decode(data):
    assert 1.8 * audio.RATE < audio.decode(data).size < 2.2 * audio.RATE


@pytest.mark.parametrize("data", [wav(10), webm_opus(10)])
def test_length_is_capped(data):
    assert audio.decode(data, max_seconds=3).size == 3 * audio.RATE


@pytest.mark.parametrize("data", [
    b"#EXTM3U\nhttp://169.254.169.254/x.ts",
    b'<!--ftypjp2 --><MPD xmlns="urn:mpeg:dash:schema:mpd:2011"><BaseURL>http://x/</BaseURL></MPD>',
    b"ffconcat version 1.0\nfile /etc/passwd",
    b"",
])
def test_other_formats_are_refused(data):
    with pytest.raises(audio.UnsupportedAudio):
        audio.decode(data)


@pytest.mark.parametrize("rate", [1, 100, 4000, 384000])
def test_absurd_sample_rates_are_refused(rate):
    with pytest.raises(audio.UnsupportedAudio):
        audio.decode(wav(20000 / rate, rate=rate))
