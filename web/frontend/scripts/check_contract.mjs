// e2e contract (CLAUDE.md 6): generated from tests/e2e/*_agent.mjs, never hand-counted.
// Finds every #id / getElementById / ek.* storage key / .class the agents use (and that r3/ui actually defines),
// then checks the React source declares each one.
// Default: report coverage, exit 0. --strict: exit 1 on any gap (gate S3.3). --json: write contract.json.
import fs from "node:fs";
import path from "node:path";
import { root } from "./css_tokens.mjs";

const repo = path.resolve(root, "..", "..");
const e2e = path.join(repo, "tests", "e2e");
const walk = (d) => fs.readdirSync(d, { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const vanilla = walk(path.join(repo, "web", "static"))
  .filter((f) => /\.(html|js|css)$/.test(f) && !f.includes(`${path.sep}app${path.sep}`))
  .map((f) => fs.readFileSync(f, "utf8")).join("\n");
const react = walk(path.join(root, "src"))
  .filter((f) => /\.(tsx?|css)$/.test(f) && !/\.test\.tsx?$/.test(f))
  .map((f) => fs.readFileSync(f, "utf8")).join("\n");

const ids = new Map(), keys = new Map(), classes = new Map();
const add = (m, k, who) => m.set(k, (m.get(k) || new Set()).add(who));
for (const f of fs.readdirSync(e2e).filter((f) => f.endsWith("_agent.mjs"))) {
  const who = f.replace("_agent.mjs", ""), s = fs.readFileSync(path.join(e2e, f), "utf8");
  for (const [, id] of s.matchAll(/#([A-Za-z][\w-]*)/g)) add(ids, id, who);
  for (const [, id] of s.matchAll(/getElementById\(\s*["'`]([\w-]+)/g)) add(ids, id, who);
  for (const [, k] of s.matchAll(/["'`](ek\.[A-Za-z][\w.]*)["'`]/g)) add(keys, k, who);
  for (const [, c] of s.matchAll(/["'`\s(]\.([a-z][\w-]*)(?![\w-]*\()/g)) add(classes, c, who);   // not .map( etc.
}

const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const NOT_WORD_BEFORE = "(?<![\\w-])", NOT_WORD_AFTER = "(?![\\w-])";
const word = (c) => NOT_WORD_BEFORE + esc(c) + NOT_WORD_AFTER;

// Keep only names r3/ui really defines (drops "#1" in comments, colours, JS properties like .map).
function isVanillaId(id) {
  const q = "[\"']" + esc(id) + "[\"']";
  return new RegExp(`id=${q}|getElementById\\(${q}|el\\(${q}|\\.id\\s*=\\s*${q}`).test(vanilla);
}
function isVanillaClass(c) {
  const selector = "(^|[\\s,}>+~])\\." + esc(c) + NOT_WORD_AFTER + "[^{;]*\\{";
  const attr = "class(Name)?=[\"'][^\"']*" + word(c);
  const make = "class:\\s*[\"'][^\"']*" + word(c);
  const list = "classList\\.(add|toggle)\\([\"']" + esc(c) + "[\"']";
  return new RegExp([selector, attr, make, list].join("|"), "m").test(vanilla);
}
function hasId(id) {
  const q = "[\"'`]" + esc(id) + "[\"'`]";
  return new RegExp(`\\bid=\\{?${q}|\\bid:\\s*${q}`).test(react);
}
function hasClass(c) {
  return new RegExp(`className=\\{?[\"'\`][^\"'\`]*${word(c)}|\\.${esc(c)}${NOT_WORD_AFTER}|[\"'\`]${esc(c)}[\"'\`]`).test(react);
}
// storage.ts builds every key as PREFIX + name (PREFIX = "ek."), so a key counts when it is a literal or a
// field of the StoreKeys interface there.
const storageTs = fs.readFileSync(path.join(root, "src", "lib", "storage.ts"), "utf8");
const storeNames = /export const PREFIX = "ek\.";/.test(storageTs)
  ? new Set([...(storageTs.match(/export interface StoreKeys \{([\s\S]*?)\n\}/)?.[1] ?? "").matchAll(/^\s*(\w+)\??:/gm)].map((m) => m[1]))
  : new Set();
const hasKey = (k) => [`"${k}"`, `'${k}'`, `\`${k}\``].some((q) => react.includes(q)) || storeNames.has(k.slice(3));

const idList = [...ids].filter(([id]) => isVanillaId(id)).sort();
const classList = [...classes].filter(([c]) => isVanillaClass(c)).sort();
const keyList = [...keys].sort();

function report(label, list, has) {
  const missing = list.filter(([n]) => !has(n));
  const tail = missing.length ? `  missing: ${missing.map(([n, w]) => `${n}(${[...w].join(",")})`).join(" ")}` : "";
  console.log(`${label}: ${list.length - missing.length}/${list.length}${tail}`);
  return missing.length;
}
const gaps = report("ids", idList, hasId) + report("classes", classList, hasClass) + report("storage keys", keyList, hasKey);
if (process.argv.includes("--json")) {
  fs.writeFileSync(path.join(root, "contract.json"), JSON.stringify({
    generatedFrom: "tests/e2e/*_agent.mjs", ids: idList.map(([n]) => n), classes: classList.map(([n]) => n), keys: keyList.map(([n]) => n),
  }, null, 2) + "\n");
}
process.exit(process.argv.includes("--strict") && gaps ? 1 : 0);
