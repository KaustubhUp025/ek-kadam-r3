// Slice 6 agent: family account (code + PIN), sessions saved without raw transcripts, the teacher
// link (read-only), the adaptive profile with changes only a parent can approve, the break
// reminder on the child screen, stop sharing, PIN lockout and deleting the family.
//   node tests/e2e/account_agent.mjs --url http://127.0.0.1:8092 [--code ACCESS_CODE] [--headed]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const args = Object.fromEntries(process.argv.slice(2).map((a, i, all) =>
  a.startsWith("--") ? [a.slice(2), all[i + 1]?.startsWith("--") || all[i + 1] === undefined ? true : all[i + 1]] : null).filter(Boolean));
const URL_BASE = (args.url || "http://127.0.0.1:8080").replace(/\/$/, "");
const CODE = typeof args.code === "string" ? args.code : "";
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT
  || path.resolve(root, "..", "video", "node_modules", "playwright", "index.mjs")).href);
const deck = JSON.parse(fs.readFileSync(path.join(root, "web", "samples", "class4_evs.json"), "utf8")).cards
  .map((c) => ({ ...c, parent_approved: true }));
const shots = path.join(root, "..", "reports", "round3", "shots", "slice6");
fs.mkdirSync(shots, { recursive: true });

const PIN = "482913";
const NOTE = "Did question 2 alone. Got tired after question 3, took a break.";
const minutesAgo = (m) => new Date(Date.now() - m * 60_000).toISOString();

async function open(browser, page_, { seed = true, viewport = { width: 1366, height: 900 }, lang = "en", extra = {} } = {}) {
  const context = await browser.newContext({ viewport });
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: URL_BASE });
  if (seed) {
    await context.addInitScript(({ deck, code, lang, extra }) => {
      if (sessionStorage.getItem("seeded")) return;
      localStorage.clear();
      localStorage.setItem("ek.settings", JSON.stringify({ speaker: "under16", confirmed: false, browserSpeech: false,
        wispr: false, patience: 4, echoPhrases: [], code, consentAt: "2026-12-08T00:00:00Z", lang }));
      localStorage.setItem("ek.deck", JSON.stringify(deck));
      for (const [k, v] of Object.entries(extra)) localStorage.setItem(`ek.${k}`, JSON.stringify(v));
      sessionStorage.setItem("seeded", "1");
    }, { deck, code: CODE, lang, extra });
  }
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(URL_BASE + page_);
  await page.waitForTimeout(1200);
  return { context, page, errors };
}

const checks = [];
const expect = (name, ok, detail = "") => {
  checks.push({ name, ok: Boolean(ok), detail: ok ? "" : String(detail).slice(0, 300) });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  (${String(detail).slice(0, 300)})`}`);
};
const stored = (page, key) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) || "null"), key);
// Consent (after the first visit) and the family account live in the Settings sheet: open it when needed.
const reveal = async (page, selector) => {
  if (await page.isVisible(selector)) return;
  if (await page.isHidden("#settings")) { await page.click("#openSettings"); await page.waitForTimeout(150); }
};
const call = (page, path_, method = "GET", body, token) => page.evaluate(async ({ path_, method, body, token }) => {
  const r = await fetch(path_, { method, headers: { authorization: `Bearer ${token}`, "x-device": "agent-calls-0001",
    ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}, { path_, method, body, token });

const browser = await chromium.launch({ channel: "chrome", headless: !args.headed });

// 1. Parent creates a family.
const parent = await open(browser, "/");
const P = parent.page;
await P.waitForSelector("#family:not([hidden])", { timeout: 10000 }).catch(() => {});   // after /api/accounts (cold start)
await reveal(P, "#family");
expect("family panel shows when the server keeps accounts", await P.isVisible("#family"));
await P.fill("#famNick", "Chiku");
await P.fill("#famPin", "111111");
await P.click("#famCreate");
await P.waitForTimeout(800);
expect("an easy PIN is refused", /harder to guess/i.test(await P.textContent("#famStatus")), await P.textContent("#famStatus"));
await P.fill("#famPin", PIN);
await P.click("#famCreate");
await P.waitForSelector("#familyIn:not([hidden])", { timeout: 8000 }).catch(() => {});
const acct = await stored(P, "ek.account");
const familyCode = acct?.family || "";
expect("family created: code shown to write down", /^[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(familyCode)
  && (await P.textContent("#famState")).includes(familyCode), JSON.stringify(acct));
await P.screenshot({ path: path.join(shots, "parent_family.png"), fullPage: false });

// 2. A finished session on the sheet is saved to the family, notes too; raw transcripts are not.
await P.evaluate(({ deck }) => {
  localStorage.setItem("ek.session", JSON.stringify([
    { question: deck[0].question_literal, subject: "evs", answer: "to make food", how: "voice", rung: 0, helps: 0,
      heard: "uh to make food", cleaned: "to make food", gapsMs: [3300, 3600, 3700] },
    { question: deck[1].question_literal, subject: "evs", answer: "close the tap", how: "tap", rung: 1, helps: 1,
      heard: "close the tap", cleaned: "close the tap", gapsMs: [3500, 3400] }]));
  localStorage.setItem("ek.sessionMeta", JSON.stringify({ id: "agent-session-0002",
    startedAt: new Date(Date.now() - 20 * 60_000).toISOString(), firstBreakMs: 12.4 * 60_000, firstDriftMs: 6 * 60_000 }));
}, { deck });
await P.goto(URL_BASE + "/sheet");
await P.waitForTimeout(1500);
expect("sheet: says the session is also in the family account", /family account/i.test(await P.textContent("#onlineState")),
  await P.textContent("#onlineState"));
await P.click("#speakNotes");
await P.evaluate((text) => {
  const box = document.getElementById("notes");
  box.value = text;
  box.dispatchEvent(new InputEvent("input", { inputType: "insertFromPaste", bubbles: true }));
}, NOTE);
await P.click("#saveNotes");
await P.waitForTimeout(1200);
// An older session (seeded through the API, as another evening would save it).
await call(P, "/api/sessions", "POST", { id: "agent-session-0001", startedAt: minutesAgo(60 * 24),
  entries: [{ question: deck[2].question_literal, subject: "evs", answer: "", how: "", rung: 2, helps: 1, gapsMs: [3600, 3900] }],
  meta: { firstBreakMs: 11.1 * 60_000 }, notes: {} }, acct.token);
const listed = await call(P, "/api/sessions", "GET", null, acct.token);
const latest = listed.body.sessions?.find((s) => s.id === "agent-session-0002");
expect("saved: two sessions, newest first", listed.body.sessions?.length === 2
  && listed.body.sessions[0].id === "agent-session-0002", JSON.stringify(listed.body).slice(0, 200));
expect("saved: notes kept with the Wispr mark", latest?.notes?.text === NOTE && latest.notes.wispr === true, JSON.stringify(latest?.notes));
expect("saved: no raw transcripts (heard, cleaned) on the server",
  latest && latest.entries.every((e) => !("heard" in e) && !("cleaned" in e)), JSON.stringify(latest?.entries?.[0]));

// 3. Teacher link: read-only, secret leaves the address bar.
await P.goto(URL_BASE + "/");
await P.waitForTimeout(1200);
await reveal(P, "#famShare");
await P.click("#famShare");
await P.waitForTimeout(1000);
const link = (await P.textContent("#famLink")).trim();
expect("teacher link made, with the secret after # (never sent to the server)", /\/educator#t=[\w-]{30,}$/.test(link), link);
const teacher = await open(browser, "/", { seed: false });
const T = teacher.page;
await T.goto(link);
await T.waitForSelector("#eduBody:not([hidden])", { timeout: 8000 }).catch(() => {});
expect("teacher: address bar no longer shows the secret", !T.url().includes("#t="), T.url());
expect("teacher: titled with the nickname", /Chiku/.test(await T.textContent("#eduTitle")), await T.textContent("#eduTitle"));
expect("teacher: told it is look-only", /cannot|not change/i.test(await T.textContent("#eduWho")), await T.textContent("#eduWho"));
const tFacts = await T.textContent("#facts");
expect("profile: usual pause and first break shown", /3\.6 s/.test(tFacts) && /minute 11\.8/.test(tFacts), tFacts);
const tSug = await T.textContent("#suggestions");
expect("profile: suggests a longer wait and a break reminder", /one second longer/.test(tSug) && /minute 10\?/.test(tSug), tSug);
expect("teacher: no Approve button, says only the parent can apply",
  (await T.locator("#suggestions button").count()) === 0 && /Only the parent/.test(tSug), tSug);
await T.click("details.session >> nth=0");
const tSessions = await T.textContent("#sessions");
expect("teacher: sees the notes, marked as spoken with Wispr Flow", tSessions.includes(NOTE) && /Wispr Flow/.test(tSessions), tSessions.slice(0, 300));
const teacherToken = new URL(link).hash.slice(3);
const tried = await call(T, "/api/suggestions/approve", "POST", { setting: "patience", value: 5 }, teacherToken);
expect("teacher link cannot approve a change (403)", tried.status === 403, tried.status);
await T.screenshot({ path: path.join(shots, "educator_teacher.png"), fullPage: true });

// 4. Parent approves both changes from their own progress view.
await P.click("#famProgress");
await P.waitForSelector("#eduBody:not([hidden])", { timeout: 8000 }).catch(() => {});
expect("parent: progress view says signed in as the parent", /parent/i.test(await P.textContent("#eduWho")));
const approveButtons = P.locator("#suggestions button");
expect("parent: one Approve per suggestion", (await approveButtons.count()) === 2, await approveButtons.count());
await approveButtons.nth(0).click();
await P.waitForTimeout(1200);
await P.locator("#suggestions button").nth(0).click().catch(() => {});
await P.waitForTimeout(1200);
const local = await stored(P, "ek.settings");
expect("approved: this phone's settings changed (wait 5 s, break at minute 10)",
  local.patience === 5 && local.breakAfter === 10, JSON.stringify({ p: local.patience, b: local.breakAfter }));
expect("approved: listed under changes the parent approved", (await P.locator("#changes li").count()) === 2,
  await P.textContent("#changes"));
await P.screenshot({ path: path.join(shots, "educator_parent.png"), fullPage: true });

// 5. Another phone signs in with the family code and PIN, and gets the approved settings.
const phone2 = await open(browser, "/");
const Q = phone2.page;
await reveal(Q, "#family summary");
await Q.click("#family summary");
await Q.fill("#famCode", familyCode.toLowerCase());
await Q.fill("#famPin2", PIN);
await Q.click("#famSignin");
await Q.waitForTimeout(1800);
expect("second phone: signed in with code + PIN", Boolean(await stored(Q, "ek.account")));
expect("second phone: approved wait arrives (slider at 5)", (await Q.inputValue("#patience")) === "5", await Q.inputValue("#patience"));

// 6. Break reminder on the child screen: the session began 11 minutes ago, reminder at minute 10.
await Q.evaluate(() => localStorage.setItem("ek.sessionMeta", JSON.stringify({ id: "agent-session-0003",
  startedAt: new Date(Date.now() - 11 * 60_000).toISOString(), firstBreakMs: null, firstDriftMs: null })));
await Q.goto(URL_BASE + "/child");
await Q.waitForTimeout(2500);
const nudged = await Q.evaluate(() => document.getElementById("breakButton").classList.contains("nudge"));
const status = await Q.textContent("#status");
expect("child: break offered gently at minute 10", nudged && /break if you like/.test(status), `${nudged} ${status}`);
await Q.click("#breakButton");
const meta = await stored(Q, "ek.sessionMeta");
expect("child: taking the break records its minute and clears the outline",
  meta.firstBreakMs >= 10 * 60_000 && !(await Q.evaluate(() => document.getElementById("breakButton").classList.contains("nudge"))),
  JSON.stringify(meta));

// 7. Hindi and a small phone: the educator view fits.
const hi = await open(browser, "/", { lang: "hi", viewport: { width: 400, height: 860 } });
await hi.page.goto(link.replace(/#t=.*/, "#t=" + teacherToken));
await hi.page.waitForTimeout(1800);
const wide = await hi.page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
expect("educator view at 400 px: no sideways scroll", !wide);
expect("educator view in Hindi", /प्रगति/.test(await hi.page.textContent("#eduTitle")), await hi.page.textContent("#eduTitle"));
await hi.page.screenshot({ path: path.join(shots, "educator_hi_400.png"), fullPage: true });
await hi.context.close();

// 8. Stop sharing ends the teacher link.
await P.goto(URL_BASE + "/");
await P.waitForTimeout(1000);
await reveal(P, "#famStop");
await P.click("#famStop");
await P.waitForTimeout(800);
await T.goto(link);
await T.waitForTimeout(1500);
expect("stop sharing: the old link has ended", /ended/.test(await T.textContent("#eduWho")), await T.textContent("#eduWho"));

// 9. Wrong PINs lock the family (shared by every server instance).
const guesser = await open(browser, "/");
const G = guesser.page;
let last = 0;
for (let i = 0; i < 6; i += 1) {
  last = (await G.evaluate(async ({ family }) => (await fetch("/api/family/signin", { method: "POST",
    headers: { "content-type": "application/json" }, body: JSON.stringify({ family, pin: "000001" }) })).status,
  { family: familyCode })) || last;
}
expect("PIN guessing: locked after 5 wrong tries (429)", last === 429, last);
await guesser.context.close();

// 9b. Slice 7 polish and Neon's A1: card badges, the visible clue ladder, the teacher link's end date,
// and "Delete all progress" clearing the account copy while the family stays.
await P.goto(URL_BASE + "/prep");   // r5: approval lives on A2 /prep (user decision, 11 Dec)
await P.waitForTimeout(1200);
const badges = await P.locator("#cards .badge.ok").count();
expect("parent: every approved card shows an Approved badge", badges === deck.length, badges);
await P.locator("#cards details.edit").first().evaluate((d) => { d.open = true; });
await P.locator("#cards textarea").first().fill("Why do green plants need sunlight to live?");
await P.locator("#cards textarea").first().dispatchEvent("change");
await P.waitForTimeout(400);
expect("parent: an edited card says it needs approval again",
  /needs approval/i.test(await P.locator("#cards .badge").first().textContent()), await P.locator("#cards .badge").first().textContent());
await P.locator("#cards input[type=checkbox]").first().check();
await Q.evaluate(({ deck }) => localStorage.setItem("ek.session", JSON.stringify([
  { question: deck[0].question_literal, answer: "", how: "", rung: 2, helps: 2, pauses: 0, echoes: 0, redirects: 0, fillers: 0, selfCorrections: 0 }])), { deck });
await Q.goto(URL_BASE + "/child");
await Q.waitForTimeout(1500);
const steps = await Q.evaluate(() => ({ shown: !document.getElementById("clueSteps").hidden,
  now: document.querySelector("#clueSteps li.now")?.textContent, label: document.getElementById("clueSteps").getAttribute("aria-label") }));
expect("child: the clue ladder shows Clue 2 of 3", steps.shown && steps.now === "Clue 2" && /2 of 3/.test(steps.label), JSON.stringify(steps));
const relink = await call(P, "/api/share", "POST", null, (await stored(P, "ek.account")).token);
const R = (await open(browser, "/", { seed: false })).page;
await R.goto(`${URL_BASE}/educator#t=${relink.body.token}`);
await R.waitForTimeout(1500);
expect("teacher: told the date the link ends", /ends on/.test(await R.textContent("#eduWho")), await R.textContent("#eduWho"));
expect("teacher: parent-only changes carry a lock", (await R.locator("#suggestions .lock").count()) > 0 || /No pacing tweaks/.test(await R.textContent("#suggestions")),
  await R.textContent("#suggestions"));
await reveal(P, "#deleteAll");
await P.click("#deleteAll");
const confirmText = await P.textContent("#deleteAll");
await P.click("#deleteAll");
await P.waitForTimeout(1500);
const left = await call(P, "/api/sessions", "GET", null, (await stored(P, "ek.account")).token);
expect("delete all progress: confirm says it reaches the family account", /family account/.test(confirmText), confirmText);
expect("delete all progress: server sessions gone, family kept", left.status === 200 && left.body.sessions.length === 0,
  JSON.stringify({ s: left.status, n: left.body.sessions?.length }));
expect("delete all progress: parent told both places", /family account/.test(await P.textContent("#consentState")), await P.textContent("#consentState"));

// 10. Deleting the family erases it; the second phone's sign-in ends too.
await reveal(P, "#famDelete");
await P.click("#famDelete");
await P.click("#famDelete");
await P.waitForTimeout(1200);
expect("delete: parent told what was erased", /deleted/i.test(await P.textContent("#famStatus")), await P.textContent("#famStatus"));
const after = await call(Q, "/api/family/me", "GET", null, (await stored(Q, "ek.account"))?.token);
expect("delete: other sign-ins stop working (401)", after.status === 401, after.status);

for (const [name, s] of [["parent", parent], ["teacher", teacher], ["phone2", phone2]]) {
  expect(`${name}: no page errors`, !s.errors.length, s.errors.join(" | "));
}
// Chrome can hang on close after every check has passed (seen 10-11 Dec): never wait on it.
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 5000))]);
const stamp = new Date().toISOString().slice(5, 16).replace(/[-:T]/g, "");
const out = path.join(root, "..", "reports", "round3", "runs", `account_agent_${stamp}.json`);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify({ url: URL_BASE, at: new Date().toISOString(), checks }, null, 1));
console.log(`${checks.filter((c) => c.ok).length}/${checks.length} checks passed -> ${out}`);
process.exit(0);
