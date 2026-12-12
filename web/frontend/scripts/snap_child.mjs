// Contact shots of the /child states for review (CLAUDE.md 3.6): idle, Clue 1-3, captured, break,
// at 390x844 and 1024x768, both registers.
//   node web/frontend/scripts/snap_child.mjs --url http://127.0.0.1:8110 --out reports/round4/shots/s21 [--lang hi] [--theme slate] [--voice]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../..");
const args = Object.fromEntries(process.argv.slice(2).map((a, i, all) =>
  a.startsWith("--") ? [a.slice(2), all[i + 1]?.startsWith("--") || all[i + 1] === undefined ? true : all[i + 1]] : null).filter(Boolean));
const URL_BASE = (args.url || "http://127.0.0.1:8110").replace(/\/$/, "");
const out = path.resolve(args.out || "shots");
fs.mkdirSync(out, { recursive: true });
const voice = Boolean(args.voice);
const extra = { theme: args.theme === "slate" ? "slate" : "paper", lang: args.lang === "hi" ? "hi" : "en" };
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT
  || path.resolve(repo, "..", "video", "node_modules", "playwright", "index.mjs")).href);
const deck = JSON.parse(fs.readFileSync(path.join(repo, "web", "samples", "class4_evs.json"), "utf8")).cards
  .map((c) => ({ ...c, parent_approved: true }));
const registers = { under16: { speaker: "under16", confirmed: false }, older: { speaker: "older", confirmed: true } };
const closing = (p) => Promise.race([p, new Promise((r) => setTimeout(r, 5000))]);
const suffix = `${voice ? "_voice" : ""}${extra.theme === "slate" ? "_slate" : ""}${extra.lang === "hi" ? "_hi" : ""}`;

const browser = await chromium.launch({ channel: "chrome",
  args: voice ? ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] : [] });
for (const [reg, who] of Object.entries(registers)) for (const vp of [{ width: 390, height: 844 }, { width: 1024, height: 768 }]) {
  const context = await browser.newContext({ viewport: vp, permissions: voice ? ["microphone"] : [] });
  await context.addInitScript(({ deck, who, extra, voice }) => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    localStorage.clear();
    localStorage.setItem("ek.deck", JSON.stringify(deck));
    localStorage.setItem("ek.mute", "true");
    localStorage.setItem("ek.settings", JSON.stringify({ ...who, browserSpeech: voice, tapShield: false, ...extra,
      ...(voice ? { consentAt: "2026-12-09T10:00:00Z" } : {}) }));
  }, { deck, who, extra, voice });
  const page = await context.newPage();
  await page.goto(`${URL_BASE}/child`);
  await page.waitForSelector("#question");
  const shot = (state) => page.screenshot({ path: path.join(out, `state_${reg}_${vp.width}_${state}${suffix}.png`), fullPage: true });
  await shot("idle");
  if (voice) {   // --voice: consent seeded, so Start speaking shows; shoot the listening state and move on
    await page.click("#start");
    await page.waitForSelector("#answering[data-listening]", { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(300);
    await shot("listening");
    await closing(context.close());
    continue;
  }
  for (const n of [1, 2, 3]) { await page.click("#clue"); await page.waitForTimeout(100); await shot(`clue${n}`); }
  await page.locator("#choices button").first().click();
  await page.waitForSelector("#captured:not([hidden])");
  await shot("captured");
  await page.click("#breakButton");
  await page.waitForSelector("#break:not([hidden])");
  await page.screenshot({ path: path.join(out, `state_${reg}_${vp.width}_break${suffix}.png`) });
  await closing(context.close());
}
await closing(browser.close());
console.log(`shots in ${out}`);
