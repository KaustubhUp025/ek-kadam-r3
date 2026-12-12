"""WCAG contrast check for the token pairs Ek Kadam uses. Run: python tools/contrast_check.py
Text pairs need 4.5:1; control borders and focus rings need 3:1 against the page."""
import re, sys, pathlib
css = (pathlib.Path(__file__).resolve().parents[1] / "web/static/tokens.css").read_text(encoding="utf-8")
tok = dict(re.findall(r"--([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})", css))
def lum(h):
    c = [int(h[i:i+2], 16) / 255 for i in (1, 3, 5)]
    c = [x / 12.92 if x <= .04045 else ((x + .055) / 1.055) ** 2.4 for x in c]
    return .2126 * c[0] + .7152 * c[1] + .0722 * c[2]
def ratio(a, b):
    la, lb = sorted((lum(tok[a]), lum(tok[b])), reverse=True)
    return (la + .05) / (lb + .05)
TEXT = [("ink","bg"),("ink","surface"),("ink","sunk"),("ink-soft","bg"),("ink-soft","surface"),("ink-soft","sunk"),
        ("action","bg"),("action","surface"),("on-action","action"),("on-action","action-deep"),("action","action-soft"),
        ("done-ink","done-bg"),("now-ink","now-bg"),("ink","now-bg"),("caution-ink","surface"),("caution-ink","bg"),("ink","action-soft")]
UI = [("line-strong","bg"),("line-strong","surface"),("focus","bg"),("focus","surface"),("action","bg"),("now-line","now-bg")]
bad = 0
for pairs, need, kind in ((TEXT, 4.5, "text"), (UI, 3.0, "ui")):
    for a, b in pairs:
        r = ratio(a, b); ok = r >= need; bad += not ok
        print(f"{'ok  ' if ok else 'FAIL'} {kind:4} {a:>12} on {b:<12} {r:5.2f}:1 (need {need})")
sys.exit(1 if bad else 0)
