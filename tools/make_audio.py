"""Speak the app's fixed words once with Gemini TTS and commit the clips.

    python tools/make_audio.py --project YOUR_GCP_PROJECT      (needs gcloud login and ffmpeg, and node for the 16+ ideas)
    python tools/make_audio.py --project X --dry-run          (list the new clips; no voice call)

This script speaks only fixed text that ships with the app: fixed messages, the sample cards,
the 16+ sample ideas and the judge tour. Nothing a child or parent says or types ever reaches
it. The app's live voice (POST /api/speak, Gemini's Sulafat) is separate: it reads a signed-in
family's own text at the moment they press Listen, and never makes or changes these clips.
Without a clip or the live voice, the browser's own voice is used.
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import io
import itertools
import json
import shutil
import subprocess
import sys
import tempfile
import urllib.request
import wave
from pathlib import Path

WEB = Path(__file__).resolve().parent.parent / "web"
OUT = WEB / "static" / "audio"
MODEL = "gemini-3.8-flash-tts"
VOICES = {"app": "Sulafat", "narrator": "Charon", "child": "Leda",   # child = simulated
          "parent": "Sulafat"}   # the 16+ ideas, read adult to adult

# How each voice speaks: (who is speaking, how). The model reads these as direction, not script.
# The app and narrator are calm and unhurried. The simulated child speaks the way the app is
# built for: flat even pitch, long pauses, repeated or restarted words where the line has them.
STYLE = {
    "app": ("The app's voice: a patient teacher sitting beside a young autistic child.",
            "Slow, soft and calm. Warm and low. A gentle pause between sentences. "
            "Never excited, never rushed."),
    "narrator": ("A calm narrator showing a homework app to visitors.",
                 "Calm, warm and unhurried. A short pause between sentences."),
    "child": ("A seven-year-old autistic Indian child doing homework, speaking Hinglish.",
              "Small, young, high voice. Flat, even pitch with little rise and fall. Slow, with "
              "long silent pauses at each ellipsis. Where a word is repeated or cut short, say it "
              "exactly as written, once. Matter-of-fact: not sad, not acted, not exaggerated."),
    "parent": ("A calm study partner reading a short idea aloud to a learner aged 16 or over.",
               "Adult to adult: unhurried, warm and plain. A short pause between sentences. "
               "Not teacherly, not excited, never talking down."),
}
CHILD_PITCH = 1.15   # raise the simulated child's voice a little; tempo is kept
TRIES = 4
CALLS = 0   # real requests made this run, retries included

# Fixed messages, word for word as the screens show them (a test checks this).
FIXED = [
    "I will not say the answer. Look at the coloured words.",
    "Read the question once more, slowly.",
    "I heard you say the question. Now tell me your answer, or tap a picture.",
    "I heard you say the question. Now tell me your answer.",
    "That's okay. Tap a picture, or take a break.",
    "That's okay. You can take a break.",
    "You can keep talking. I am waiting.",
    "Break time. There is no hurry.",
    "You can take a break if you like.",
    "Your answer is saved.",
    "Okay. Start again.",
]
# The same lines in Hindi (web/static/js/i18n.js), spoken when the parent picks हिन्दी.
FIXED_HI = [
    "जवाब ख़ुद ढूँढना है। रंगीन शब्दों को देखिए।",
    "सवाल एक बार फिर धीरे-धीरे पढ़िए।",
    "आपने सवाल बोला। अब अपना जवाब बोलिए, या किसी तस्वीर पर टैप कीजिए।",
    "आपने सवाल बोला। अब अपना जवाब बोलिए।",
    "कोई बात नहीं। किसी तस्वीर पर टैप कीजिए, या ब्रेक लीजिए।",
    "कोई बात नहीं। अभी ब्रेक ले लीजिए।",
    "ब्रेक का समय। कोई जल्दी नहीं है।",
    "चाहें तो आप ब्रेक ले सकते हैं।",
    "आपका जवाब सेव हो गया।",
    "ठीक है। फिर से शुरू कीजिए।",
]
# Lines only the React app (r4) speaks, word for word as web/frontend/src/i18n/{en,hi}.ts has them.
# Turn ending (S-A, 10 Dec): said after an answer is captured. "Saved", never "correct".
FIXED_R4 = [
    "Got it. I saved your answer.",
    "ठीक है। आपका जवाब सेव हो गया।",
    "Two pictures are left. Which one fits?",
    "अब दो तस्वीरें बची हैं। कौन-सी ठीक बैठती है?",
]


FRONTEND = WEB / "frontend" / "src"
# Read the 16+ sample sheets with node from the files the screen uses (fixtures.ts, ideaSpeech.ts),
# so each recorded line is exactly what "Listen" on an idea card plays, with and without its example.
_IDEAS_JS = """
const [f, s] = await Promise.all([import(process.argv[1]), import(process.argv[2])]);
const out = [];
for (const lang of ["en", "hi"]) for (const sheet of [f.rbiSheet(lang), f.kinematicsSheet(lang)])
  for (const link of sheet.links) for (const example of [false, true]) out.push(s.ideaSpeech(link, example));
process.stdout.write(JSON.stringify({ voice: s.IDEA_VOICE, lines: out }));
"""


def sample_ideas() -> list[str]:
    """Every line the 16+ sample idea cards speak, EN and HI."""
    node = shutil.which("node") or "node"
    found = json.loads(subprocess.run(
        [node, "--no-warnings", "--input-type=module", "-e", _IDEAS_JS,
         (FRONTEND / "data" / "fixtures.ts").as_uri(), (FRONTEND / "study" / "ideaSpeech.ts").as_uri()],
        capture_output=True, check=True, encoding="utf-8").stdout)
    assert found["voice"] == "parent", found["voice"]
    return list(dict.fromkeys(found["lines"]))


_CARDS_JS = """
const f = await import(process.argv[1]);
const out = [];
for (const lang of ["en", "hi"]) for (const sheet of [f.rbiSheet(lang), f.kinematicsSheet(lang)])
  for (const link of sheet.links) out.push({ lang, link });
process.stdout.write(JSON.stringify(out));
"""


def sample_cards() -> list[str]:
    """Every next-step card the 16+ samples can show, as "Listen" reads it. The lines come from the server's
    copy of them (app/link_ai.py, tested against the screen's); the picking follows data/answers.ts."""
    sys.path.insert(0, str(WEB))
    from app.link_ai import card_lines

    node = shutil.which("node") or "node"
    found = json.loads(subprocess.run(
        [node, "--no-warnings", "--input-type=module", "-e", _CARDS_JS, (FRONTEND / "data" / "fixtures.ts").as_uri()],
        capture_output=True, check=True, encoding="utf-8").stdout)
    said = []
    for row in found:
        link, lang = row["link"], row["lang"]
        slots = link["expected_slots"]
        required = [s for s in slots if s.get("required", True)]
        for size in range(len(required) + 1):
            for covered in itertools.combinations(required, size):
                missing = [s for s in required if s not in covered]
                first = missing[0] if missing else {}
                fill = {"matched_labels": [s["label"] for s in covered if s.get("label")],
                        "hint": first.get("hint") or ((link.get("clues") or [""])[0] if missing else ""),
                        "starter": first.get("starter", ""), "fact": link.get("quick_fact", "")}
                intents = ["COMPLETE"] if not missing else ["PARTIAL"] if covered else [
                    "DONT_KNOW", "QUESTION", "OFF_TOPIC", "PARTIAL"]
                said += [" ".join(card_lines(intent, link["label"], fill, lang)) for intent in intents]
    return list(dict.fromkeys(said))


def drift_line(question: str) -> str:
    return f"Let's come back to: {question}"


def drift_line_hi(question: str) -> str:
    return f"चलिए, इस सवाल पर वापस आते हैं: {question}"


def lines() -> list[tuple[str, str]]:
    """Every (speaker, text) pair the app can play."""
    wanted = [("app", text) for text in FIXED + FIXED_HI + FIXED_R4]
    for path in sorted((WEB / "samples").glob("*.json")):
        for card in json.loads(path.read_text(encoding="utf-8"))["cards"]:
            question = card["question_literal"]
            wanted += [("app", question), ("app", drift_line(question)), ("app", drift_line_hi(question))]
            example = card["scaffolding_ladder"]["rung_2_similar_example"]
            if example:
                wanted.append(("app", example))
            stem = card["scaffolding_ladder"].get("rung_3_cloze_stem")
            if stem:   # as the app and speak.py read it: the blank is a pause
                wanted.append(("app", stem.replace("___", "...")))
    tour = json.loads((WEB / "static" / "tour.json").read_text(encoding="utf-8"))
    wanted += [("narrator", tour["intro"]), ("narrator", tour["outro"])]
    wanted += [("child", text) for text in tour["extra_child_lines"]]
    for moment in tour["moments"]:
        wanted += [("narrator", moment["before"]), ("narrator", moment["after"]),
                   ("child", moment["heard"])]
    wanted += [("parent", text) for text in sample_ideas() + sample_cards()]
    return list(dict.fromkeys(wanted))


def prompt(speaker: str, text: str) -> str:
    """Labelled sections: with plain "Say ...:" the model read the direction aloud."""
    profile, notes = STYLE[speaker]
    return (f"# AUDIO PROFILE\n{profile}\n\n### DIRECTOR'S NOTES\n{notes}\n"
            f"Speak only the transcript. Never read these notes aloud.\n\n#### TRANSCRIPT\n{text}")


def clip_name(speaker: str, text: str) -> str:
    key = f"{MODEL}|{VOICES[speaker]}|{prompt(speaker, text)}|{CHILD_PITCH if speaker == 'child' else 1}"
    return hashlib.sha256(key.encode()).hexdigest()[:16] + ".mp3"


def longest(speaker: str, text: str) -> float:
    """A clip much longer than this read the notes aloud or added words: make it again."""
    return 4 + len(text) * (0.22 if speaker == "child" else 0.16)


def seconds(wav: bytes) -> float:
    with wave.open(io.BytesIO(wav)) as audio:
        return audio.getnframes() / audio.getframerate()


def synthesize(project: str, token: str, speaker: str, text: str) -> bytes:
    """The first take that fits; the shortest of the tries if none does."""
    takes = []
    for _ in range(TRIES):
        wav = _synthesize(project, token, speaker, text)
        if seconds(wav) <= longest(speaker, text):
            return wav
        takes.append(wav)
    print(f"  no take within {longest(speaker, text):.0f}s, kept the shortest: {text}")
    return min(takes, key=seconds)


def _synthesize(project: str, token: str, speaker: str, text: str) -> bytes:
    global CALLS
    CALLS += 1
    url = (f"https://aiplatform.googleapis.com/v1/projects/{project}/locations/global/"
           f"publishers/google/models/{MODEL}:generateContent")
    body = {"contents": [{"role": "user", "parts": [{"text": prompt(speaker, text)}]}],
            "generationConfig": {"responseModalities": ["AUDIO"], "speechConfig": {
                "voiceConfig": {"prebuiltVoiceConfig": {"voiceName": VOICES[speaker]}}}}}
    request = urllib.request.Request(url, json.dumps(body).encode(), {
        "Authorization": f"Bearer {token}", "Content-Type": "application/json"})
    with urllib.request.urlopen(request, timeout=120) as response:
        part = json.load(response)["candidates"][0]["content"]["parts"][0]
    return base64.b64decode(part["inlineData"]["data"])


def to_mp3(wav: bytes, target: Path, pitch: float = 1.0) -> None:
    with tempfile.TemporaryDirectory() as folder:
        source = Path(folder) / "clip.wav"
        source.write_bytes(wav)
        with wave.open(io.BytesIO(wav)) as audio:
            rate = audio.getframerate()
        shift = (["-af", f"asetrate={rate * pitch:.0f},aresample={rate},atempo={1 / pitch:.4f}"]
                 if pitch != 1.0 else [])
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(source), *shift,
                        "-ac", "1", "-b:a", "48k", str(target)], check=True)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project", required=True)
    parser.add_argument("--dry-run", action="store_true",
                        help="print the clips that would be made, by speaker; no voice call")
    args = parser.parse_args()
    if args.dry_run:
        new = [(speaker, text) for speaker, text in lines() if not (OUT / clip_name(speaker, text)).exists()]
        for speaker, text in new:
            print(f"{speaker:9} {text}")
        counts = {speaker: sum(1 for who, _ in new if who == speaker) for speaker in VOICES}
        print(f"{len(new)} new clips: {counts}")
        return
    gcloud = shutil.which("gcloud") or "gcloud"
    token = subprocess.run([gcloud, "auth", "print-access-token"], capture_output=True,
                           text=True, check=True).stdout.strip()
    OUT.mkdir(parents=True, exist_ok=True)
    manifest: dict[str, dict[str, str]] = {speaker: {} for speaker in VOICES}
    for speaker, text in lines():
        name = clip_name(speaker, text)
        if not (OUT / name).exists():
            to_mp3(synthesize(args.project, token, speaker, text), OUT / name,
                   CHILD_PITCH if speaker == "child" else 1.0)
            print(f"{speaker:9} {text}")
        manifest[speaker][text] = name
    used = {name for clips in manifest.values() for name in clips.values()}
    for stale in OUT.glob("*.mp3"):
        if stale.name not in used:
            stale.unlink()
    (OUT / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"{len(used)} clips, {CALLS} voice requests")


if __name__ == "__main__":
    main()
