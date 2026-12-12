// No layout collisions (CLAUDE.md 2.4): a fixed or sticky bar must never cover a visible control.
// Checked at the top and at the end of each page (mid-scroll overlap is how a sticky bar works; a bar
// along the top is only checked at rest, as at the end it covers what was scrolled past), at
// 390x844 and 1280x800, in both registers. Only visible controls count (checkVisibility()).
//   node web/frontend/scripts/check_layout.mjs --url http://127.0.0.1:8110 [--routes /,/child]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../..");
const args = Object.fromEntries(process.argv.slice(2).map((a, i, all) =>
  a.startsWith("--") ? [a.slice(2), all[i + 1]?.startsWith("--") || all[i + 1] === undefined ? true : all[i + 1]] : null).filter(Boolean));
const URL_BASE = (args.url || "http://127.0.0.1:8110").replace(/\/$/, "");
const routes = String(args.routes || "/,/child").split(",");
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT
  || path.resolve(repo, "..", "video", "node_modules", "playwright", "index.mjs")).href);
const deck = JSON.parse(fs.readFileSync(path.join(repo, "web", "samples", "class4_evs.json"), "utf8")).cards;
const registers = { under16: { speaker: "under16", confirmed: false }, older: { speaker: "older", confirmed: true } };
const closing = (p) => Promise.race([p, new Promise((r) => setTimeout(r, 5000))]);

const collisions = (where) => {
  const bars = [...document.querySelectorAll("body *")].filter((e) => {
    const pos = getComputedStyle(e).position;
    return (pos === "fixed" || pos === "sticky") && e.checkVisibility?.() !== false && !e.closest("[hidden]")
      && e.getBoundingClientRect().height > 0 && e.getBoundingClientRect().height < innerHeight * 0.6;
  });
  const sel = "button, a[href], input:not([type=hidden]), select, textarea, summary, [role=button], .card-item";
  const controls = [...document.querySelectorAll(sel)].filter((e) => e.checkVisibility?.() !== false);
  const hits = [];
  for (const bar of bars) {
    const b = bar.getBoundingClientRect();
    // A bar along the top only covers what was scrolled past, so it counts at rest (top); a bar along
    // the bottom counts at both ends: at the end of the page nothing may be left under it.
    if (where === "end" && b.bottom < innerHeight - 2) continue;
    for (const c of controls) {
      if (bar.contains(c) || c.contains(bar)) continue;
      const r = c.getBoundingClientRect();
      if (r.width === 0 || r.height === 0 || r.bottom <= 0 || r.top >= innerHeight) continue;
      const x = Math.min(r.right, b.right) - Math.max(r.left, b.left);
      const y = Math.min(r.bottom, b.bottom) - Math.max(r.top, b.top);
      if (x > 1 && y > 1) hits.push(`${bar.className || bar.tagName} covers ${c.tagName.toLowerCase()}${c.id ? "#" + c.id : ""} "${(c.textContent || "").trim().slice(0, 30)}"`);
    }
  }
  return { bars: bars.length, hits };
};

const browser = await chromium.launch({ channel: "chrome" });
let problems = 0;
for (const route of routes) for (const [reg, who] of Object.entries(registers)) for (const vp of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
  const context = await browser.newContext({ viewport: vp });
  await context.addInitScript(({ deck, who }) => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    localStorage.clear();
    localStorage.setItem("ek.deck", JSON.stringify(deck));
    localStorage.setItem("ek.mute", "true");
    localStorage.setItem("ek.settings", JSON.stringify({ ...who, consentAt: "2026-12-08T00:00:00Z" }));
  }, { deck, who });
  const page = await context.newPage();
  await page.goto(URL_BASE + route);
  await page.waitForTimeout(800);
  for (const where of ["top", "end"]) {
    if (where === "end") { await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight)); await page.waitForTimeout(200); }
    const { bars, hits } = await page.evaluate(collisions, where);
    problems += hits.length;
    console.log(`${hits.length ? "FAIL" : "PASS"} ${route} ${reg} ${vp.width} ${where}: ${bars} bar(s), ${hits.length} collision(s)`);
    for (const h of hits) console.log(`     ${h}`);
  }
  await closing(context.close());
}
await closing(browser.close());
console.log(problems ? `layout: ${problems} collision(s)` : "layout: no bar covers a control");
process.exit(problems ? 1 : 0);
