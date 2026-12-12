// Turn ending (S-A, 10 Dec): fake-microphone timing checks for the early close on /child.
//   node web/frontend/scripts/turn_end_mic.mjs --url http://127.0.0.1:8110 [--headed]
// No GPU: speech-like sound (a buzzy 170 Hz tone, syllable-shaped) is played into a Web Audio
// microphone with real pauses, so the page's own pause detector and learner machine run as they
// do for a child. Each /api/turn the page sends goes to the REAL local server, but with the
// transcript replaced by the words the scenario says were spoken by then (Whisper's job), and no
// audio. So the server's own rules decide the verdict and clause_complete; the page decides when
// to close. tests/e2e/ is peer-owned, so this lives here; it borrows nothing from it.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../..");
const args = Object.fromEntries(process.argv.slice(2).map((a, i, all) =>
  a.startsWith("--") ? [a.slice(2), all[i + 1]?.startsWith("--") || all[i + 1] === undefined ? true : all[i + 1]] : null).filter(Boolean));
const URL_BASE = (args.url || "http://127.0.0.1:8110").replace(/\/$/, "");
const playwrightEntry = process.env.PLAYWRIGHT || path.resolve(root, "..", "video", "node_modules", "playwright", "index.mjs");
const { chromium } = await import(pathToFileURL(playwrightEntry).href);

const deck = JSON.parse(fs.readFileSync(path.join(root, "web", "samples", "class4_evs.json"), "utf8")).cards;
const PLANTS = { ...deck.find((c) => c.card_id === "q1"), parent_approved: true };

// A microphone fed by a Web Audio bus with a faint noise floor; __speak plays a pattern of
// [speech seconds, silence seconds] pairs and resolves when the last speech ends.
const MIC = `(() => {
  const ctx = new AudioContext();
  const bus = ctx.createGain();
  const noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const d = noise.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * 0.003;
  const floor = ctx.createBufferSource();
  floor.buffer = noise; floor.loop = true; floor.connect(bus); floor.start();
  navigator.mediaDevices.getUserMedia = async () => {
    await ctx.resume();
    const dest = ctx.createMediaStreamDestination();
    bus.connect(dest);
    return dest.stream;
  };
  function speech(seconds) {
    const n = Math.round(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, n, ctx.sampleRate);
    const x = buf.getChannelData(0);
    for (let i = 0; i < n; i++) {
      const t = i / ctx.sampleRate;
      const syllable = 0.6 + 0.4 * Math.abs(Math.sin(Math.PI * 4 * t));   // never drops to silence
      x[i] = 0.18 * syllable * (Math.sin(2 * Math.PI * 170 * t) + 0.5 * Math.sin(2 * Math.PI * 340 * t));
    }
    return buf;
  }
  window.__speak = async (pattern) => {
    await ctx.resume();
    let at = ctx.currentTime + 0.05;
    let end = at;
    for (const [talk, quiet] of pattern) {
      const src = ctx.createBufferSource();
      src.buffer = speech(talk); src.connect(bus); src.start(at);
      end = at + talk;
      at = end + quiet;
    }
    const wait = (end - ctx.currentTime) * 1000;
    await new Promise((r) => setTimeout(r, wait));
    return Date.now();
  };
})();`;

// words(n): what Whisper would have heard by the n-th check (0-based).
const SCENARIOS = [
  { name: "fluent English answer closes early (< 2.5 s after speech ends)",
    pattern: [[2.0, 0]], words: () => "plants need sunlight to make food",
    expect: { captured: true, maxCloseS: 2.5, finals: 0 } },
  { name: "a 2 s pause mid-sentence stays open, then closes after the rest",
    pattern: [[1.5, 2.0], [1.5, 0]],
    words: (n) => (n === 0 ? "plants need sunlight to make food and" : "plants need sunlight to make food and grow"),
    expect: { openThroughPause: true, captured: true, maxCloseS: 2.5 } },
  { name: "Hindi mid-clause (object said, verb not yet) waits for the verb",
    pattern: [[1.5, 2.2], [0.8, 0]],
    words: (n) => (n === 0 ? "paudhe sunlight se khana" : "paudhe sunlight se khana banate hain"),
    expect: { openThroughPause: true, captured: true, maxCloseS: 2.5 } },
  { name: "Hindi without a verb never closes early (full 4 s patience, then the final check)",
    pattern: [[1.5, 0]], words: () => "paudhe ko sunlight chahiye khana",
    expect: { captured: true, minCloseS: 3.9 } },
  // Option 5 (user, 10 Dec): a verbless Hindi answer phrase closes early, later than a clause (2.4 s).
  { name: "Hindi answer phrase closes at about 2.4 s (option 5, no model)",
    pattern: [[1.5, 0]], words: () => "plants ko sunlight chahiye khana banane ke liye",
    expect: { captured: true, minCloseS: 2.2, maxCloseS: 3.2, finals: 0 } },
];

function field(body, name) {
  const m = new RegExp(`name="${name}"\\r\\n\\r\\n([\\s\\S]*?)\\r\\n--`).exec(body || "");
  return m ? m[1] : "";
}

const log = (...a) => { if (args.debug) console.log("  .", ...a); };

async function run(browser, scenario) {
  log("scenario", scenario.name);
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const settings = { speaker: "under16", confirmed: false, browserSpeech: false, wispr: false, mute: true,
    patience: 4, echoPhrases: [], code: "", consentAt: "2026-12-10T00:00:00Z" };
  await context.addInitScript(([d, s]) => {
    localStorage.setItem("ek.deck", JSON.stringify(d));
    localStorage.setItem("ek.settings", JSON.stringify(s));
    localStorage.setItem("ek.session", "[]");
  }, [[PLANTS], settings]);
  await context.addInitScript(MIC);
  const page = await context.newPage();
  await page.route("**/api/status", (route) => route.fulfill({ contentType: "application/json",
    body: JSON.stringify({ ai: "ready", reads: "ready", gpu: "ready", needs_code: false, hears_with: "own" }) }));
  const checks = [];
  await page.route("**/api/turn", async (route) => {
    const body = route.request().postData() || "";
    const n = checks.length;
    const final = field(body, "final") === "true";
    const form = new URLSearchParams({ card: field(body, "card"), final: String(final), grace: field(body, "grace") || "false",
      consent_at: field(body, "consent_at"), echo_phrases: field(body, "echo_phrases") || "[]", browser_text: scenario.words(n) });
    const reply = await route.fetch({ method: "POST", postData: form.toString(),
      headers: { "content-type": "application/x-www-form-urlencoded" } });
    const json = await reply.json();
    checks.push({ at: Date.now(), final, state: json.state, source: json.source, clause: json.clause_complete });
    await route.fulfill({ response: reply, json });
  });
  page.on("console", (m) => log("page:", m.text()));
  await page.goto(URL_BASE + "/child");
  log("loaded");
  // r4 listens by itself once the brain is awake; otherwise press Start.
  await page.waitForTimeout(800);
  if (await page.locator("#start").isVisible()) await page.click("#start");
  await page.waitForFunction(() => !document.getElementById("done")?.hidden, null, { timeout: 8000 });
  const capturedAt = page.waitForFunction(() => !document.getElementById("captured").hidden, null,
    { timeout: 20000, polling: 50 }).then(() => Date.now(), () => null);
  log("listening");
  const speaking = page.evaluate((p) => window.__speak(p), scenario.pattern);
  let openThroughPause = true;
  if (scenario.pattern.length > 1) {
    // Sample just before the second stretch of speech starts.
    const [t0, q0] = scenario.pattern[0];
    await page.waitForTimeout((t0 + q0 - 0.15) * 1000);
    openThroughPause = await page.evaluate(() => document.getElementById("captured").hidden);
  }
  const speechEnd = await speaking;
  log("speech ended");
  const at = await capturedAt;
  log("captured?", at);
  const closeS = at ? (at - speechEnd) / 1000 : null;
  const e = scenario.expect;
  const finals = checks.filter((c) => c.final).length;
  const problems = [];
  if (e.captured && !at) problems.push("never captured");
  if (e.maxCloseS && closeS !== null && closeS > e.maxCloseS) problems.push(`closed after ${closeS}s > ${e.maxCloseS}s`);
  if (e.minCloseS && closeS !== null && closeS < e.minCloseS) problems.push(`closed after ${closeS}s < ${e.minCloseS}s`);
  if (e.openThroughPause && !openThroughPause) problems.push("closed during the mid-answer pause");
  if (e.finals !== undefined && finals !== e.finals) problems.push(`${finals} final checks, expected ${e.finals}`);
  const saved = await page.evaluate(() => (JSON.parse(localStorage.getItem("ek.session") || "[]")[0] || {}).answer || "");
  log("saved", saved);
  await context.close();
  log("closed");
  return { name: scenario.name, ok: problems.length === 0, close_s: closeS, finals, saved, problems,
    checks: checks.map((c) => `${c.final ? "final" : "probe"}:${c.state}/${c.source}/clause=${c.clause}`) };
}

async function runAll() {
  const browser = await chromium.launch({ channel: "chrome", headless: !args.headed,
    args: ["--autoplay-policy=no-user-gesture-required"] });
  const out = [];
  for (const scenario of SCENARIOS.filter((x, i) => !args.only || String(i) === String(args.only))) out.push(await run(browser, scenario));
  // Chrome with a live AudioContext can hang on close (seen 11 Dec): do not wait for it.
  await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 3000))]);
  return out;
}

const results = await runAll();
for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}  close=${r.close_s}s finals=${r.finals}  ${r.problems.join("; ")}\n      ${r.checks.join(" | ")}\n      saved: ${r.saved}`);
const passed = results.filter((r) => r.ok).length;
console.log(`turn_end_mic: ${passed}/${results.length}`);
process.exit(passed === results.length ? 0 : 1);
