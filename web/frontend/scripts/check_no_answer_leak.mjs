// The app never gives the answer (CLAUDE.md 3.7). Loads every sample deck on /child, walks each card
// through idle and Clue 1-3, and fails if any rubric phrase (concept_rubric.required, and the rubric's
// own description) appears in the page's text or in any attribute (aria-label, title, placeholder, data-*).
// The question and the tap-choice labels are meant to be shown and are excluded, as is the app's fixed
// interface copy (en.ts / hi.ts), which no card can put on screen. Whole words only.
//   node web/frontend/scripts/check_no_answer_leak.mjs --url http://127.0.0.1:8110 [--lang hi]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../..");
const args = Object.fromEntries(process.argv.slice(2).map((a, i, all) =>
  a.startsWith("--") ? [a.slice(2), all[i + 1]?.startsWith("--") || all[i + 1] === undefined ? true : all[i + 1]] : null).filter(Boolean));
const URL_BASE = (args.url || "http://127.0.0.1:8110").replace(/\/$/, "");
const lang = args.lang === "hi" ? "hi" : "en";
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT
  || path.resolve(repo, "..", "video", "node_modules", "playwright", "index.mjs")).href);

// The fixed interface copy, read from the dictionaries' string literals and split at {params}.
const uiCopy = ["en", "hi"].flatMap((name) => {
  const src = fs.readFileSync(path.join(here, "..", "src", "i18n", `${name}.ts`), "utf8");
  return [...src.matchAll(/^\s*"[\w.]+":\s*"((?:[^"\\]|\\.)*)"/gm)].map((m) => m[1].replace(/\\(.)/g, "$1"));
}).flatMap((v) => v.split(/\{\w+\}/)).map((f) => f.trim()).filter((f) => f.length >= 3).sort((a, b) => b.length - a.length);

const decks = fs.readdirSync(path.join(repo, "web", "samples")).filter((f) => f.endsWith(".json"))
  .map((f) => ({ name: f, cards: JSON.parse(fs.readFileSync(path.join(repo, "web", "samples", f), "utf8")).cards
    .map((c) => ({ ...c, parent_approved: true })) }));

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function leaks(dump, card) {
  let text = dump;
  for (const shown of [card.question_literal, ...card.tap_choices.map((c) => c.label), ...uiCopy]) text = text.split(shown).join(" ");
  const rubric = card.concept_rubric || {};
  const phrases = [rubric.text || "", ...(rubric.required || []).flat()].filter((p) => p.trim().length > 2);
  return phrases.filter((p) => new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${escape(p)}(?![\\p{L}\\p{M}\\p{N}])`, "iu").test(text));
}

const browser = await chromium.launch({ channel: "chrome" });
let checked = 0;
const failures = [];
for (const { name, cards } of decks) {
  for (let i = 0; i < cards.length; i += 1) {
    const card = cards[i];
    const deck = [card, ...cards.filter((_, j) => j !== i)];
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await context.addInitScript(({ deck, lang }) => {
      if (sessionStorage.getItem("seeded")) return;
      sessionStorage.setItem("seeded", "1");
      localStorage.clear();
      localStorage.setItem("ek.deck", JSON.stringify(deck));
      localStorage.setItem("ek.settings", JSON.stringify({ speaker: "under16", tapShield: false, lang }));
      localStorage.setItem("ek.mute", "true");
    }, { deck, lang });
    const page = await context.newPage();
    await page.goto(`${URL_BASE}/child`);
    await page.waitForSelector("#question");
    for (const state of ["idle", "clue 1", "clue 2", "clue 3"]) {
      if (state !== "idle") { await page.click("#clue"); await page.waitForTimeout(150); }
      const dump = await page.evaluate(() => {
        const attrs = [...document.body.querySelectorAll("*")].flatMap((n) => [...n.attributes]
          .filter((a) => a.name !== "class" && a.name !== "id" && a.name !== "src" && a.name !== "style").map((a) => a.value));
        return `${document.body.innerText}\n${attrs.join("\n")}`;
      });
      const found = leaks(dump, card);
      checked += 1;
      if (found.length) failures.push(`${name} ${card.card_id} ${state}: ${found.join(", ")}`);
    }
    await context.close();
  }
}
await browser.close();
for (const f of failures) console.log(`LEAK  ${f}`);
console.log(`no-answer-leak: ${checked - failures.length}/${checked} states clean (${lang})`);
process.exit(failures.length ? 1 : 0);
