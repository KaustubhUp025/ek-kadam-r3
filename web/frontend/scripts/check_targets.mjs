// Touch-target audit (CLAUDE.md 3.4). Measures every visible interactive element and fails on any
// width or height under the threshold: 48 px on /child for an under-16 learner, 44 px everywhere else.
// Each route is checked in both registers, at 390x844 and 1280x800, closed and with each overlay open.
//   node web/frontend/scripts/check_targets.mjs --url http://127.0.0.1:8110 [--routes /,/child] [--shots dir]
// Uses the same Playwright as tests/e2e (../video/node_modules, or $PLAYWRIGHT) and system Chrome.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../..");
const args = Object.fromEntries(process.argv.slice(2).map((a, i, all) =>
  a.startsWith("--") ? [a.slice(2), all[i + 1]?.startsWith("--") || all[i + 1] === undefined ? true : all[i + 1]] : null).filter(Boolean));
const URL_BASE = (args.url || "http://127.0.0.1:8110").replace(/\/$/, "");
const routes = String(args.routes || "/,/child").split(",");
const shots = typeof args.shots === "string" ? path.resolve(args.shots) : null;
if (shots) fs.mkdirSync(shots, { recursive: true });
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT
  || path.resolve(repo, "..", "video", "node_modules", "playwright", "index.mjs")).href);

const deck = JSON.parse(fs.readFileSync(path.join(repo, "web", "samples", "class4_evs.json"), "utf8")).cards
  .map((c) => ({ ...c, parent_approved: true }));
const registers = {
  under16: { speaker: "under16", confirmed: false },
  older: { speaker: "older", confirmed: true },
};
const viewports = [{ width: 390, height: 844 }, { width: 1280, height: 800 }];
const extra = { theme: args.theme === "slate" ? "slate" : "paper", lang: args.lang === "hi" ? "hi" : "en" };

const measure = (min) => {
  const sel = "button, a[href], input:not([type=hidden]), select, textarea, summary, [role=button], [role=switch], [role=checkbox], [role=radio], [role=slider]";
  return [...document.querySelectorAll(sel)].filter((e) => e.checkVisibility?.() !== false)
    // A checkbox, radio or switch inside its <label> is hit anywhere on the label (tapping the label
    // toggles it; WCAG 2.5.8 counts the label too), so the label's box is the target that is measured.
    .map((e) => ({ e, r: (e.matches("input[type=checkbox], input[type=radio]") && e.closest("label") || e).getBoundingClientRect() }))
    .filter(({ r }) => r.width > 0 && r.height > 0)
    .filter(({ e }) => !e.closest("[inert]"))
    .map(({ e, r }) => ({ what: `${e.tagName.toLowerCase()}${e.id ? "#" + e.id : ""}${e.className && typeof e.className === "string" ? "." + e.className.trim().split(/\s+/).join(".") : ""} "${(e.textContent || e.getAttribute("aria-label") || "").trim().slice(0, 30)}"`,
      w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10 }))
    .map((x) => ({ ...x, ok: x.w >= min && x.h >= min }));
};

// A close that never settles (seen once after the /child run) must not hide the result.
const closing = (p) => Promise.race([p, new Promise((r) => setTimeout(r, 5000))]);
const browser = await chromium.launch({ channel: "chrome", headless: !args.headed });
let failures = 0;
let checked = 0;
for (const route of routes) for (const [reg, who] of Object.entries(registers)) for (const vp of viewports) {
  const context = await browser.newContext({ viewport: vp });
  // /sheet measures a finished session (answers, copied ticks, notes); an empty sheet has almost nothing to tap.
  const session = route.startsWith("/sheet") ? deck.slice(0, 3).map((c, i) => ({ question: c.question_literal, subject: c.subject,
    answer: i === 2 ? "" : "plants make their food with sunlight", how: ["voice", "tap", ""][i], heard: "uh plants make food", cleaned: "plants make food",
    heardBy: "browser", diff: [], pauses: 1, echoes: 0, redirects: i, helps: i, rung: i, fillers: 1, selfCorrections: 0, gapsMs: [] })) : null;
  await context.addInitScript(({ deck, who, extra, session }) => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    if (session) localStorage.setItem("ek.session", JSON.stringify(session));
    localStorage.setItem("ek.deck", JSON.stringify(deck));
    localStorage.setItem("ek.settings", JSON.stringify({ ...who, browserSpeech: false, wispr: false, patience: 4,
      echoPhrases: [], code: "", consentAt: "2026-12-08T00:00:00Z", ...extra }));
  }, { deck, who, extra, session });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  const judge = route.replace(/\/$/, "") === "/judge";
  await page.goto(URL_BASE + route + (judge ? "?view=live" : ""));   // r5: the lab is /judge's second view (A9 split is first)
  await page.waitForSelector(judge ? "#makeAnswer" : "#openSettings");
  const min = route.replace(/\/$/, "") === "/child" && reg === "under16" ? 48 : 44;
  const name = `${route === "/" ? "parent" : route.slice(1)}_${reg}_${vp.width}`;

  // /judge has no Settings sheet: measure it on load, after the X-Ray has run (clue 3: the two choices), and with the tour bar.
  const states = judge ? [["closed", async () => {}],
    ["split", async () => {   // A9 split X-Ray with the example numbers, then back to the lab for the states below
      await page.goto(URL_BASE + "/judge?demo"); await page.waitForSelector(".xray-rows");
    }],
    ["back", async () => { await page.goto(URL_BASE + "/judge?view=live"); await page.waitForSelector("#makeAnswer"); }],
    ["xray", async () => {
      for (let k = 0; k < 3; k++) { await page.click("#own button[type=submit]"); await page.waitForSelector("#verdictLine:not([hidden])"); }
      await page.waitForSelector("#childView .choices button");
    }],
    ["tour", async () => {
      await page.click("#sound");   // silent: the tour reads at caption speed
      await page.click("#playTour");
      await page.waitForSelector("#tourBar:not([hidden]) #tourPause");
    }]] : [["closed", async () => {}],
    ["settings", async () => {
      if (reg === "under16" && route.startsWith("/child")) {
        await page.locator("#openSettings").dispatchEvent("pointerdown", { button: 0 });
        await page.waitForTimeout(2150);
        await page.locator("#openSettings").dispatchEvent("pointerup");
      } else await page.click("#openSettings");
      await page.waitForSelector("#settings:not([hidden])", { timeout: 4000 });
    }]];
  if (route.startsWith("/child") && !judge) states.push(["comfort", async () => {
    await page.keyboard.press("Escape");
    await page.waitForSelector("#settings[hidden]", { state: "attached" });
    await page.getByRole("button", { name: /Sound and comfort|आवाज़ और आराम/ }).click();
    await page.waitForSelector(".drawer");
  }]);

  for (const [state, open] of states) {
    try { await open(); } catch (e) { failures++; console.log(`FAIL ${name} ${state}: could not open (${String(e).split("\n")[0]})`); continue; }
    const got = await page.evaluate(measure, min);
    checked += got.length;
    const bad = got.filter((x) => !x.ok);
    failures += bad.length;
    console.log(`${bad.length ? "FAIL" : "PASS"} ${name} ${state}: ${got.length} targets >= ${min}px${bad.length ? "" : ""}`);
    for (const b of bad) console.log(`     ${b.w}x${b.h}  ${b.what}`);
    if (shots) await page.screenshot({ path: path.join(shots, `${name}_${state}${extra.theme === "slate" ? "_slate" : ""}${extra.lang === "hi" ? "_hi" : ""}.png`) });
  }
  if (errors.length) { failures++; console.log(`FAIL ${name}: page errors ${errors.join(" | ")}`); }
  await closing(context.close());
}
await closing(browser.close());
console.log(failures ? `${failures} problem(s) in ${checked} measured targets` : `targets: all ${checked} measured targets pass`);
process.exit(failures ? 1 : 0);
