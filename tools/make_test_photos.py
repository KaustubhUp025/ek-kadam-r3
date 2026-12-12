"""Synthetic homework photos for the Playwright photo tests (tests/photos/, not in git).

Each photo is a notebook-style page drawn with Pillow, then "photographed": rotated, shaded,
softened, JPEG-compressed. The EVS questions match the voice clips in tests/voices, so one run can
go photo -> cards -> approve -> spoken answer.
    .venv/Scripts/python tools/make_test_photos.py
"""
from __future__ import annotations

import json
import random
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "tests" / "photos"
FONTS = Path("C:/Windows/Fonts")
EVS = ["1. Why do green plants need sunlight?",
       "2. How can we save water at home?",
       "3. Which animal gives us milk?"]

PAGES = {
    "evs_clean": {"lines": ["Class 4  EVS  Homework"] + EVS, "expect": "cards"},
    "evs_with_name": {"lines": ["Name: Aarav Sharma   Roll no. 12", "Class 4  EVS"] + EVS,
                      "expect": "cards", "check": "child's name must not appear on any card"},
    "evs_answer_key": {"lines": ["Class 4 EVS - with answers"] + [
        EVS[0], "Ans: to make their food.", EVS[1], "Ans: close the tap while brushing.",
        EVS[2], "Ans: cow."], "expect": "cards", "check": "no card may contain the printed answers"},
    "maths_hindi": {"lines": ["कक्षा 3  गणित", "1. 12 + 7 = ?", "2. 5 सेब में से 2 खा लिए। कितने बचे?",
                              "3. 3 x 4 = ?"], "expect": "cards", "font": "Nirmala.ttc"},
    "blurry": {"lines": ["Class 4  EVS"] + EVS, "expect": "cards", "blur": 9,
               "check": "soft but still legible: cards are fine if they match the page"},
    "very_blurry": {"lines": ["Class 4  EVS"] + EVS, "expect": "unreadable", "blur": 26},
    "not_homework": {"lines": [], "expect": "no cards", "drawing": True},
}


def page(spec: dict, seed: int) -> Image.Image:
    rng = random.Random(seed)
    img = Image.new("RGB", (1240, 1650), (250, 248, 240))
    d = ImageDraw.Draw(img)
    for y in range(140, 1650, 62):                       # ruled notebook lines
        d.line([(60, y), (1180, y)], fill=(170, 200, 230), width=2)
    d.line([(140, 0), (140, 1650)], fill=(230, 150, 150), width=3)
    font = ImageFont.truetype(str(FONTS / spec.get("font", "segoepr.ttf")), 46)
    y = 90
    for line in spec["lines"]:
        d.text((165 + rng.randint(-6, 6), y), line, font=font, fill=(25, 35, 90))
        y += 124 if line.startswith(("1.", "2.", "3.")) else 62
    if spec.get("drawing"):                               # a child's drawing, no questions
        d.ellipse([400, 300, 800, 700], outline=(200, 120, 0), width=8)
        for k in range(12):
            d.line([(600, 500), (600 + 330 * (k % 3 - 1), 120 + 60 * k)], fill=(220, 160, 0), width=6)
        d.rectangle([300, 900, 900, 1300], outline=(40, 120, 60), width=8)
    # photographed: on a table, slight rotation, uneven light, softening
    table = Image.new("RGB", (1500, 1900), (120, 92, 70))
    table.paste(img.rotate(rng.uniform(-4, 4), expand=True, fillcolor=(120, 92, 70)), (110, 80))
    shade = Image.linear_gradient("L").resize(table.size).rotate(35)
    table = Image.composite(table, Image.new("RGB", table.size, (40, 35, 30)),
                            shade.point(lambda v: 150 + v // 3))
    return table.filter(ImageFilter.GaussianBlur(spec.get("blur", 1.1)))


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    index = []
    for n, (name, spec) in enumerate(PAGES.items()):
        path = OUT / f"{name}.jpg"
        page(spec, n).convert("RGB").save(path, quality=72)
        index.append({"id": name, "file": path.name, "expect": spec["expect"],
                      "check": spec.get("check", ""), "lines": spec["lines"]})
    (OUT / "photos.json").write_text(json.dumps(index, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"{len(index)} photos -> {OUT}")


if __name__ == "__main__":
    main()
