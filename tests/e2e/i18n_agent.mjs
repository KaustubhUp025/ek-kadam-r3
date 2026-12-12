// i18n agent: every screen (parent, child, sheet) in English and Hindi at 1366 px and 400 px.
// In Hindi, no English interface words may be left; card content, brand and product names are allowed.
// Also checks: no horizontal scroll at 400 px, no page errors.
//   node tests/e2e/i18n_agent.mjs --url http://127.0.0.1:8091 [--headed]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const shots = path.join(root, "..", "reports", "round3", "shots", "i18n");
const args = Object.fromEntries(process.argv.slice(2).map((a, i, all) =>
  a.startsWith("--") ? [a.slice(2), all[i + 1]?.startsWith("--") || all[i + 1] === undefined ? true : all[i + 1]] : null).filter(Boolean));
const URL_BASE = (args.url || "http://127.0.0.1:8080").replace(/\/$/, "");
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT
  || path.resolve(root, "..", "video", "node_modules", "playwright", "index.mjs")).href);
fs.mkdirSync(shots, { recursive: true });

const deck = JSON.parse(fs.readFileSync(path.join(root, "web", "samples", "class4_evs.json"), "utf8")).cards
  .map((c) => ({ ...c, parent_approved: true }));
const session = deck.map((c, i) => ({ question: c.question_literal, subject: c.subject,
  answer: i === 0 ? "plants need sunlight to make food" : i === 1 ? "close the tap" : "",
  how: i === 0 ? "voice" : i === 1 ? "tap" : "", heard: "", cleaned: "", heardBy: "", diff: [],
  pauses: 1, echoes: 0, redirects: 0, helps: i === 1 ? 1 : 0, rung: i === 1 ? 1 : 0,
  fillers: 0, selfCorrections: 0, prompted: false }));

// Words allowed to stay in Latin script in Hindi mode: names, products, card content.
const allowed = new Set(["ek", "kadam", "wispr", "flow", "ai", "whatsapp", "pdf", "heic", "iphone", "android", "pin", "chrome",
  "google", "settings", "notetaker", "meeting", "detection", "automatically", "detect", "any", "call",
  "ctrl", "win", "space", "fn", "break", "chhota", "bheem", "time", "evs", "q", "x", "english", "nios"]);
const content = [...deck.flatMap((c) => [c.question_literal, c.subject, ...c.tap_choices.map((t) => t.label),
  c.scaffolding_ladder.rung_2_similar_example, ...c.scaffolding_ladder.rung_3_narrow_choices,
  ...c.concept_rubric.required.flat()]), ...session.map((s) => s.answer)].join(" ").toLowerCase();

async function visit(browser, lang, viewport, page_) {
  const context = await browser.newContext({ viewport });
  await context.addInitScript(({ lang, deck, session }) => {
    if (sessionStorage.getItem("seeded")) return;
    localStorage.clear();
    localStorage.setItem("ek.settings", JSON.stringify({ speaker: "under16", confirmed: false,
      browserSpeech: false, wispr: false, patience: 4, echoPhrases: [], code: "", lang,
      consentAt: "2026-12-08T10:00:00Z" }));
    localStorage.setItem("ek.deck", JSON.stringify(deck));
    localStorage.setItem("ek.session", JSON.stringify(session));
    sessionStorage.setItem("seeded", "1");
  }, { lang, deck, session: page_ === "/child" ? [] : session });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(URL_BASE + page_);
  await page.waitForTimeout(1500);
  if (page_ === "/") await page.evaluate(() => document.querySelectorAll("details").forEach((d) => { d.open = true; }));
  const found = await page.evaluate(() => {
    const out = [];
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const p = n.parentElement;
      if (!p || p.closest("script,style,[hidden],textarea,input,.judge-call") || !n.textContent.trim()) continue;
      if (getComputedStyle(p).display === "none" || p.closest("[aria-hidden=true]")) continue;
      out.push(n.textContent.trim());
    }
    for (const node of document.querySelectorAll("textarea[placeholder],img[alt]")) {
      if (!node.closest("[hidden]")) out.push(node.placeholder || node.alt || "");
    }
    return { texts: out, lang: document.documentElement.lang,
      scroll: document.documentElement.scrollWidth > window.innerWidth + 1 };
  });
  const name = `${page_ === "/" ? "parent" : page_.slice(1)}_${lang}_${viewport.width}.png`;
  await page.screenshot({ path: path.join(shots, name), fullPage: true });
  await context.close();
  return { ...found, errors, shot: name };
}

function englishLeft(texts) {
  const left = new Set();
  for (const text of texts) {
    for (const word of text.match(/[A-Za-z][A-Za-z']+/g) || []) {
      const w = word.toLowerCase();
      if (allowed.has(w) || content.includes(w)) continue;
      left.add(text.length > 70 ? text.slice(0, 70) + "…" : text);
      break;
    }
  }
  return [...left];
}

const browser = await chromium.launch({ channel: "chrome", headless: !args.headed });
const report = [];
for (const lang of ["en", "hi"]) {
  for (const viewport of [{ width: 1366, height: 768 }, { width: 400, height: 860 }]) {
    for (const page_ of ["/", "/child", "/sheet", "/educator"]) {
      const got = await visit(browser, lang, viewport, page_);
      const problems = [];
      if (got.lang !== lang) problems.push(`<html lang> is ${got.lang}`);
      if (got.scroll) problems.push("sideways scroll");
      if (got.errors.length) problems.push(`page errors: ${got.errors.join(" | ")}`);
      const left = lang === "hi" ? englishLeft(got.texts) : [];
      if (left.length) problems.push(`English left: ${left.join(" ¦ ")}`);
      report.push({ lang, width: viewport.width, page: page_, ok: !problems.length, problems, shot: got.shot });
      console.log(`${problems.length ? "FAIL" : "PASS"}  ${lang} @${viewport.width} ${page_.padEnd(7)} ${got.shot}`);
      for (const p of problems) console.log(`      ! ${p}`);
    }
  }
}
// Chrome can hang on close after every check has passed (seen 10-11 Dec): never wait on it.
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 5000))]);
const stamp = new Date().toISOString().slice(5, 16).replace(/[-:T]/g, "");
const out = path.join(root, "..", "reports", "round3", "runs", `i18n_agent_${stamp}.json`);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify({ url: URL_BASE, at: new Date().toISOString(), report }, null, 1));
console.log(`${report.filter((r) => r.ok).length}/${report.length} screens passed -> ${out}`);
process.exit(0);
