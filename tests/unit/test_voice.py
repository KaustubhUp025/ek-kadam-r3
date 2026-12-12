import json
import re
import sys
from pathlib import Path

from fastapi.testclient import TestClient

from app.main import app

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
import make_audio  # noqa: E402

AUDIO = ROOT / "web" / "static" / "audio"
MANIFEST = json.loads((AUDIO / "manifest.json").read_text(encoding="utf-8"))


def test_every_spoken_line_has_a_committed_clip():
    missing = [(who, text) for who, text in make_audio.lines()
               if not (AUDIO / MANIFEST[who].get(text, "missing")).is_file()]
    assert not missing


def test_fixed_messages_match_the_screens():
    scripts = "".join((ROOT / "web" / "static" / "js" / name).read_text(encoding="utf-8")
                      for name in ("turn.js", "judge.js", "i18n.js"))
    assert not [text for text in make_audio.FIXED + make_audio.FIXED_HI if text not in scripts]


def test_react_only_messages_match_the_react_strings():
    strings = "".join((ROOT / "web" / "frontend" / "src" / "i18n" / name).read_text(encoding="utf-8")
                      for name in ("en.ts", "hi.ts"))
    assert not [text for text in make_audio.FIXED_R4 if f'"{text}"' not in strings]


def test_clips_are_served_as_audio():
    name = next(iter(MANIFEST["app"].values()))
    reply = TestClient(app).get(f"/static/audio/{name}")
    assert reply.status_code == 200 and reply.headers["content-type"] == "audio/mpeg"


def test_every_example_button_has_a_child_voice():
    script = (ROOT / "web" / "static" / "js" / "judge.js").read_text(encoding="utf-8")
    block = script[script.index("const SCENARIOS"):script.index("// In the engine")]
    heard = re.findall(r'heard: "([^"]+)"', block)
    assert len(heard) == 7 and not [line for line in heard if line not in MANIFEST["child"]]


def test_every_parent_clip_is_a_16plus_idea_on_the_screen():
    """The "parent" clips read the 16+ samples: their next-step cards, and their ideas, each an idea as fixtures.ts has it, alone or followed
    by its example, EN and HI, and they are exactly the lines the idea cards speak."""
    source = (ROOT / "web" / "frontend" / "src" / "data" / "fixtures.ts").read_text(encoding="utf-8")
    shown = set(re.findall(r'"([^"\\]*)"', source))
    def on_screen(text):
        return text in shown or any(text == f"{idea} {example}" for idea in shown
                                    for example in shown if example and text.startswith(idea + " "))
    parent = MANIFEST["parent"]
    said = make_audio.sample_ideas() + make_audio.sample_cards()   # idea cards and next-step cards
    assert set(parent) == set(said) and len(parent) == len(set(said))
    assert not [text for text in make_audio.sample_ideas() if not on_screen(text)]
    assert any(re.search("[\u0900-\u097f]", text) for text in parent)
    assert any(not re.search("[\u0900-\u097f]", text) for text in parent)
