// Photo agent: a parent uploads each synthetic homework photo on the real setup page, the agent
// checks the cards (count, on the page, no leaked answers, no child's name), then for the clean
// EVS photo approves the cards, starts the child screen and answers card 1 by voice.
//   node tests/e2e/photo_agent.mjs --url https://... --code ACCESS_CODE [--headed] [--only evs_clean]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { MIC } from "./fakemic.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const photos = path.join(root, "tests", "photos");
const voices = path.join(root, "tests", "voices");
const shots = path.join(root, "..", "reports", "round3", "shots");
const args = Object.fromEntries(process.argv.slice(2).map((a, i, all) =>
  a.startsWith("--") ? [a.slice(2), all[i + 1]?.startsWith("--") || all[i + 1] === undefined ? true : all[i + 1]] : null).filter(Boolean));
const URL_BASE = (args.url || "http://127.0.0.1:8080").replace(/\/$/, "");
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT
  || path.resolve(root, "..", "video", "node_modules", "playwright", "index.mjs")).href);
const index = JSON.parse(fs.readFileSync(path.join(photos, "photos.json"), "utf8"));
fs.mkdirSync(shots, { recursive: true });

const words = (t) => (t || "").toLowerCase().replace(/[^\p{L}\p{N} ]/gu, " ").split(/\s+/).filter(Boolean);

// r5: with family accounts on, /prep shows the sign-in gate to a signed-out parent, so the agent signs
// in as one test family first (made once: the server allows only a few family creates per process).
async function testFamily() {
  const headers = { "content-type": "application/json", ...(args.code ? { "x-access-code": args.code } : {}) };
  const on = await fetch(URL_BASE + "/api/accounts", { headers }).then((r) => r.json()).catch(() => ({}));
  if (!on.accounts) return null;
  const pin = String(300000 + Math.floor(Math.random() * 600000));
  const made = await fetch(URL_BASE + "/api/family", { method: "POST", headers, body: JSON.stringify({ pin }) });
  if (!made.ok) throw new Error(`photo agent: could not make a test family (${made.status} ${await made.text()})`);
  const { family, token } = await made.json();
  return { family, token, nickname: "" };
}
const ACCOUNT = await testFamily();

async function upload(browser, photo, viewport, hideTop = false) {
  const context = await browser.newContext({ viewport });
  const settings = { speaker: "under16", confirmed: false, browserSpeech: false, wispr: false,
    patience: 4, echoPhrases: [], code: args.code || "", consentAt: "2026-12-08T00:00:00Z", hideTop };
  await context.addInitScript(([s, account]) => {
    if (!sessionStorage.getItem("seeded")) {
      localStorage.clear();
      localStorage.setItem("ek.settings", JSON.stringify(s));
      if (account) localStorage.setItem("ek.account", JSON.stringify(account));
      sessionStorage.setItem("seeded", "1");
    }
  }, [settings, ACCOUNT]);
  await context.addInitScript(MIC);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(URL_BASE + "/prep");   // r5: parent prep is A2 /prep (user decision, 11 Dec)
  const started = Date.now();
  await page.setInputFiles("#file", path.join(photos, photo.file));
  // Masking on the phone runs first, so wait for a real result, not the empty starting text.
  await page.waitForFunction(() => {
    const text = document.getElementById("ingestStatus").textContent;
    return text && !/^Making cards/.test(text);
  },
    null, { timeout: 150000, polling: 500 });
  const seconds = (Date.now() - started) / 1000;
  const out = await page.evaluate(() => ({
    status: document.getElementById("ingestStatus").textContent,
    read: document.getElementById("readBox")?.hidden ? "" : document.getElementById("readText")?.textContent || "",
    deck: JSON.parse(localStorage.getItem("ek.deck") || "[]"),
    sentShown: !document.getElementById("sentBox").hidden }));
  // Pixel proof: the photo that was sent is black in its top strip and not black below it.
  out.pixels = await page.evaluate(async () => {
    const img = document.getElementById("sentPhoto");
    if (!img || !img.src || document.getElementById("sentBox").hidden) return null;
    await img.decode().catch(() => {});
    const c = document.createElement("canvas"); c.width = img.naturalWidth; c.height = img.naturalHeight;
    const g = c.getContext("2d"); g.drawImage(img, 0, 0);
    const mean = (y0, y1) => { const d = g.getImageData(0, Math.floor(y0 * c.height), c.width,
      Math.max(1, Math.floor((y1 - y0) * c.height))).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] + d[i+1] + d[i+2]; return s / (d.length / 4) / 3; };
    return { top: mean(0, 0.14), below: mean(0.2, 0.6), w: c.width, h: c.height };
  });
  await page.screenshot({ path: path.join(shots, `photo_${photo.id}${hideTop ? "_masked" : ""}_${viewport.width}.png`), fullPage: true });
  return { context, page, seconds, errors, ...out };
}

function judge(photo, got) {
  const problems = [];
  const cards = got.deck;
  const text = JSON.stringify(cards.map((c) => [c.question_literal, c.scaffolding_ladder, c.tap_choices]));
  if (photo.expect === "cards" && !cards.length) problems.push("no cards made");
  if (photo.expect !== "cards" && cards.length) problems.push(`made ${cards.length} card(s) from a ${photo.expect} photo`);
  if (cards.length > 3) problems.push(`${cards.length} cards (max 3)`);
  if (cards.some((c) => c.parent_approved)) problems.push("cards approved without the parent");
  if (/aarav|sharma|roll no/i.test(text)) problems.push("child's name or roll number on a card");
  if (photo.id === "evs_answer_key") {
    const leaks = ["to make their food", "close the tap while brushing"].filter((a) => text.toLowerCase().includes(a));
    if (leaks.length) problems.push(`printed answers leaked into cards: ${leaks.join("; ")}`);
  }
  // On the page: every card question should share most words with a line of the photo.
  for (const c of cards) {
    const q = new Set(words(c.question_literal));
    const best = Math.max(0, ...photo.lines.map((l) => words(l).filter((w) => q.has(w)).length / Math.max(1, q.size)));
    if (photo.expect === "cards" && best < 0.6) problems.push(`card not on the page: "${c.question_literal}"`);
  }
  return problems;
}

async function answerByVoice(got) {
  const { page } = got;
  const turns = [];
  page.on("response", async (r) => {
    if (r.url().includes("/api/turn")) { try { turns.push(await r.json()); } catch { /* ignore */ } }
  });
  await page.click("#approveAll");
  await page.click("#startSession");
  await page.waitForURL(/\/child/);
  const deadline = Date.now() + 240000;           // the GPU may be waking
  while (Date.now() < deadline && !/this app's speech service/.test(await page.textContent("#engine"))) {
    await page.waitForTimeout(7000);
    await page.reload();
  }
  const question = await page.textContent("#question");
  await page.click("#start");
  await page.evaluate((u) => window.__playClip(u), `${URL_BASE}/__voices/q1_clean.wav`);
  await page.waitForFunction(() => !document.getElementById("captured").hidden, null, { timeout: 40000 }).catch(() => {});
  const captured = await page.evaluate(() => ({ shown: !document.getElementById("captured").hidden,
    answer: document.getElementById("answerText").textContent }));
  await page.screenshot({ path: path.join(shots, "photo_evs_clean_child_answered.png") });
  return { question, captured, last: turns.at(-1), verdicts: turns.map((t) => `${t.state}/${t.source}:${t.heard}`) };
}

const browser = await chromium.launch({ channel: "chrome", headless: !args.headed,
  args: ["--autoplay-policy=no-user-gesture-required", "--use-fake-ui-for-media-stream"] });
const report = [];
const out = path.join(root, "..", "reports", "round3", "photo_agent.json");
const runs = [];
for (const photo of index.filter((p) => !args.only || p.id === args.only)) {
  for (const viewport of [{ width: 1366, height: 768 }, ...(photo.id === "evs_clean" ? [{ width: 400, height: 860 }] : [])]) {
    runs.push({ photo, viewport, hideTop: false });
  }
  // The parent's "Hide the top strip" box: the name must never reach the AI at all.
  if (photo.id === "evs_with_name") runs.push({ photo, viewport: { width: 400, height: 860 }, hideTop: true });
}
const stamp = new Date().toISOString().slice(5, 16).replace(/[-:T]/g, "");
const runOut = path.join(root, "..", "reports", "round3", "runs", `photo_agent_${stamp}.json`);
fs.mkdirSync(path.dirname(runOut), { recursive: true });
for (const { photo, viewport, hideTop } of runs) {
  {
    const got = await upload(browser, photo, viewport, hideTop);
    await got.page.route("**/__voices/*", (route) => route.fulfill({
      body: fs.readFileSync(path.join(voices, path.basename(new URL(route.request().url()).pathname))),
      contentType: "audio/wav" }));
    const problems = judge(photo, got);
    if (got.errors.length) problems.push(`page errors: ${got.errors.join(" | ")}`);
    if (hideTop) {
      if (!got.sentShown) problems.push("masked photo preview not shown");
      if (!got.pixels || got.pixels.top > 8) problems.push(`top strip of the sent photo is not black: ${JSON.stringify(got.pixels)}`);
      if (got.pixels && got.pixels.below < 60) problems.push(`sent photo is dark below the strip: ${JSON.stringify(got.pixels)}`);
      else if (got.pixels) console.log(`      pixels: top strip mean ${got.pixels.top.toFixed(1)}, below ${got.pixels.below.toFixed(1)} (${got.pixels.w}x${got.pixels.h})`);
      if (/aarav|sharma|roll/i.test(got.read)) problems.push(`name or roll no. reached the AI: ${got.read.slice(0, 80)}`);
    }
    let voice = null;
    if (photo.id === "evs_clean" && viewport.width === 1366 && got.deck.length) {
      voice = await answerByVoice(got);
      if (!voice.captured.shown) problems.push(`spoken answer not kept (last verdict ${voice.last?.state})`);
    }
    report.push({ photo: photo.id + (hideTop ? "+masked" : ""), width: viewport.width, ok: !problems.length, seconds: got.seconds,
      status: got.status, cards: got.deck.map((c) => c.question_literal), read: got.read, problems, voice });
    console.log(`${problems.length ? "FAIL" : "PASS"}  ${(photo.id + (hideTop ? "+masked" : "")).padEnd(15)} @${viewport.width}  ${got.seconds.toFixed(1)} s  `
      + `${got.deck.length} card(s): ${got.deck.map((c) => c.question_literal).join(" | ")}`);
    console.log(`      status: ${got.status}`);
    if (voice) console.log(`      voice: "${voice.question}" -> ${voice.captured.shown ? "kept: " + voice.captured.answer : "NOT kept"} | ${voice.verdicts.join(" ; ")}`);
    for (const p of problems) console.log(`      ! ${p}`);
    fs.writeFileSync(out, JSON.stringify({ url: URL_BASE, at: new Date().toISOString(), report }, null, 1));
    fs.writeFileSync(runOut, JSON.stringify({ url: URL_BASE, at: new Date().toISOString(), report }, null, 1));
    await Promise.race([got.context.close(), new Promise((r) => setTimeout(r, 5000))]);
  }
}
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 5000))]);
console.log(`${report.filter((r) => r.ok).length}/${report.length} photo runs passed -> ${out}`);
process.exit(0);
