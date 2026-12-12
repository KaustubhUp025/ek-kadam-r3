// Shared parser for src/styles/tokens.css: returns the resolved colour tokens per theme and register.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const tokensPath = path.join(root, "src", "styles", "tokens.css");

function blocks(css) {
  const out = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/@media[^{]*\{([^{}]*\{[^{}]*\})\s*\}/g, "");
  while ((m = re.exec(clean))) out.push({ selector: m[1].trim(), body: m[2] });
  return out;
}

function hexes(body) {
  return Object.fromEntries([...body.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})\b/g)].map((x) => [x[1], x[2].toLowerCase()]));
}

export function themes(css = fs.readFileSync(tokensPath, "utf8")) {
  const bs = blocks(css);
  const pick = (sel) => bs.filter((b) => b.selector === sel).reduce((acc, b) => ({ ...acc, ...hexes(b.body) }), {});
  const names = ["paper", ...new Set(bs.map((b) => b.selector.match(/^\[data-theme="([a-z-]+)"\]$/)?.[1]).filter(Boolean))];
  const result = {};
  for (const name of names) {
    const base = name === "paper" ? pick(":root") : { ...pick(":root"), ...pick(`[data-theme="${name}"]`) };
    result[name] = base;
    const learnerSel = name === "paper" ? "body.learner" : `[data-theme="${name}"] body.learner`;
    result[`${name}/learner`] = { ...base, ...pick(learnerSel), ...(name === "paper" ? {} : {}) };
  }
  return result;
}

export function lum(h) {
  const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
    .map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
export function ratio(a, b) {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
export function hsl(h) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  if (!d) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  const hue = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: (hue * 60 + 360) % 360, s, l };
}
