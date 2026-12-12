// No red "wrong" state (CLAUDE.md 3.2): no hex in tokens.css with hue 345°–15° and saturation > 25%,
// except --caution-ink (parent delete actions only), which must never be referenced under src/learner, src/child or src/styles/child.css.
import fs from "node:fs";
import path from "node:path";
import { root, tokensPath, hsl } from "./css_tokens.mjs";

const ALLOWED = new Set(["caution-ink"]);
const css = fs.readFileSync(tokensPath, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
let bad = 0;
for (const [, name, hex] of css.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})\b/g)) {
  const { h, s } = hsl(hex.toLowerCase());
  if ((h >= 345 || h <= 15) && s > 0.25 && !ALLOWED.has(name)) { bad++; console.log(`FAIL red hue --${name} ${hex} (h ${h.toFixed(0)}°, s ${(s * 100).toFixed(0)}%)`); }
}
const learnerDirs = ["src/learner", "src/child", "src/styles/child.css"].map((d) => path.join(root, d));
const walk = (d) => (!fs.existsSync(d) ? [] : fs.statSync(d).isFile() ? [d] : fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)])));
for (const f of learnerDirs.flatMap(walk)) {
  if (/caution-ink|\bcaution\b/.test(fs.readFileSync(f, "utf8"))) { bad++; console.log(`FAIL caution colour used on the learner side: ${path.relative(root, f)}`); }
}
console.log(bad ? `${bad} problem(s)` : "tokens: no red hues outside --caution-ink; learner code never uses caution");
process.exit(bad ? 1 : 0);
