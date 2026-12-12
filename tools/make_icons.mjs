// Render the app icons for the installable app (PWA) from the logo: node tools/make_icons.mjs
// "any" icons fill the square; "maskable" ones keep the logo inside the 80% safe zone.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT
  || path.resolve(root, "..", "video", "node_modules", "playwright", "index.mjs")).href);
const logo = fs.readFileSync(path.join(root, "web/static/assets/art/logo.svg"), "utf8");
const out = path.join(root, "web/static/assets/icons");
fs.mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ channel: "chrome" });
for (const [name, size, inset] of [["icon-192.png", 192, 0.12], ["icon-512.png", 512, 0.12],
  ["maskable-512.png", 512, 0.24], ["apple-touch-180.png", 180, 0.12]]) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  const pad = Math.round(size * inset);
  await page.setContent(`<html><body style="margin:0;background:#f7f7f4;display:grid;place-items:center;
    width:${size}px;height:${size}px"><div style="width:${size - 2 * pad}px;height:${size - 2 * pad}px">
    ${logo.replace("<svg ", '<svg width="100%" height="100%" ')}</div></body></html>`);
  await page.screenshot({ path: path.join(out, name) });
  await page.close();
  console.log(name);
}
await browser.close();
