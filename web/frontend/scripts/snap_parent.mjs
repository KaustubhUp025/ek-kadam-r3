// Contact shots of "/" (P2 workbench) for review: empty, cards to check, approved on load (every step
// open), Step 2 folded after "Approve all" in this visit, 16+ chosen, and the Settings sheet with the family
// account, at 390x844 and 1280x800.
//   node web/frontend/scripts/snap_parent.mjs --url http://127.0.0.1:8110 --out reports/round4/shots/p2 [--lang hi] [--theme slate]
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
const cards = JSON.parse(fs.readFileSync(path.join(repo, "web", "samples", "class4_evs.json"), "utf8")).cards;
const closing = (p) => Promise.race([p, new Promise((r) => setTimeout(r, 5000))]);

const states = {
  empty: { deck: null },
  check: { deck: cards.map((c, i) => ({ ...c, parent_approved: i === 0 })) },
  approved: { deck: cards.map((c) => ({ ...c, parent_approved: true })) },
  folded: { deck: cards.map((c) => ({ ...c, parent_approved: false })), act: async (p) => { await p.click("#approveAll"); await p.waitForTimeout(200); } },
  older: { deck: cards.map((c) => ({ ...c, parent_approved: true })), act: async (p) => { await p.click("#older"); await p.waitForTimeout(150); } },
  settings: { deck: cards.map((c) => ({ ...c, parent_approved: true })), full: false,
    act: async (p) => { await p.click("#openSettings"); await p.waitForTimeout(300); await p.locator("#family").scrollIntoViewIfNeeded().catch(() => {}); } },
};

const browser = await chromium.launch({ channel: "chrome" });
for (const vp of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) for (const [name, st] of Object.entries(states)) {
  const context = await browser.newContext({ viewport: vp });
  await context.addInitScript(({ deck, extra }) => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    localStorage.clear();
    if (deck) localStorage.setItem("ek.deck", JSON.stringify(deck));
    localStorage.setItem("ek.settings", JSON.stringify({ speaker: "under16", confirmed: false, browserSpeech: false, consentAt: "", ...extra }));
  }, { deck: st.deck, extra });
  const page = await context.newPage();
  await page.goto(`${URL_BASE}/`);
  await page.waitForSelector("#add");
  await page.waitForTimeout(600);
  if (st.act) await st.act(page);
  await page.screenshot({ path: path.join(out, `parent_${vp.width}_${name}${suffix}.png`), fullPage: st.full !== false });
  await closing(context.close());
}
await closing(browser.close());
console.log(`shots in ${out}`);
