// WCAG AA for every theme and register in src/styles/tokens.css (CLAUDE.md 2.2).
// Same pairs as tools/contrast_check.py (r3/ui), applied to each theme. Exit 1 on any failure.
import { themes, ratio } from "./css_tokens.mjs";

const TEXT = [["ink","bg"],["ink","surface"],["ink","sunk"],["ink-soft","bg"],["ink-soft","surface"],["ink-soft","sunk"],
  ["action","bg"],["action","surface"],["on-action","action"],["on-action","action-deep"],["action","action-soft"],
  ["done-ink","done-bg"],["now-ink","now-bg"],["ink","now-bg"],["caution-ink","surface"],["caution-ink","bg"],["ink","action-soft"],
  ["ink","note-bg"],["done-ink","surface"],
  // r5 roles
  ["ink","paper-2"],["ink-soft","paper-2"],["ink","tray"],["ink-soft","tray"],["ink","recess"],["ink-soft","recess"],
  ["ink","doubt-bg"],["ink-soft","doubt-bg"],["ink","wispr-line"],["ink","gloss"],["ink-soft","gloss"],["action-deep","gloss"],
  ["action-deep","bg"],["now-ink","bg"],["done-ink","bg"],
  // r5 notebook page: text that sits on the page can cross a ruled line
  ["ink","page-rule"],["ink-soft","page-rule"],["action-deep","page-rule"],["now-ink","page-rule"],["done-ink","page-rule"]];
const UI = [["line-strong","bg"],["line-strong","surface"],["focus","bg"],["focus","surface"],["action","bg"],["now-line","now-bg"],
  ["doubt-line","doubt-bg"],["doubt-line","bg"],["doubt-line","surface"],["now-line","surface"],["done-ink","surface"]];

let bad = 0, n = 0;
for (const [name, tok] of Object.entries(themes())) {
  for (const [pairs, need, kind] of [[TEXT, 4.5, "text"], [UI, 3.0, "ui"]]) {
    for (const [a, b] of pairs) {
      if (!tok[a] || !tok[b]) { console.log(`FAIL ${name} missing --${!tok[a] ? a : b}`); bad++; continue; }
      const r = ratio(tok[a], tok[b]); n++;
      if (r < need) { bad++; console.log(`FAIL ${name.padEnd(14)} ${kind} ${a} on ${b} ${r.toFixed(2)}:1 (need ${need})`); }
    }
  }
}
console.log(`${n - bad}/${n} pairs pass AA across ${Object.keys(themes()).join(", ")}`);
process.exit(bad ? 1 : 0);
