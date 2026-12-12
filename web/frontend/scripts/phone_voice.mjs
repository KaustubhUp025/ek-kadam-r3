// One live voice run on the Pixel 8 against the r4 tag URL. A person speaks into the phone.
// Usage: node phone_voice.mjs <playwright index.mjs> <outDir> <baseUrl> <accessCodeFile> [clip.wav]
// With a clip, the laptop speaker plays it next to the phone once the page listens (real mic, real air gap).
import { pathToFileURL } from "node:url";
import { readFileSync } from "node:fs";
import { spawn } from "node:child_process";
const [pwPath, outDir, base, codeFile, clip] = process.argv.slice(2);
const code = readFileSync(codeFile, "utf8").trim();   // never printed
const { chromium } = await import(pathToFileURL(pwPath).href);
const browser = await chromium.connectOverCDP("http://localhost:9222");
const page = await browser.contexts()[0].newPage();
const cdp = await page.context().newCDPSession(page);
const t0 = Date.now(); const ts = () => `[${((Date.now() - t0) / 1000).toFixed(1)}s]`;
const log = (...a) => console.log(ts(), ...a);
const errors = [];
page.on("pageerror", e => errors.push(`pageerror ${e.message}`));
async function touch(sel) {
  const loc = page.locator(sel).first();
  await loc.evaluate(el => el.scrollIntoView({ block: "center" }));
  await page.waitForTimeout(250);
  const b = await loc.boundingBox(); const pt = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [pt] });
  await page.waitForTimeout(60);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}
await page.goto(base + "/", { waitUntil: "load" });
await page.evaluate(async (code) => {
  localStorage.clear(); sessionStorage.clear();
  const samples = await (await fetch("/api/samples")).json();
  const list = Array.isArray(samples) ? samples : Object.values(samples);
  const evs = list.find(s => JSON.stringify(s).includes("green plants")) || list[0];
  const deck = (evs.cards || evs).map(c => ({ ...c, parent_approved: true }));
  localStorage.setItem("ek.deck", JSON.stringify(deck));
  localStorage.setItem("ek.session", "[]");
  localStorage.setItem("ek.settings", JSON.stringify({ speaker: "under16", confirmed: false, browserSpeech: false,
    wispr: false, patience: 4, echoPhrases: [], code, consentAt: new Date().toISOString() }));
}, code);
log("seeded; opening /child (this wakes the L4 brain)");
await page.goto(base + "/child", { waitUntil: "load" });
const awake = await page.waitForFunction(() => /this app's speech service/.test(document.getElementById("engine")?.textContent || ""),
  null, { timeout: 60000 }).then(() => true, () => false);
log("engine:", await page.textContent("#engine").catch(() => "?"), "| awake:", awake);
log("question:", await page.textContent("#question").catch(() => "?"));
await page.screenshot({ path: `${outDir}/voice_1_ready.png` });
if (await page.locator("#start").isVisible().catch(() => false)) await touch("#start"); else log("#start hidden: page is already listening");
log(">>> LISTENING: speak the answer now (allow the mic prompt if Chrome shows one)");
if (clip) {
  await page.waitForTimeout(2000);
  log("playing clip on the laptop speaker:", clip.split(/[\\/]/).pop());
  spawn("powershell", ["-NoProfile", "-Command", `(New-Object Media.SoundPlayer '${clip}').PlaySync()`], { stdio: "ignore" });
}
let last = "";
const until = Date.now() + 90000;
while (Date.now() < until) {
  const s = await page.evaluate(() => ({
    heard: document.getElementById("heard")?.textContent?.trim() || "",
    answer: document.getElementById("answerText")?.textContent?.trim() || "",
    captured: !!document.getElementById("captured") && !document.getElementById("captured").hidden,
    hint: document.getElementById("hint") && !document.getElementById("hint").hidden ? document.getElementById("hint").textContent.trim() : "" }));
  const k = JSON.stringify(s);
  if (k !== last) { log(k); last = k; }
  if (s.captured && s.answer) break;
  await page.waitForTimeout(500);
}
await page.waitForTimeout(3000);
await page.screenshot({ path: `${outDir}/voice_2_after.png` });
if (await page.locator("#again").isVisible().catch(() => false)) {
  await touch("#again"); await page.waitForTimeout(300);
  log("#again first tap:", (await page.textContent("#again")).trim());
  await touch("#again"); await page.waitForTimeout(600);
  log("#again after second tap, answer:", JSON.stringify((await page.textContent("#answerText"))?.trim()));
  await page.screenshot({ path: `${outDir}/voice_3_again.png` });
}
log("errors:", JSON.stringify(errors));
await page.close();
await browser.close();
