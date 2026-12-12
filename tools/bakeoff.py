"""Bake-off: score speech paths on the synthetic voice clips (tests/voices, see make_test_voices).

    python tools/bakeoff.py reference                      # rules alone on the true words (free)
    python tools/bakeoff.py gemini --project P             # Gemini Flash-Lite transcription
    python tools/bakeoff.py whisper --brain https://...    # our own Whisper on the GPU

For each clip: transcript, word error rate against the script, whether a repeated question
survived transcription, the rules verdict (final turn), latency. Thresholds agreed with the
Gemini advisor on 8 Dec: WER < 18%, echo kept >= 85%, verdicts >= 27/30, never ANSWER_REACHED
on an echo, parent or noise clip, warm P95 < 3 s. Writes reports to ../reports/round3/.
"""
from __future__ import annotations

import argparse
import base64
import json
import os
import re
import shutil
import statistics
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "web"))
from app import engine  # noqa: E402

VOICES = ROOT / "tests" / "voices"
REPORTS = ROOT.parent / "reports" / "round3"


def words(text: str) -> list[str]:
    return re.findall(r"[\w']+", text.lower())


def wer(ref: str, hyp: str) -> float:
    r, h = words(ref), words(hyp)
    if not r:
        return 0.0 if not h else 1.0
    row = list(range(len(h) + 1))
    for i, rw in enumerate(r, 1):
        prev, row[0] = row[0], i
        for j, hw in enumerate(h, 1):
            prev, row[j] = row[j], min(row[j] + 1, row[j - 1] + 1, prev + (rw != hw))
    return row[-1] / len(r)


def echo_kept(text: str, question: str) -> bool:
    key = " ".join(words(question)[:3])
    return " ".join(words(text)).count(key) >= 2


def cards() -> dict:
    deck = json.loads((ROOT / "web" / "samples" / "class4_evs.json").read_text(encoding="utf-8"))
    return {c["card_id"]: c for c in deck["cards"]}


def gcloud(*args: str) -> str:
    exe = shutil.which("gcloud") or "gcloud"
    return subprocess.run([exe, *args], capture_output=True, text=True, check=True).stdout.strip()


def make_listener(mode: str, args):
    if mode == "reference":
        return lambda s, card: s["reference"]
    if mode == "gemini":
        os.environ.setdefault("GCP_PROJECT", args.project)
        from app import gemini_client

        def hear(s, card):
            data = (VOICES / s["webm"]).read_bytes()
            return gemini_client.transcribe(data, card.get("ncert_keywords", []), "audio/webm")
        return hear
    if mode == "whisper":
        import httpx
        token = gcloud("auth", "print-identity-token")

        def hear(s, card):
            data = (VOICES / s["webm"]).read_bytes()
            reply = httpx.post(args.brain.rstrip("/") + "/stt", timeout=60,
                               headers={"Authorization": f"Bearer {token}"},
                               json={"audio_b64": base64.b64encode(data).decode(),
                                     "hints": card.get("ncert_keywords", [])})
            reply.raise_for_status()
            return reply.json()["text"]
        return hear
    raise SystemExit(f"unknown mode {mode}")


def score(card: dict, s: dict, text: str) -> tuple[str, bool, bool]:
    """Verdict at the end of the turn (after any extra wait). Agreed with Neon (8 Dec): an answer
    said after a grown-up's prompt is kept, so a parent clip passes if it is tagged prompted."""
    result = engine.classify(card, text, [], True, grace=True)
    verdict = result["state"]
    answered = verdict == engine.ANSWER_REACHED
    if s.get("tag") == "parent" and answered and result.get("prompted"):
        return verdict + "+prompted", True, False
    return verdict, verdict in s["expect"], s["must_not_answer"] and answered


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=["reference", "gemini", "whisper"])
    parser.add_argument("--project", default="buildwithgemini-2026")
    parser.add_argument("--brain", default="")
    args = parser.parse_args()
    scenarios = json.loads((VOICES / "scenarios.json").read_text(encoding="utf-8"))
    deck = cards()
    hear = make_listener(args.mode, args)
    rows, latencies = [], []
    for s in scenarios:
        card = deck[s["card"]]
        started = time.perf_counter()
        try:
            text = hear(s, card) or ""
            error = ""
        except Exception as problem:   # one bad clip must not stop the run
            text, error = "", type(problem).__name__
        latencies.append(time.perf_counter() - started)
        verdict, ok, hard = score(card, s, text)
        rows.append({**s, "heard": text, "error": error, "verdict": verdict, "ok": ok,
                     "hard_fail": hard, "seconds": round(latencies[-1], 2),
                     "wer": round(wer(s["reference"], text), 3),
                     "echo_kept": echo_kept(text, card["question_literal"])
                     if echo_kept(s["reference"], card["question_literal"]) else None})
        print(f"{'OK ' if ok else 'BAD'}{' HARD' if hard else ''} {s['id']:22} {verdict:16} "
              f"{latencies[-1]:5.2f}s  {text[:70]}")
    speech = [r for r in rows if r["reference"] and not r["parent_line"]]
    echoes = [r for r in rows if r["echo_kept"] is not None]
    summary = {
        "mode": args.mode,
        "correct": sum(r["ok"] for r in rows), "total": len(rows),
        "hard_fails": [r["id"] for r in rows if r["hard_fail"]],
        "mean_wer": round(statistics.mean(r["wer"] for r in speech), 3),
        "echo_kept": f"{sum(r['echo_kept'] for r in echoes)}/{len(echoes)}",
        "p50_s": round(statistics.median(latencies), 2),
        "p95_s": round(sorted(latencies)[int(0.95 * (len(latencies) - 1))], 2),
        "errors": [r["id"] for r in rows if r["error"]],
    }
    if args.mode == "gemini":
        from app import gemini_client
        summary["gemini_usage"] = dict(gemini_client.usage)
    REPORTS.mkdir(parents=True, exist_ok=True)
    (REPORTS / f"bakeoff_{args.mode}.json").write_text(
        json.dumps({"summary": summary, "rows": rows}, ensure_ascii=False, indent=1),
        encoding="utf-8")
    print(json.dumps(summary, ensure_ascii=False))


if __name__ == "__main__":
    main()
