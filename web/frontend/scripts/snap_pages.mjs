// Review shots of /judge (load, X-Ray at clue 3, tour bar) and /sheet (a finished session) at 390x844 and 1280x800.
//   node web/frontend/scripts/snap_pages.mjs --url http://127.0.0.1:8110 --out reports/round4/shots/polish2 [--theme slate] [--lang hi]
// /educator needs a family account and a share link: its shots come from tests/e2e/account_agent.mjs.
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
const extra = { theme: args.theme === "slate" ? "slate" : "paper", lang: args.lang === "hi" ? "hi" : "en" };
const suffix = `${extra.theme === "slate" ? "_slate" : ""}${extra.lang === "hi" ? "_hi" : ""}`;
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT
  || path.resolve(repo, "..", "video", "node_modules", "playwright", "index.mjs")).href);
const deck = JSON.parse(fs.readFileSync(path.join(repo, "web", "samples", "class4_evs.json"), "utf8")).cards
  .map((c) => ({ ...c, parent_approved: true }));
const session = deck.slice(0, 3).map((c, i) => ({ question: c.question_literal, subject: c.subject,
  answer: i === 2 ? "" : ["plants make their food with sunlight", "close the tap while brushing"][i], how: ["voice", "tap", ""][i],
  heard: "uh plants make um their food with the sunlight", cleaned: "plants make their food with sunlight",
  heardBy: "browser", diff: [], pauses: 1, echoes: 0, redirects: i, helps: i, rung: i, fillers: 1, selfCorrections: 0, gapsMs: [3300, 3600] }));
const closing = (p) => Promise.race([p, new Promise((r) => setTimeout(r, 5000))]);

const shots = [
  ["judge", "load", async () => {}],
  ["judge", "xray", async (p) => {
    for (let k = 0; k < 3; k++) { await p.click("#own button[type=submit]"); await p.waitForSelector("#verdictLine:not([hidden])"); await p.waitForTimeout(1500); }
    await p.waitForSelector("#childView .choices button");
  }],
  ["judge", "tour", async (p) => {
    await p.click("#sound");
    await p.click("#playTour");
    await p.waitForSelector("#tourBar:not([hidden]) #tourPause");
    await p.waitForTimeout(6000);
  }],
  ["sheet", "done", async () => {}],
];

const browser = await chromium.launch({ channel: "chrome" });
for (const vp of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) for (const [route, name, act] of shots) {
  const context = await browser.newContext({ viewport: vp });
  await context.addInitScript(({ deck, extra, session, route }) => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    localStorage.clear();
    localStorage.setItem("ek.deck", JSON.stringify(deck));
    if (route === "sheet") localStorage.setItem("ek.session", JSON.stringify(session));
    localStorage.setItem("ek.settings", JSON.stringify({ speaker: "under16", confirmed: true, browserSpeech: false, wispr: false,
      patience: 4, echoPhrases: [], code: "", consentAt: "2026-12-08T00:00:00Z", ...extra }));
  }, { deck, extra, session, route });
  const page = await context.newPage();
  await page.goto(`${URL_BASE}/${route}`);
  await page.waitForSelector(route === "judge" ? "#makeAnswer" : "#openSettings");
  await page.waitForTimeout(700);
  try { await act(page); } catch (e) { console.log(`FAIL ${route} ${name} ${vp.width}: ${String(e).split("\n")[0]}`); }
  await page.screenshot({ path: path.join(out, `${route}_${vp.width}_${name}${suffix}.png`), fullPage: true });
  console.log(`shot ${route}_${vp.width}_${name}${suffix}`);
  await closing(context.close());
}
await closing(browser.close());
console.log(`shots in ${out}`);
