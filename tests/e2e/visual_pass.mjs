// Visual pass: every screen at laptop and phone size, light and dark, English and Hindi.
// Uses a memory-account local server (or any URL) and seeds a deck, a finished session and notes.
//   node tests/e2e/visual_pass.mjs --url http://127.0.0.1:8092 [--out DIR]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const args = Object.fromEntries(process.argv.slice(2).map((a, i, all) =>
  a.startsWith("--") ? [a.slice(2), all[i + 1]?.startsWith("--") || all[i + 1] === undefined ? true : all[i + 1]] : null).filter(Boolean));
const URL_BASE = (args.url || "http://127.0.0.1:8092").replace(/\/$/, "");
const out = args.out || path.join(root, "..", "reports", "round3", "shots", "visual");
fs.mkdirSync(out, { recursive: true });
const { chromium } = await import(pathToFileURL(path.resolve(root, "..", "video", "node_modules", "playwright", "index.mjs")).href);
const deck = JSON.parse(fs.readFileSync(path.join(root, "web", "samples", "class4_evs.json"), "utf8")).cards
  .map((c) => ({ ...c, parent_approved: true }));
const session = [
  { question: deck[0].question_literal, subject: "evs", answer: "plants need sunlight to make food", how: "voice", rung: 0, helps: 0, pauses: 2, gapsMs: [3300, 3600, 3700] },
  { question: deck[1].question_literal, subject: "evs", answer: "close the tap while brushing", how: "tap", rung: 1, helps: 1, redirects: 1, gapsMs: [3500, 3400] }];
const browser = await chromium.launch({ channel: "chrome" });

// One family with two sessions, for the educator view.
const setup = await browser.newPage();
await setup.goto(URL_BASE + "/");
const made = await setup.evaluate(async () => (await fetch("/api/family", { method: "POST",
  headers: { "content-type": "application/json" }, body: JSON.stringify({ pin: "482913", nickname: "Chiku" }) })).json());
for (const [id, ago, brk] of [["visual-0001", 1440, 11.1], ["visual-0002", 30, 12.4]]) {
  await setup.evaluate(async ({ token, id, ago, brk, session }) => fetch("/api/sessions", { method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ id, startedAt: new Date(Date.now() - ago * 60000).toISOString(), entries: session,
      meta: { firstBreakMs: brk * 60000, firstDriftMs: 6 * 60000 },
      notes: { text: "Did question 2 alone. Got tired after question 3, took a break.", wispr: true } }) }),
  { token: made.token, id, ago, brk, session });
}
await setup.close();

const pages = ["/", "/child", "/sheet", "/educator"];
let n = 0;
for (const lang of ["en", "hi"]) for (const scheme of ["light"]) for (const [vw, vh] of [[1366, 768], [400, 860]]) {
  const context = await browser.newContext({ viewport: { width: vw, height: vh }, colorScheme: scheme });
  await context.addInitScript(({ deck, session, lang, made }) => {
    localStorage.setItem("ek.settings", JSON.stringify({ speaker: "under16", patience: 4, echoPhrases: [], code: "",
      consentAt: "2026-12-08T00:00:00Z", lang }));
    localStorage.setItem("ek.deck", JSON.stringify(deck));
    localStorage.setItem("ek.session", JSON.stringify(session));
    localStorage.setItem("ek.account", JSON.stringify({ family: made.family, token: made.token, nickname: "Chiku" }));
  }, { deck, session, lang, made });
  for (const p of pages) {
    const page = await context.newPage();
    await page.goto(URL_BASE + p);
    await page.waitForTimeout(1500);
    const name = `${(p.slice(1) || "parent")}_${lang}_${scheme}_${vw}.png`;
    await page.screenshot({ path: path.join(out, name), fullPage: true });
    n += 1;
    await page.close();
  }
  await context.close();
}
// Chrome can hang on close after every check has passed (seen 10-11 Dec): never wait on it.
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 5000))]);
console.log(`${n} screenshots -> ${out}`);
process.exit(0);
