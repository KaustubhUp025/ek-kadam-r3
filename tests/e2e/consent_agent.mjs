// Consent agent: voice of any kind stays off until a parent ticks the consent box; "Turn off voice"
// takes it back; "Delete all progress" (two taps, no dialog) wipes answers and notes.
//   node tests/e2e/consent_agent.mjs --url http://127.0.0.1:8091 [--headed]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const args = Object.fromEntries(process.argv.slice(2).map((a, i, all) =>
  a.startsWith("--") ? [a.slice(2), all[i + 1]?.startsWith("--") || all[i + 1] === undefined ? true : all[i + 1]] : null).filter(Boolean));
const URL_BASE = (args.url || "http://127.0.0.1:8080").replace(/\/$/, "");
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT
  || path.resolve(root, "..", "video", "node_modules", "playwright", "index.mjs")).href);
const deck = JSON.parse(fs.readFileSync(path.join(root, "web", "samples", "class4_evs.json"), "utf8")).cards
  .map((c) => ({ ...c, parent_approved: true }));

// Chrome's own speech service is allowed in settings, so the only thing that can block voice is consent.
async function open(browser, consentAt, page_) {
  const context = await browser.newContext({ viewport: { width: 400, height: 860 } });
  await context.addInitScript(({ consentAt, deck }) => {
    if (sessionStorage.getItem("seeded")) return;
    localStorage.clear();
    localStorage.setItem("ek.settings", JSON.stringify({ speaker: "under16", confirmed: false, browserSpeech: true,
      wispr: false, patience: 4, echoPhrases: [], code: "", consentAt }));
    localStorage.setItem("ek.deck", JSON.stringify(deck));
    localStorage.setItem("ek.session", JSON.stringify([{ question: deck[0].question_literal, answer: "to make food", how: "tap" }]));
    sessionStorage.setItem("seeded", "1");
  }, { consentAt, deck });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(URL_BASE + page_);
  await page.waitForTimeout(1500);
  return { context, page, errors };
}

const checks = [];
const expect = (name, ok, detail = "") => {
  checks.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  (${detail})`}`);
};
const settingsOf = (page) => page.evaluate(() => JSON.parse(localStorage.getItem("ek.settings")));

const browser = await chromium.launch({ channel: "chrome", headless: !args.headed,
  args: ["--use-fake-ui-for-media-stream"] });
const hasSpeech = await (async () => {
  const { context, page } = await open(browser, "", "/child");
  const yes = await page.evaluate(() => Boolean(window.SpeechRecognition || window.webkitSpeechRecognition));
  await context.close();
  return yes;
})();

// 1. Child screen without consent: no Start speaking, the note says why.
{
  const { context, page, errors } = await open(browser, "", "/child");
  const start = await page.isVisible("#start");
  const engine = await page.textContent("#engine");
  expect("child: no voice without consent", !start, `start visible=${start}`);
  expect("child: says a grown-up must allow voice", /grown-up allows it/.test(engine), engine);
  expect("child: no page errors", !errors.length, errors.join(" | "));
  await context.close();
}
// 2. Child screen with consent: voice is offered (when this Chrome has a speech service).
if (hasSpeech) {
  const { context, page } = await open(browser, "2026-12-08T10:00:00Z", "/child");
  expect("child: voice offered after consent", await page.isVisible("#start"));
  await context.close();
} else {
  console.log("SKIP  child: voice offered after consent (no speech service in this Chrome)");
}
// 3. Parent page: tick, turn off, delete all.
{
  const { context, page, errors } = await open(browser, "", "/prep");   // r5: parent prep is A2 /prep (user decision, 11 Dec)
  expect("parent: consent text shown", /never gives away answers/.test(await page.textContent("#consent")));
  expect("parent: start says tap and type before consent",
    /tap and type/i.test(await page.textContent("#startSession")), await page.textContent("#startSession"));
  await page.check("#consentBox");
  const given = (await settingsOf(page)).consentAt;
  expect("parent: consent stored with a time", Boolean(given) && !Number.isNaN(Date.parse(given)), String(given));
  expect("parent: Turn off voice appears", await page.isVisible("#voiceOff"));
  await page.click("#voiceOff");
  expect("parent: Turn off voice clears consent", !(await settingsOf(page)).consentAt);
  expect("parent: box unticked again", !(await page.isChecked("#consentBox")));
  await page.click("#deleteAll");
  const kept = await page.evaluate(() => localStorage.getItem("ek.session"));
  expect("parent: first tap only asks", Boolean(kept) && /Tap again/.test(await page.textContent("#deleteAll")));
  await page.click("#deleteAll");
  const left = await page.evaluate(() => ["ek.session", "ek.copied", "ek.demoSession"].map((k) => localStorage.getItem(k)));
  expect("parent: second tap deletes answers and notes", left.every((v) => v === null), JSON.stringify(left));
  expect("parent: cards are kept", (await page.evaluate(() => JSON.parse(localStorage.getItem("ek.deck")).length)) === deck.length);
  expect("parent: no page errors", !errors.length, errors.join(" | "));
  await context.close();
}
// Chrome can hang on close after every check has passed (seen 10-11 Dec): never wait on it.
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 5000))]);
const stamp = new Date().toISOString().slice(5, 16).replace(/[-:T]/g, "");
const out = path.join(root, "..", "reports", "round3", "runs", `consent_agent_${stamp}.json`);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify({ url: URL_BASE, at: new Date().toISOString(), checks }, null, 1));
console.log(`${checks.filter((c) => c.ok).length}/${checks.length} checks passed -> ${out}`);
process.exit(0);
