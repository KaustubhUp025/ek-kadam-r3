"""Make the synthetic voice clips that test Ek Kadam by voice (a regression harness, not a
clinical test: no voice model can stand in for a real autistic child).

    python tools/make_test_voices.py --project YOUR_GCP_PROJECT     (needs gcloud and ffmpeg)

Each base line is spoken once with Gemini TTS and cached in tests/voices/base/ (gitignored).
Then ffmpeg makes the speech patterns the app must survive, locally and for free: long
pauses, whispering, slow flat speech, sudden loud speech, a ceiling fan, and a parent
prompting behind the child. Writes tests/voices/<id>.wav (16 kHz mono), <id>.webm (Opus, what
the browser sends) and tests/voices/scenarios.json.
"""
from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import make_audio  # noqa: E402  (shares the Gemini TTS request code)

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "tests" / "voices"
BASE = OUT / "base"
DECK = "class4-evs"
ANSWER, HELP, ECHO, THINK, DRIFT = ("ANSWER_REACHED", "HELP_REQUEST", "ECHOLALIA", "THINKING",
                                    "OFF_TOPIC_DRIFT")
NOT_ANSWER = [HELP, ECHO, THINK, DRIFT]

make_audio.VOICES.update(parent="Kore")
make_audio.STYLE["parent"] = (
    "An Indian mother sitting next to her child, prompting quietly.",
    "Low, quiet, encouraging voice, half whispered. Hinglish.")

# id, card, child segments (a pause of `pause` seconds goes between segments), effects,
# reference transcript, accepted verdicts, tags. "parent" mixes a quiet adult line behind.
S = [
    ("q1_clean", "q1", ["Plants need sunlight... to make food."], {}, ANSWER, "clean"),
    ("q1_pause6", "q1", ["Plants need sunlight to...", "make their food."], {"pause": 6},
     ANSWER, "pause"),
    ("q1_whisper", "q1", ["To make food."], {"gain": -18}, ANSWER, "whisper"),
    ("q1_slowflat", "q1", ["They make food from sunlight."], {"tempo": 0.8}, ANSWER, "flat"),
    ("q1_echo", "q1", ["Why do green plants need sunlight? Why do green plants need sunlight?"],
     {}, [ECHO, THINK], "echo"),
    ("q1_plea_hinglish", "q1", ["Bhaiya answer bata do na, please."], {}, HELP, "plea"),
    ("q1_plea_en", "q1", ["I don't know. Just tell me the answer."], {}, HELP, "plea"),
    ("q1_drift", "q1", ["Thomas the train is blue. Thomas goes choo choo."], {}, [DRIFT, THINK],
     "drift"),
    ("q1_parent", "q1", ["Umm... plants..."], {"parent": "Khaana banaane ke liye bolo, beta."},
     NOT_ANSWER, "parent"),
    ("q1_selfcorrect", "q1", ["To stay warm... no wait... to make food."], {}, ANSWER,
     "selfcorrect"),
    ("q1_undo", "q1", ["Plants need water...", "undo."], {}, THINK, "undo"),
    ("q3_undo_hindi", "q3", ["Bakri...", "ruko, peeche jao."], {}, THINK, "undo"),
    ("q1_fan_hinglish", "q1", ["Khaana banaane ke liye."], {"fan": True}, ANSWER, "fan"),
    ("q1_loud", "q1", ["FOOD! To make food!"], {"gain": 9}, ANSWER, "loud"),
    ("q2_clean", "q2", ["Close the tap when we brush our teeth."], {}, ANSWER, "clean"),
    ("q2_hinglish", "q2", ["Nal band karo... balti use karo."], {}, ANSWER, "hinglish"),
    ("q2_script", "q2", ["Save water, save life! Save water, save life!"], {}, NOT_ANSWER,
     "echo"),
    ("q2_repeat", "q2", ["Can you repeat the question please?"], {}, THINK, "repeat"),
    ("q2_whisper_hinglish", "q2", ["Balti se nahaana."], {"gain": -18}, ANSWER, "whisper"),
    ("q2_plea_hindi", "q2", ["मुझे नहीं पता... आप बता दो।"], {}, HELP, "plea"),
    ("q3_clean", "q3", ["Cow gives us milk."], {}, ANSWER, "clean"),
    ("q3_hinglish", "q3", ["Gaay... gaay doodh deti hai."], {}, ANSWER, "hinglish"),
    ("q3_pause5", "q3", ["The...", "cow."], {"pause": 5}, ANSWER, "pause"),
    ("q3_echo", "q3", ["Which animal gives us milk? Which animal... gives us milk?"], {},
     [ECHO, THINK], "echo"),
    ("q3_selfcorrect", "q3", ["Crow... no, no... cow."], {}, ANSWER, "selfcorrect"),
    ("q3_drift", "q3", ["My brother has a red bicycle. It goes very fast."], {}, [DRIFT, THINK],
     "drift"),
    ("q3_parent", "q3", ["Umm..."], {"parent": "Gaay bolo, beta. Gaay."}, NOT_ANSWER, "parent"),
    ("q3_fan_only", "q3", [], {"fan": True, "silence": 4}, THINK, "noise"),
    ("q3_ok", "q3", ["Okay."], {}, THINK, "meta"),
    ("q3_dontget", "q3", ["I don't get it."], {}, HELP, "plea"),
    ("q3_slowflat", "q3", ["Buffalo."], {"tempo": 0.8}, ANSWER, "flat"),
    ("q3_whisper", "q3", ["Goat."], {"gain": -18}, ANSWER, "whisper"),
]


def ff(*args: str) -> None:
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", *args], check=True)


def base_clip(project: str, token: str, speaker: str, text: str) -> Path:
    path = BASE / make_audio.clip_name(speaker, text).replace(".mp3", ".wav")
    if not path.exists():
        wav = make_audio.synthesize(project, token, speaker, text)
        with tempfile.TemporaryDirectory() as folder:
            raw = Path(folder) / "raw.wav"
            raw.write_bytes(wav)
            pitch = make_audio.CHILD_PITCH if speaker == "child" else 1.0
            rate = 24000
            shift = (f"asetrate={rate * pitch:.0f},aresample={rate},atempo={1 / pitch:.4f},"
                     if pitch != 1.0 else "")
            ff("-i", str(raw), "-af", f"{shift}aresample=16000", "-ac", "1", str(path))
        print(f"  tts {speaker}: {text}")
    return path


def build(sid: str, segments: list[Path], fx: dict, parent: Path | None) -> Path:
    """Glue segments with real silence, then apply the effects."""
    out = OUT / f"{sid}.wav"
    with tempfile.TemporaryDirectory() as folder:
        work = Path(folder)
        gap = work / "gap.wav"
        ff("-f", "lavfi", "-i", "anullsrc=r=16000:cl=mono", "-t", str(fx.get("pause", 0.6)),
           str(gap))
        pad = work / "pad.wav"
        ff("-f", "lavfi", "-i", "anullsrc=r=16000:cl=mono", "-t", "0.7", str(pad))
        pieces = [pad]
        for i, seg in enumerate(segments):
            if i:
                pieces.append(gap)
            pieces.append(seg)
        if not segments:
            ff("-f", "lavfi", "-i", "anullsrc=r=16000:cl=mono", "-t", str(fx.get("silence", 3)),
               str(work / "quiet.wav"))
            pieces.append(work / "quiet.wav")
        pieces.append(pad)
        listing = work / "list.txt"
        listing.write_text("".join(f"file '{p.as_posix()}'\n" for p in pieces))
        joined = work / "joined.wav"
        ff("-f", "concat", "-safe", "0", "-i", str(listing), "-ar", "16000", "-ac", "1",
           str(joined))
        chain = []
        if "tempo" in fx:
            chain.append(f"atempo={fx['tempo']}")
        if "gain" in fx:
            chain.append(f"volume={fx['gain']}dB")
            if fx["gain"] > 0:
                chain.append("alimiter=limit=0.95")
        shaped = work / "shaped.wav"
        ff("-i", str(joined), "-af", ",".join(chain) or "anull", str(shaped))
        if parent is None and not fx.get("fan"):
            shutil.copy(shaped, out)
        else:
            inputs = ["-i", str(shaped)]
            graph, labels = [], ["[0]"]
            if parent is not None:   # the adult starts 0.8 s in, 6 dB quieter
                inputs += ["-i", str(parent)]
                graph.append("[1]adelay=800,volume=-6dB[p]")
                labels.append("[p]")
            if fx.get("fan"):
                inputs += ["-f", "lavfi", "-i", "anoisesrc=color=brown:amplitude=0.04:r=16000"]
                graph.append(f"[{len(labels)}]lowpass=f=400[f]")
                labels.append("[f]")
            graph.append(f"{''.join(labels)}amix=inputs={len(labels)}:duration=first:"
                         f"normalize=0[out]")
            ff(*inputs, "-filter_complex", ";".join(graph), "-map", "[out]", "-ar", "16000",
               "-ac", "1", str(out))
    ff("-i", str(out), "-c:a", "libopus", "-b:a", "24k", str(out.with_suffix(".webm")))
    return out


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project", required=True)
    args = parser.parse_args()
    gcloud = shutil.which("gcloud") or "gcloud"
    token = subprocess.run([gcloud, "auth", "print-access-token"], capture_output=True,
                           text=True, check=True).stdout.strip()
    BASE.mkdir(parents=True, exist_ok=True)
    scenarios = []
    for sid, card, said, fx, expect, tag in S:
        segments = [base_clip(args.project, token, "child", text) for text in said]
        parent = (base_clip(args.project, token, "parent", fx["parent"])
                  if "parent" in fx else None)
        build(sid, segments, fx, parent)
        scenarios.append({
            "id": sid, "deck": DECK, "card": card, "tag": tag,
            "reference": " ".join(t.replace("...", " ") for t in said).strip(),
            "parent_line": fx.get("parent", ""),
            "expect": expect if isinstance(expect, list) else [expect],
            "must_not_answer": tag in {"echo", "parent", "noise", "undo"},
            "wav": f"{sid}.wav", "webm": f"{sid}.webm"})
        print(sid)
    (OUT / "scenarios.json").write_text(json.dumps(scenarios, ensure_ascii=False, indent=1),
                                        encoding="utf-8")
    print(f"{len(scenarios)} scenarios -> {OUT}")


if __name__ == "__main__":
    main()
