// Pixel 8 learner flow with real touch taps: sample cards -> approve -> consent -> start -> /child.
import { pathToFileURL } from "node:url";
const [pwPath, outDir, base = "http://localhost:8110"] = process.argv.slice(2);
const { chromium } = await import(pathToFileURL(pwPath).href);
const browser = await chromium.connectOverCDP("http://localhost:9222");
const page = await browser.contexts()[0].newPage();
const cdp = await page.context().newCDPSession(page);
// Real touch input through Chrome's DevTools protocol (Playwright's tap() needs a hasTouch context).
async function touch(target, holdMs = 60) {
  const loc = typeof target === "string" ? page.locator(target).first() : target;
  await loc.evaluate(el => el.scrollIntoView({ block: "center" }));
  await page.waitForTimeout(250);
  const b = await loc.boundingBox(); if (!b) throw new Error("no box");
  const pt = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [pt] });
  await page.waitForTimeout(holdMs);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}
const errors = [];
page.on("pageerror", e => errors.push(`pageerror ${e.message}`));
page.on("console", m => { if (m.type() === "error" && !/favicon/.test(m.location().url)) errors.push(m.text()); });
const log = (...a) => console.log(...a);
const shot = n => page.screenshot({ path: `${outDir}/flow_${n}.png` });
async function step(name, fn) {
  try { await fn(); log("OK  ", name); } catch (e) { log("FAIL", name, String(e).split("\n")[0]); await shot("fail_" + name.replace(/\W+/g, "_")); }
}
await page.goto(base + "/", { waitUntil: "networkidle" });
await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
await page.reload({ waitUntil: "networkidle" });
await step("tap EVS sample", async () => { await touch(page.locator("button", { hasText: /Class 4 EVS sample/ })); await page.waitForTimeout(800); });
await step("cards loaded", async () => { const n = await page.evaluate(() => JSON.parse(localStorage.getItem("ek.deck") || "[]").length); if (!n) throw new Error("no cards"); log("     cards:", n); });
await step("tap #approveAll", async () => { await touch("#approveAll"); await page.waitForTimeout(500); });
await shot("1_approved");
await step("tick #consentBox", async () => { await touch("#consentBox"); await page.waitForTimeout(300);
  if (!(await page.isChecked("#consentBox"))) throw new Error("not checked"); });
await step("tap #startSession", async () => { await touch("#startSession").catch(()=>{}); await shot("2_start");
  await page.waitForURL(/\/child/, { timeout: 8000 }); });
await page.waitForTimeout(1200);
await shot("3_child");
const child = await page.evaluate(() => ({
  url: location.pathname, question: document.getElementById("question")?.textContent?.trim(),
  startVisible: !!document.getElementById("start")?.offsetParent, engine: document.getElementById("engine")?.textContent?.trim(),
  buttons: [...document.querySelectorAll("main button")].filter(b => b.offsetParent).map(b => (b.id || "") + ":" + b.textContent.trim().slice(0, 30)),
  overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth }));
log(JSON.stringify(child, null, 1));
// Tap the first visible choice/tile button that is not a control, if any.
await step("tap a choice", async () => {
  const choice = page.locator("main button", { hasText: /To make food/ }).first();
  log("     tapping:", (await choice.textContent())?.trim().slice(0, 40)); await touch(choice); await page.waitForTimeout(800); await shot("4_after_choice"); });
await step("#again two-tap", async () => {
  if (!(await page.locator("#again").isVisible())) { log("     #again not visible here (skip)"); return; }
  const before = await page.textContent("#answerText").catch(() => "");
  await touch("#again"); await page.waitForTimeout(300);
  const ask = await page.textContent("#again"); log("     first tap label:", ask.trim());
  await shot("5_again_ask");
  await touch("#again"); await page.waitForTimeout(500);
  const after = await page.textContent("#answerText").catch(() => "");
  log("     answer before/after:", JSON.stringify(before?.trim()), JSON.stringify(after?.trim()));
});
await step("comfort drawer opens", async () => {
  const btn = page.locator("button", { hasText: /Sound and comfort/i }).first();
  await touch(btn); await page.waitForTimeout(600); await shot("6_comfort");
  await page.keyboard.press("Escape").catch(() => {});
});
log("errors:", JSON.stringify(errors));
await page.close();
await browser.close();
