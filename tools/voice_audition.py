"""Voice audition for the demo video: the same lines in several Gemini TTS voices and styles.

    python tools/voice_audition.py --project YOUR_GCP_PROJECT
Writes reports/round3/voice_audition/*.mp3 and index.html (open it to listen and pick).
Only fixed script lines are sent; the child voice is a labelled simulation.
"""
from __future__ import annotations

import argparse
import html
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import make_audio as ma  # noqa: E402

OUT = Path(__file__).resolve().parents[2] / "reports" / "round3" / "voice_audition"

NARRATION = [
    "Ask a chatbot for homework help, and it gives the answer in two seconds. For an autistic child, that ends the learning.",
    "With Ek Kadam, a parent sets up tonight's homework by voice, in Hinglish, with Wispr Flow, and approves every clue.",
    "The child speaks. When they pause, Ek Kadam waits. When they ask for the answer, it gives one small clue instead.",
    "Ek Kadam. One small step at a time.",
]
CHILD = ["Bhaiya... answer bata do na.", "Cow... cow gives us milk."]

NARRATORS = {
    "A_warm_founder": ("Charon", "An Indian founder presenting their product to judges, speaking Indian English.",
                       "Warm, sincere and confident. Clear diction, natural pace, a small smile in the voice."),
    "B_calm_documentary": ("Sulafat", "A calm documentary narrator from India.",
                           "Slow, gentle and grounded. Soft emphasis on key words, short pauses between sentences."),
    "C_bright_pitch": ("Puck", "A bright product-launch narrator, Indian English accent.",
                       "Upbeat and crisp, energetic but never shouting. Slightly faster pace."),
}
CHILDREN = {
    "A_child_flat": ("Leda", ma.STYLE["child"][0], ma.STYLE["child"][1]),
    "B_child_soft": ("Kore", "A shy eight-year-old Indian child doing homework, speaking Hinglish.",
                     "Small, young voice, quiet and hesitant, with a short pause at each ellipsis. Not acted."),
}


def make(project: str, token: str, name: str, voice: str, profile: str, notes: str, lines: list[str], pitch=1.0):
    ma.VOICES["audition"] = voice
    ma.STYLE["audition"] = (profile, notes)
    out = []
    for i, text in enumerate(lines, 1):
        target = OUT / f"{name}_{i}.mp3"
        if not target.exists():
            ma.to_mp3(ma.synthesize(project, token, "audition", text), target, pitch)
        out.append((target.name, text))
    return out


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project", required=True)
    project = parser.parse_args().project
    OUT.mkdir(parents=True, exist_ok=True)
    token = subprocess.run("gcloud auth print-access-token", shell=True, capture_output=True,
                           text=True, check=True).stdout.strip()
    sections = []
    for name, (voice, profile, notes) in NARRATORS.items():
        sections.append((f"Narrator {name} ({voice})", make(project, token, name, voice, profile, notes, NARRATION)))
    for name, (voice, profile, notes) in CHILDREN.items():
        sections.append((f"Simulated child {name} ({voice}, pitch x{ma.CHILD_PITCH})",
                         make(project, token, name, voice, profile, notes, CHILD, ma.CHILD_PITCH)))
    body = "".join(f"<h2>{html.escape(title)}</h2>" + "".join(
        f'<p>{html.escape(text)}<br><audio controls preload="none" src="{f}"></audio></p>' for f, text in clips)
        for title, clips in sections)
    (OUT / "index.html").write_text(f"<!doctype html><meta charset=utf-8><title>Voice audition</title>"
                                    f"<body style='font:16px system-ui;max-width:760px;margin:2em auto'>"
                                    f"<h1>Ek Kadam demo: voice audition</h1>{body}</body>", encoding="utf-8")
    print(f"{sum(len(c) for _, c in sections)} clips -> {OUT / 'index.html'}")


if __name__ == "__main__":
    main()
