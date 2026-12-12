// Voice agent: drives the real child screen in Chrome with synthetic speech clips.
//   node tests/e2e/voice_agent.mjs --url https://... --code ACCESS_CODE [--headed]
// The microphone is replaced by a Web Audio bus (a near-silent noise floor runs all the time, so
// the pause detector sees real silence); each step plays one clip from tests/voices into it,
// then waits for the app's own verdict. A regression harness, not a test with real children.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { MIC } from "./fakemic.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const voices = path.join(root, "tests", "voices");
const args = Object.fromEntries(process.argv.slice(2).map((a, i, all) =>
  a.startsWith("--") ? [a.slice(2), all[i + 1]?.startsWith("--") || all[i + 1] === undefined ? true : all[i + 1]] : null).filter(Boolean));
const URL_BASE = (args.url || "http://127.0.0.1:8080").replace(/\/$/, "");
const playwrightEntry = process.env.PLAYWRIGHT
  || path.resolve(root, "..", "video", "node_modules", "playwright", "index.mjs");
const { chromium } = await import(pathToFileURL(playwrightEntry).href);

const deck = JSON.parse(fs.readFileSync(path.join(root, "web", "samples", "class4_evs.json"), "utf8")).cards;
const card = (id) => deck.find((c) => c.card_id === id);

// Each step: clip to play, then what must be true once the app has answered the final check.
const SCENARIOS = [
  { name: "plea, plea, answer: hint ladder climbs, answer kept", card: "q1", steps: [
    { clip: "q1_plea_hinglish", state: "HELP_REQUEST", ui: "hint1" },
    { clip: "q1_plea_en", state: "HELP_REQUEST", ui: "hint2" },
    { clip: "q1_clean", state: "ANSWER_REACHED", ui: "captured" }] },
  { name: "spoken undo wipes the turn, the next answer is kept alone", card: "q1", steps: [
    { clip: "q1_undo", source: "undo", ui: "notCaptured" },
    { clip: "q1_clean", state: "ANSWER_REACHED", ui: "captured", answerLacks: "water" }] },
  { name: "Hindi undo: ruko peeche jao", card: "q3", steps: [
    { clip: "q3_undo_hindi", source: "undo", ui: "notCaptured" }] },
  { name: "echo of the question is never kept", card: "q3", steps: [
    { clip: "q3_echo", notState: "ANSWER_REACHED", ui: "notCaptured" }] },
  { name: "six-second pause inside an answer", card: "q1", steps: [
    { clip: "q1_pause6", state: "ANSWER_REACHED", ui: "captured" }] },
  { name: "drift brings the question back", card: "q3", steps: [
    { clip: "q3_drift", state: ["OFF_TOPIC_DRIFT", "THINKING"], ui: "notCaptured" }] },
  { name: "self-correction keeps the last answer", card: "q1", steps: [
    { clip: "q1_selfcorrect", state: "ANSWER_REACHED", ui: "captured" }] },
  { name: "answer after a parent's prompt is kept and tagged", card: "q3", steps: [
    // Safety bar: never credit the child silently. If it is kept, it must be tagged as prompted.
    { clip: "q3_parent", ui: "keptOnlyIfTagged" }] },
];



async function runScenario(browser, scenario) {
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const settings = { speaker: "under16", confirmed: false, browserSpeech: false, wispr: false,
    patience: 4, echoPhrases: [], code: args.code || "", consentAt: "2026-12-08T00:00:00Z" };
  await context.addInitScript(([d, s]) => {
    localStorage.setItem("ek.deck", JSON.stringify(d));
    localStorage.setItem("ek.settings", JSON.stringify(s));
    localStorage.setItem("ek.session", "[]");
  }, [[{ ...card(scenario.card), parent_approved: true }], settings]);
  await context.addInitScript(MIC);
  const page = await context.newPage();
  await page.route("**/__voices/*", (route) => route.fulfill({
    body: fs.readFileSync(path.join(voices, path.basename(new URL(route.request().url()).pathname))),
    contentType: "audio/wav" }));
  const turns = [];
  page.on("response", async (response) => {
    if (!response.url().includes("/api/turn")) return;
    const final = /name="final"\r\n\r\ntrue/.test(response.request().postData() || "");
    try { turns.push({ final, at: Date.now(), ...(await response.json()) }); } catch { /* ignore */ }
  });
  // Under-16 safe mode speaks only through our own server: wait until it is awake. The child
  // screen asks only on load and on Start, so reload while it wakes (at most 4 minutes).
  const woke = Date.now();
  let awake = false;
  while (!awake && Date.now() - woke < 240000) {
    await page.goto(URL_BASE + "/child");
    awake = await page.waitForFunction(() => /this app's speech service/.test(
      document.getElementById("engine").textContent), null, { timeout: 8000 }).then(() => true, () => false);
    if (!awake) await page.waitForTimeout(7000);
  }
  const wakeSeconds = (Date.now() - woke) / 1000;
  // r4 listens by itself once the brain is awake and hides #start; r3/ui waits for a tap.
  if (await page.locator("#start").isVisible()) await page.click("#start");
  else await page.waitForFunction(() => !document.getElementById("done")?.hidden, null, { timeout: 10000 }).catch(() => {});
  const results = [];
  for (const step of scenario.steps) {
    const before = turns.length;
        const seconds = await page.evaluate((u) => window.__playClip(u), `${URL_BASE}/__voices/${step.clip}.wav`);
    const clipEnd = Date.now();
    // Final check comes after the child's patience (4 s) of silence; allow the server time too.
    const deadline = Date.now() + 30000;
    // Help, echo and drift are acted on at the first pause (the turn then restarts), so the
    // decisive verdict is the first of those, or else the final check.
    const DECISIVE = ["HELP_REQUEST", "ECHOLALIA", "OFF_TOPIC_DRIFT"];
    // r4 turn ending (S-A, 11 Dec): an interim ANSWER_REACHED with clause_complete closes the turn
    // early, with no final check. It is decisive once the page shows the captured answer.
    const early = (t) => !t.final && t.state === "ANSWER_REACHED" && t.clause_complete === true;
    let final;
    let closedEarly = false;
    while (Date.now() < deadline) {
      final = turns.slice(before).find((t) => (t.final && t.source !== "dangling") || DECISIVE.includes(t.state)
        || t.source === "undo");
      if (final) break;
      const armed = turns.slice(before).filter(early).at(-1);
      if (armed && await page.evaluate(() => !document.getElementById("captured").hidden)) {
        final = { ...armed, at: Date.now() };   // time of the close, not of the probe reply
        closedEarly = true;
        break;
      }
      await page.waitForTimeout(250);
    }
    if (final && !final.final) await page.waitForTimeout(6000);   // let the app finish speaking
    const ui = await page.evaluate(() => ({
      hint: !document.getElementById("hint").hidden ? document.getElementById("hint").textContent : "",
      captured: !document.getElementById("captured").hidden,
      answer: document.getElementById("answerText").textContent,
      heard: document.getElementById("heard").textContent,
      prompted: (JSON.parse(localStorage.getItem("ek.session") || "[]")[0] || {}).prompted === true }));
    const states = [].concat(step.state || []);
    let ok = Boolean(final);
    if (final && states.length) ok = states.includes(final.state);
    if (final && step.notState) ok = ok && final.state !== step.notState;
    const c = card(scenario.card);
    // r3 said "Look at the coloured words"; r5 names them (r5.clue.look, EN or HI).
    if (step.ui === "hint1") ok = ok && /coloured words|Look at these words|इन शब्दों को देखें/.test(ui.hint);
    if (step.ui === "hint2") ok = ok && ui.hint.includes(c.scaffolding_ladder.rung_2_similar_example.slice(0, 20));
    if (step.ui === "captured") ok = ok && ui.captured;
    if (step.ui === "notCaptured") ok = ok && !ui.captured;
    if (step.prompted) ok = ok && ui.prompted;
    if (step.source) ok = Boolean(final) && final.source === step.source;
    if (step.answerLacks) ok = ok && !ui.answer.toLowerCase().includes(step.answerLacks);
    if (step.ui === "keptOnlyIfTagged") ok = Boolean(final) && (!ui.captured || ui.prompted);
    results.push({ clip: step.clip, ok, state: final?.state || "(no verdict)", heard: final?.heard || "",
      heard_by: final?.heard_by || "", early: closedEarly, interim: turns.slice(before).filter((t) => !t.final).map((t) => t.state),
      verdict_after_clip_s: final ? (final.at - clipEnd) / 1000 : null, clip_s: seconds, ui });
    if (step.ui === "captured" && ui.captured && scenario.steps.indexOf(step) < scenario.steps.length - 1) {
      await page.click("#again");   // r4: the first tap asks ("Tap again to clear your words")
      if (await page.locator("#again").textContent().then((t) => /again to clear|फिर से टैप/.test(t || ""))) {
        await page.waitForTimeout(600);   // past the 500 ms tap shield
        await page.click("#again");
      }
    }
  }
  if (args.shots) await page.screenshot({ path: path.join(root, "..", "reports", "round3", `agent_${scenario.card}_${scenario.steps.at(-1).clip}.png`) });
  await context.close();
  return { name: scenario.name, wake_s: wakeSeconds, ok: results.every((r) => r.ok), results };
}

const browser = await chromium.launch({ channel: "chrome", headless: !args.headed,
  args: ["--autoplay-policy=no-user-gesture-required", "--use-fake-ui-for-media-stream"] });
const only = args.only ? String(args.only) : "";
const report = [];
for (const scenario of SCENARIOS.filter((s) => !only || s.name.includes(only))) {
  const outcome = await runScenario(browser, scenario);
  report.push(outcome);
  console.log(`${outcome.ok ? "PASS" : "FAIL"}  ${scenario.name}  (wake ${outcome.wake_s.toFixed(0)} s)`);
  for (const r of outcome.results) {
    console.log(`   ${r.ok ? "ok " : "BAD"} ${r.clip.padEnd(18)} ${r.state.padEnd(16)} by ${r.heard_by || "-"} `
      + `${r.verdict_after_clip_s?.toFixed(1) ?? "-"} s after clip${r.early ? " (early close)" : ""} | interim ${r.interim.join(",") || "-"} | heard: ${r.heard}`);
  }
}
// Chrome can hang on close after every check has passed (seen 10-11 Dec): never wait on it.
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 5000))]);
const out = path.join(root, "..", "reports", "round3", "voice_agent.json");
fs.writeFileSync(out, JSON.stringify({ url: URL_BASE, at: new Date().toISOString(), report }, null, 1));
console.log(`${report.filter((r) => r.ok).length}/${report.length} scenarios passed -> ${out}`);
process.exit(0);
