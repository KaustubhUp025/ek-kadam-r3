"""Measure what pii.redact_own_words still misses (made-up learner sentences, no network).

Run from the repo root:  ../ek-kadam/.venv/Scripts/python.exe tests/eval/pii_miss_eval.py
Each case is (text, names that must be hidden). An empty list means nothing should change.
"""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "web"))
from app import pii  # noqa: E402

LEAK_CASES = [
    # bare names, no introducing phrase
    ("Riya told me repo rate is a loan rate", ["Riya"]),
    ("riya told me repo rate is a loan rate", ["riya"]),
    ("I'm Asha, what is EMI", ["Asha"]),
    ("im asha what is inflation", ["asha"]),
    ("Asha here, what does lag mean", ["Asha"]),
    ("hi I am Rohan, explain GDP", ["Rohan"]),
    ("Rohan and I did not get demand", ["Rohan"]),
    ("me and Priya are stuck on velocity", ["Priya"]),
    ("Arjun bhaiya said it is easy", ["Arjun"]),
    ("my name - Asha Verma", ["Asha", "Verma"]),
    ("call me Asha", ["Asha"]),
    ("this is Asha, class 11", ["Asha"]),
    # Hinglish and Hindi
    ("main Asha hoon, GDP kya hai", ["Asha"]),
    ("mera naam Asha K. Verma hai", ["Asha", "Verma"]),
    ("Riya ne bola demand matlab need", ["Riya"]),
    ("मैं आशा हूँ, त्वरण क्या है", ["आशा"]),
    ("रिया ने बताया वेग मतलब चाल", ["रिया"]),
    ("रवि सर ने कहा वेग पढ़ो", ["रवि"]),
    ("रवि सर का मतलब क्या", ["रवि"]),
    ("मेरा नाम आशा है", ["आशा"]),
    # places and schools
    ("I go to Kendriya Vidyalaya Rohini", ["Rohini"]),
    ("I am from Sector 9 Rohini", ["Rohini"]),
    ("I study at Good Shepherd School", ["Shepherd"]),
    ("my school is Our Lady of Fatima School", ["Fatima"]),
    # numbers
    ("my roll no is 23 and my phone 98765 43210", ["43210"]),
    ("my email asha.v@example.com", ["asha.v@example.com"]),
]

KEEP_CASES = [
    "Newton told us force is mass times acceleration", "Who was Mr Nehru?", "What did Gandhi say about salt",
    "Ramanujan sir ne kya kaha", "what is repo rate", "Ohm said current depends on voltage", "RBI told banks",
    "Ashoka built pillars", "I am stuck on velocity", "I'm confused about lag", "my teacher said demand",
    "Good morning sir, explain GDP", "Our Lady is a poem title?", "न्यूटन ने बताया बल क्या है", "मेरे सर ने कहा पढ़ो",
    "I study at night", "my school is far", "India and Pakistan trade", "Priya means dear in Sanskrit?",
]


def main() -> int:
    leaks, falses = [], []
    for text, names in LEAK_CASES:
        out, _ = pii.redact_own_words(text)
        left = [n for n in names if n in out]
        if left:
            leaks.append((text, out, left))
    for text in KEEP_CASES:
        out, changed = pii.redact_own_words(text)
        if changed:
            falses.append((text, out))
    print(f"leaks: {len(leaks)}/{len(LEAK_CASES)} sentences still show a name")
    for text, out, left in leaks:
        print(f"  LEAK  {text!r} -> {out!r}  (shows {left})")
    print(f"false hides: {len(falses)}/{len(KEEP_CASES)} ordinary sentences changed")
    for text, out in falses:
        print(f"  FALSE {text!r} -> {out!r}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
