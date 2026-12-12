// Constitution lint (CLAUDE.md 2.1, 3.1, 1.1). Scans src/ (and package.json for banned libraries).
// - no raw colours (hex, rgb(), hsl()) outside src/styles/tokens.css
// - no @keyframes, animation:, animate- classes; no transition duration over 150 ms (literal or --dur-* token above 150)
// - no motion/animation component libraries
import fs from "node:fs";
import path from "node:path";
import { root } from "./css_tokens.mjs";

const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const files = walk(path.join(root, "src")).filter((f) => /\.(css|tsx?|mjs)$/.test(f));
const problems = [];
const at = (f, src, i) => `${path.relative(root, f)}:${src.slice(0, i).split("\n").length}`;
for (const f of files) {
  const raw = fs.readFileSync(f, "utf8");
  const src = raw.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).replace(/(^|[^:])\/\/[^\n]*/g, (m) => m.replace(/[^\n]/g, " "));
  const isTokens = f.endsWith(path.join("styles", "tokens.css"));
  const isTest = /\.test\.tsx?$/.test(f);
  if (!isTokens && !isTest) {
    for (const m of src.matchAll(/#[0-9a-fA-F]{3,8}\b(?![\w-]*["'`]?\s*[:=]\s*["'`])|\b(?:rgba?|hsla?)\s*\(/g)) {
      const before = src.slice(Math.max(0, m.index - 6), m.index);
      if (/(id=|href=|["'`]#)$/.test(before) || /^#[0-9a-fA-F]{3,8}$/.test(m[0]) && /[\w-]/.test(src[m.index - 1] || "")) continue;
      if (m[0].startsWith("#") && !/[\s:(,]$/.test(before)) continue;   // e.g. "#root", selectors, anchors
      problems.push(`${at(f, src, m.index)} raw colour ${m[0]}`);
    }
  }
  for (const m of src.matchAll(/@keyframes|\banimation(-name)?\s*:|["'`\s]animate-[\w-]+/g)) problems.push(`${at(f, src, m.index)} motion: ${m[0].trim()}`);
  for (const m of src.matchAll(/transition[\w-]*\s*:[^;}\n]*/g)) {
    for (const d of m[0].matchAll(/(\d*\.?\d+)(ms|s)\b/g)) {
      const ms = d[2] === "s" ? parseFloat(d[1]) * 1000 : parseFloat(d[1]);
      if (ms > 150) problems.push(`${at(f, src, m.index)} transition ${ms} ms > 150`);
    }
  }
  if (isTokens) for (const m of src.matchAll(/--dur-[\w-]+:\s*(\d+)ms/g)) if (+m[1] > 150) problems.push(`${at(f, src, m.index)} ${m[0]} > 150 ms`);
}
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
for (const dep of Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }))
  if (/^(framer-motion|motion|antd|@mui\/|@chakra-ui\/|react-spring|@react-spring\/|gsap|lottie)/.test(dep)) problems.push(`package.json: banned dependency ${dep}`);
problems.forEach((p) => console.log("FAIL", p));
console.log(problems.length ? `${problems.length} problem(s)` : `lint: ${files.length} files clean (colours, motion, libraries)`);
process.exit(problems.length ? 1 : 0);
