// Pixel 8 smoke over CDP: each r4 page on localhost:8110 in the phone's real Chrome.
import { pathToFileURL } from "node:url";
const [pwPath, outDir, base = "http://localhost:8110"] = process.argv.slice(2);
const { chromium } = await import(pathToFileURL(pwPath).href);
const browser = await chromium.connectOverCDP("http://localhost:9222");
const ctx = browser.contexts()[0];
const page = await ctx.newPage();
const errors = [];
page.on("console", m => { if (m.type() === "error") errors.push(`${page.url()} ${m.text()}`); });
page.on("pageerror", e => errors.push(`${page.url()} pageerror ${e.message}`));
const report = [];
for (const route of ["/", "/child", "/judge", "/sheet", "/educator"]) {
  await page.goto(base + route, { waitUntil: "networkidle" });
  await page.waitForTimeout(800);
  const r = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const overflowX = document.documentElement.scrollWidth - vw;
    const wide = [...document.querySelectorAll("body *")].filter(el => {
      const b = el.getBoundingClientRect(); return b.width && b.right > vw + 1;
    }).slice(0, 5).map(el => el.id || el.className || el.tagName);
    const small = [...document.querySelectorAll("button, a[href], input, select, textarea, [role=button], [role=tab], [role=switch]")]
      .filter(el => { const b = el.getBoundingClientRect(); const s = getComputedStyle(el);
        return b.width > 0 && s.visibility !== "hidden" && (b.width < 44 || b.height < 44) && !(el.tagName === "A" && s.display === "inline"); })
      .map(el => `${el.id || el.textContent.trim().slice(0, 24) || el.tagName} ${Math.round(el.getBoundingClientRect().width)}x${Math.round(el.getBoundingClientRect().height)}`);
    return { ui: document.documentElement.dataset.ui || document.body.dataset.ui, vw, dpr: devicePixelRatio, overflowX, wide, small };
  });
  await page.screenshot({ path: `${outDir}/pixel${route === "/" ? "_home" : route.replace("/", "_")}.png` });
  report.push({ route, ...r });
}
console.log(JSON.stringify({ report, errors }, null, 1));
await page.close();
await browser.close();
