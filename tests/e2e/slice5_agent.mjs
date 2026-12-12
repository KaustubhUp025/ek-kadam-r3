// Slice 5 agent: Wispr Flow for grown-ups (teacher notes on the sheet, card edits by voice), the
// renamed 16+ Independent mode with its NIOS shortcut, and the installable app (PWA).
// Wispr is simulated the way the page sees it: a block of text arriving at once (desktop paste, or
// the Android bubble replacing the field's text). Typing letter by letter must NOT count as Wispr.
//   node tests/e2e/slice5_agent.mjs --url http://127.0.0.1:8091 [--headed]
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
const sample = (name) => JSON.parse(fs.readFileSync(path.join(root, "web", "samples", name), "utf8")).cards;
const deck = sample("class4_evs.json").map((c) => ({ ...c, parent_approved: true }));
const nios = sample("nios_secondary.json");
const shots = path.join(root, "..", "reports", "round3", "shots", "slice5");
fs.mkdirSync(shots, { recursive: true });

const NOTE = "Did question 2 alone. Got tired after question 3, took a break.";

async function open(browser, page_, viewport = { width: 1366, height: 900 }) {
  const context = await browser.newContext({ viewport });
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: URL_BASE });
  await context.addInitScript(({ deck }) => {
    if (sessionStorage.getItem("seeded")) return;
    localStorage.clear();
    localStorage.setItem("ek.settings", JSON.stringify({ speaker: "under16", confirmed: false, browserSpeech: false,
      wispr: false, patience: 4, echoPhrases: [], code: "", consentAt: "2026-12-08T00:00:00Z" }));
    localStorage.setItem("ek.deck", JSON.stringify(deck));
    localStorage.setItem("ek.session", JSON.stringify([
      { question: deck[0].question_literal, answer: "to make food", how: "voice", rung: 0, helps: 0 },
      { question: deck[1].question_literal, answer: "close the tap", how: "tap", rung: 1, helps: 1 }]));
    sessionStorage.setItem("seeded", "1");
  }, { deck });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(URL_BASE + page_);
  await page.waitForTimeout(1200);
  return { context, page, errors };
}

const checks = [];
const expect = (name, ok, detail = "") => {
  checks.push({ name, ok: Boolean(ok), detail: ok ? "" : detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  (${detail})`}`);
};
const stored = (page, key) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) || "null"), key);

const browser = await chromium.launch({ channel: "chrome", headless: !args.headed });

// 1. Teacher notes, desktop Wispr: a block of text arrives, the grown-up taps Save.
{
  const { context, page, errors } = await open(browser, "/sheet");
  const how = await page.textContent("#notesHow");
  expect("notes: says how to speak them with Wispr", /Wispr Flow/.test(how) && /Ctrl \+ Win \+ Space|Fn \+ Space/.test(how), how);
  // A plain paste, without the Wispr button, must not be credited to Wispr.
  await page.click("#notes");
  await page.keyboard.insertText("pasted text");
  await page.waitForTimeout(900);
  expect("notes: a plain paste is 'dictated or pasted', not Wispr",
    /dictated or pasted/.test(await page.textContent("#notesState")), await page.textContent("#notesState"));
  await page.fill("#notes", "");
  await page.click("#speakNotes");
  await page.keyboard.insertText(NOTE);
  await page.waitForTimeout(900);
  expect("notes: Wispr text is noticed", /from Wispr Flow/.test(await page.textContent("#notesState")),
    await page.textContent("#notesState"));
  expect("notes: nothing saved before Save", (await stored(page, "ek.sessionNotes")) === null);
  await page.click("#saveNotes");
  const saved = await stored(page, "ek.sessionNotes");
  expect("notes: saved with the session, marked as Wispr", saved?.text === NOTE && saved?.wispr === true, JSON.stringify(saved));
  await page.reload();
  await page.waitForTimeout(800);
  expect("notes: still there after reload", (await page.inputValue("#notes")) === NOTE);
  expect("notes: says spoken with Wispr Flow", /spoken with Wispr Flow/.test(await page.textContent("#notesState")));
  await page.click("#copy");
  await page.waitForTimeout(300);
  const clip = await page.evaluate(() => navigator.clipboard.readText().catch(() => ""))
    || await page.textContent("#copyStatus");
  expect("notes: in the WhatsApp summary", clip.includes(`Notes for the teacher: ${NOTE}`), clip.slice(-120));
  await page.emulateMedia({ media: "print" });
  expect("notes: says shared copies stay in WhatsApp", /stay there/.test(await page.textContent("body")));
  expect("notes: printed", (await page.isVisible("#notesPrint")) && (await page.textContent("#notesPrint")) === NOTE);
  expect("notes: the box itself is not printed", !(await page.isVisible("#notes")));
  await page.emulateMedia({ media: "screen" });
  await page.screenshot({ path: path.join(shots, "sheet_notes_1366.png"), fullPage: true });
  await page.click("#clear");
  await page.waitForTimeout(600);
  expect("notes: deleted with the session", (await stored(page, "ek.sessionNotes")) === null);
  expect("notes: no page errors", !errors.length, errors.join(" | "));
  await context.close();
}

// 2. Android: Wispr's bubble replaces the field's text; typing letter by letter is not Wispr.
{
  const { context, page, errors } = await open(browser, "/sheet", { width: 400, height: 860 });
  await page.click("#speakNotes");
  await page.evaluate((note) => {
    const box = document.getElementById("notes");
    box.focus();
    box.value = note;
    box.dispatchEvent(new InputEvent("input", { inputType: "insertReplacementText", bubbles: true }));
  }, NOTE);
  await page.waitForTimeout(900);
  expect("android: bubble text is noticed", /from Wispr Flow/.test(await page.textContent("#notesState")));
  await page.click("#saveNotes");
  expect("android: saved as Wispr", (await stored(page, "ek.sessionNotes"))?.wispr === true);
  await page.fill("#notes", "");
  await page.click("#saveNotes");
  await page.click("#notes");
  await page.keyboard.type("ok", { delay: 60 });
  await page.waitForTimeout(800);
  await page.click("#saveNotes");
  const typed = await stored(page, "ek.sessionNotes");
  expect("android: typed letters are not called Wispr", typed?.text === "ok" && typed?.wispr === false, JSON.stringify(typed));
  const sideways = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
  expect("android: no sideways scroll at 400 px", !sideways);
  await page.screenshot({ path: path.join(shots, "sheet_notes_400.png"), fullPage: true });
  expect("android: no page errors", !errors.length, errors.join(" | "));
  await context.close();
}

// 3. Card edits by voice, 16+ Independent mode, NIOS shortcut.
{
  const { context, page, errors } = await open(browser, "/prep");   // r5: parent prep is A2 /prep (user decision, 11 Dec)
  await page.evaluate(() => document.querySelectorAll("#cards details.edit").forEach((d) => { d.open = true; }));
  const buttons = await page.$$(".speak-field");
  expect("cards: speak buttons on question, words and example", buttons.length === deck.length * 3, `found ${buttons.length}`);
  await buttons[0].click();
  const focused = await page.evaluate(() => document.activeElement?.tagName);
  expect("cards: the button puts the cursor in the field", focused === "TEXTAREA", focused);
  const said = "Why do green plants need sunlight to live?";
  await page.evaluate(() => { document.activeElement.value = ""; });
  await page.keyboard.insertText(said);
  await page.waitForTimeout(900);
  const status = await page.evaluate(() => document.querySelector(".speakable [role=status]").textContent);
  expect("cards: Wispr text is noticed", /from Wispr Flow/.test(status), status);
  await page.click("h1");
  await page.waitForTimeout(500);
  const card = (await stored(page, "ek.deck"))[0];
  expect("cards: spoken edit is kept and needs checking again", card.question_literal === said && card.parent_approved === false,
    `${card.question_literal} / approved=${card.parent_approved}`);
  const ageBox = await page.textContent("label:has(#confirmed)");
  expect("16+: 16–17 needs the parent to agree speech goes to Wispr's servers", /16–17/.test(ageBox) && /Wispr Flow's servers/.test(ageBox), ageBox);
  const older = await page.textContent("label:has(#older)");
  expect("16+: named Independent mode (16+, Wispr Flow)", /Independent mode \(16\+, Wispr Flow\)/.test(older), older);
  await page.click("#loadNios");
  await page.waitForTimeout(400);
  const loaded = await stored(page, "ek.deck");
  expect("16+: NIOS sample loads", loaded[0].question_literal === nios[0].question_literal, loaded[0].question_literal);
  expect("16+: mode is not switched for the parent", await page.isChecked("#under16"));
  await page.screenshot({ path: path.join(shots, "parent_slice5_1366.png"), fullPage: true });
  expect("parent: no page errors", !errors.length, errors.join(" | "));
  await context.close();
}

// 4. Installable app: manifest, service worker, nothing from /api stored, works offline.
{
  const { context, page, errors } = await open(browser, "/child", { width: 400, height: 860 });
  const manifest = await page.evaluate(async () => {
    const link = document.querySelector('link[rel="manifest"]');
    if (!link) return null;
    const data = await (await fetch(link.href)).json();
    const icons = await Promise.all(data.icons.map(async (i) => (await fetch(i.src)).ok));
    return { data, icons };
  });
  expect("pwa: manifest linked and valid", manifest && manifest.data.display === "standalone"
    && manifest.data.icons.some((i) => i.sizes === "512x512") && manifest.icons.every(Boolean), JSON.stringify(manifest?.icons));
  const ready = await page.evaluate(() => navigator.serviceWorker.ready.then((r) => Boolean(r.active)));
  expect("pwa: service worker active", ready);
  await page.reload();
  await page.waitForTimeout(800);
  expect("pwa: page controlled by the service worker", await page.evaluate(() => Boolean(navigator.serviceWorker.controller)));
  await page.evaluate(() => Promise.all([fetch("/api/samples"), fetch("/api/status")]));
  await page.waitForTimeout(500);
  const cached = await page.evaluate(async () => {
    const urls = [];
    for (const name of await caches.keys()) {
      for (const req of await (await caches.open(name)).keys()) urls.push(new URL(req.url).pathname);
    }
    return urls;
  });
  expect("pwa: nothing under /api is stored", cached.length > 0 && !cached.some((u) => u.startsWith("/api")), cached.join(", "));
  await context.setOffline(true);
  await page.reload().catch(() => {});
  await page.waitForTimeout(800);
  const offline = await page.evaluate(() => Boolean(document.querySelector("main")));
  expect("pwa: learner screen opens offline", offline);
  const bar = await page.evaluate(() => document.getElementById("offlineBar")?.textContent || "");
  expect("pwa: offline banner says what still works", /Offline mode: some pages need the internet/.test(bar), bar);
  await context.setOffline(false);
  expect("pwa: no page errors", !errors.length, errors.join(" | "));
  await context.close();
}

// Chrome can hang on close after every check has passed (seen 10-11 Dec): never wait on it.
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 5000))]);
const stamp = new Date().toISOString().slice(5, 16).replace(/[-:T]/g, "");
const out = path.join(root, "..", "reports", "round3", "runs", `slice5_agent_${stamp}.json`);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify({ url: URL_BASE, at: new Date().toISOString(), checks }, null, 1));
console.log(`${checks.filter((c) => c.ok).length}/${checks.length} checks passed -> ${out}`);
process.exit(0);
