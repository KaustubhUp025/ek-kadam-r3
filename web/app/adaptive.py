"""Adaptive profile: plain counts from saved sessions, and changes an adult may approve.

No model and no learning: the same sessions always give the same profile. A suggestion only
proposes; nothing changes until a parent taps Approve.
"""
from __future__ import annotations

import math
from statistics import median

RECENT = 5            # sessions the profile looks at
MIN_GAPS = 5          # pauses needed before suggesting a longer wait
MIN_BREAKS = 2        # sessions with a break needed before suggesting a reminder
LIMITS = {"patience": (3, 8), "breakAfter": (0, 30)}    # seconds (the parent slider); minutes (0 = off)
DEFAULTS = {"patience": 4, "breakAfter": 0}


def support(entry: dict) -> str:
    """Support level in plain words, as on the session sheet (sheet.js support())."""
    if not entry.get("answer"):
        return "notFinished"
    if entry.get("prompted"):
        return "prompted"
    if entry.get("rung", 0) > 0 or entry.get("helps", 0) > 0:
        return "withHint"
    return "independent"


def _percentile(values: list[float], share: float) -> float:
    ordered = sorted(values)
    return ordered[min(len(ordered) - 1, math.floor(share * len(ordered)))]


def build(sessions: list[dict], settings: dict) -> dict:
    """sessions: newest first, as the store lists them."""
    current = {**DEFAULTS, **(settings or {})}
    recent = sessions[:RECENT]
    gaps = [g / 1000 for s in recent for e in s.get("entries", []) for g in e.get("gapsMs", [])
            if isinstance(g, (int, float)) and 0 < g < 60_000]
    breaks = [s["meta"]["firstBreakMs"] / 60_000 for s in recent
              if isinstance(s.get("meta", {}).get("firstBreakMs"), (int, float))]
    drifts = [s["meta"]["firstDriftMs"] / 60_000 for s in recent
              if isinstance(s.get("meta", {}).get("firstDriftMs"), (int, float))]
    trend = []
    for s in reversed(recent):   # oldest first, so it reads left to right
        levels = [support(e) for e in s.get("entries", [])]
        trend.append({"date": s.get("startedAt", "")[:10],
                      **{k: levels.count(k) for k in ("independent", "withHint", "prompted", "notFinished")}})
    depth: dict[str, list[int]] = {}
    for s in recent:
        for e in s.get("entries", []):
            if e.get("answer"):
                depth.setdefault(e.get("subject") or "other", []).append(int(e.get("rung", 0)))
    profile = {
        "sessions": len(sessions),
        "looked_at": len(recent),
        "median_pause_s": round(median(gaps), 1) if gaps else None,
        "pauses_counted": len(gaps),
        "first_break_min": round(median(breaks), 1) if breaks else None,
        "first_drift_min": round(median(drifts), 1) if drifts else None,
        "trend": trend,
        "clue_depth": {k: round(sum(v) / len(v), 1) for k, v in sorted(depth.items())},
        "settings": current,
    }
    profile["suggestions"] = suggest(gaps, breaks, current)
    return profile


def suggest(gaps: list[float], breaks: list[float], current: dict) -> list[dict]:
    out = []
    wait = current["patience"]
    if len(gaps) >= MIN_GAPS:
        long_pause = _percentile(gaps, 0.75)
        if long_pause >= wait - 1 and wait < LIMITS["patience"][1]:
            out.append({"setting": "patience", "value": wait + 1, "current": wait,
                        "reason": "edu.whyWait", "params": {"pause": round(long_pause, 1), "wait": wait}})
    if len(breaks) >= MIN_BREAKS:
        minute = math.floor(median(breaks))
        remind = max(3, minute - 1)
        now = current["breakAfter"]
        if minute >= 4 and (now == 0 or now > remind):
            out.append({"setting": "breakAfter", "value": remind, "current": now,
                        "reason": "edu.whyBreak", "params": {"minute": minute, "remind": remind}})
    return out


def valid_change(setting: str, value) -> bool:
    if setting not in LIMITS or isinstance(value, bool) or not isinstance(value, int):
        return False
    low, high = LIMITS[setting]
    return low <= value <= high
