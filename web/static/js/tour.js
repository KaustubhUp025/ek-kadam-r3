// The narrated tour for adults trying the app. The child's words are simulated (a second
// synthetic voice); every decision comes from the same /api/turn engine, through run().
let tourRun = 0;
let paused = null;      // a promise while paused
let unpause = null;
let skipping = false;

// The step rail follows the tour (js/rail.js). 0 clears it.
const railStep = (step) => window.dispatchEvent(new CustomEvent("ek:step", { detail: { step } }));

function tourCaption(who, text) {
  el("tourWho").textContent = who;
  el("tourText").textContent = text;
}

async function tourSay(mine, who, text, label) {
  if (paused) await paused;
  if (mine !== tourRun || skipping || !text) return;
  if (label) tourCaption(label, text);
  if (el("sound").checked) await Voice.play(text, { who });
  else await new Promise((resolve) => setTimeout(resolve, 600 + text.length * 45));
  if (paused) await paused;
}

// Quiet time between speakers, so the app never answers the instant the child stops.
const AFTER_CHILD = 1500;
const AFTER_REPLY = 900;

async function tourRest(mine, ms) {
  if (paused) await paused;
  if (mine !== tourRun || skipping) return;
  await new Promise((resolve) => setTimeout(resolve, ms));
  if (paused) await paused;
}

function setPaused(on) {
  if (on === Boolean(paused)) return;
  el("tourPause").textContent = on ? "Resume" : "Pause";
  if (on) {
    paused = new Promise((resolve) => { unpause = resolve; });
    Voice.pause();
  } else {
    paused = null;
    Voice.resume();
    unpause();
  }
}

function stopTour() {
  if (el("tourBar").hidden) return;
  tourRun += 1;
  setPaused(false);
  Voice.stop();
  el("tourBar").hidden = true;
  document.body.classList.remove("touring");
  railStep(0);
}

// The same notes the child screen keeps, so the session sheet can show them.
function note(log, card, moment, result) {
  const entry = (log[moment.card] ??= { question: card.question_literal, subject: card.subject,
    answer: "", how: "", heard: "", cleaned: "", heardBy: "", diff: [], pauses: 0, echoes: 0,
    redirects: 0, helps: 0, rung: 0, fillers: 0, selfCorrections: 0 });
  if (result.state === "THINKING") entry.pauses += 1;
  if (result.state === "OFF_TOPIC_DRIFT") entry.redirects += 1;
  if (result.state === "ECHOLALIA") entry.echoes += 1;
  if (result.state === "HELP_REQUEST") {
    entry.helps += 1;
    entry.rung = Math.min(3, entry.rung + 1);
  }
  if (result.state === "ANSWER_REACHED" && moment.final) {
    Object.assign(entry, { answer: result.answer, how: "voice", heard: result.heard,
      cleaned: result.cleaned, heardBy: result.heard_by, diff: result.diff });
    entry.fillers += result.fillers_heard;
    entry.selfCorrections += result.self_corrections;
  }
}

function showSummary(log) {
  const list = el("tourAnswers");
  list.textContent = "";
  log.filter(Boolean).forEach((e) => list.append(make("li", {},
    make("b", {}, e.question), make("p", { class: "answer" }, e.answer || "(not finished)"),
    make("small", {}, `Thinking pauses ${e.pauses} · redirects ${e.redirects} · echoes ${e.echoes} · hints ${e.helps}`))));
  store.set("demoSession", log);
  el("tourSummary").hidden = false;
}

async function startTour() {
  stopTour();
  const mine = ++tourRun;
  const alive = () => mine === tourRun;
  let script;
  try {
    script = await send("/static/tour.json");
  } catch (error) {
    el("labError").textContent = error.message;
    el("labError").hidden = false;
    return;
  }
  if (!alive() || !cards.length) return;
  hintCard = null;
  rung = 0;
  skipping = false;
  const log = [];
  el("tourSummary").hidden = true;
  el("tourBar").hidden = false;
  el("tourPause").hidden = el("tourSkip").hidden = false;
  document.body.classList.add("touring");
  resetLab(cards[0]);
  // On a phone the tour bar covers the lower half, so start at the learner's card.
  (innerWidth < 860 ? document.querySelector(".screen .question-card") : el("try")).scrollIntoView({ block: "start" });
  el("tourStep").textContent = "Start";
  await tourSay(mine, "narrator", script.intro, "Narrator");

  let shown = -1;
  for (const [i, moment] of script.moments.entries()) {
    if (!alive()) return;
    skipping = false;
    const card = cards[moment.card];
    el("tourStep").textContent = `${i + 1} of ${script.moments.length} · ${moment.title}`;
    el("verdictLine").hidden = true;
    if (moment.card !== shown) {
      shown = moment.card;
      resetLab(card);
      railStep(1);
      await tourSay(mine, "app", card.question_literal, "App asks");
    }
    railStep(moment.step || 2);
    await tourSay(mine, "narrator", moment.before, "Narrator");
    await tourSay(mine, "child", moment.heard, "Learner (simulated)");
    await tourRest(mine, AFTER_CHILD);
    if (!alive()) return;
    const result = await run(card, { ...moment, silent: true });
    if (!result) {
      tourCaption("Tour stopped", "The engine did not reply. Play the tour again.");
      return;
    }
    if (!alive()) return;
    note(log, card, moment, result);
    const reply = replyLine(card, result);
    await tourSay(mine, "app", reply, "App says");
    await tourRest(mine, AFTER_REPLY);
    if (moment.cleaned) el("record").scrollIntoView({ block: "center" });
    await tourSay(mine, "narrator", moment.after, "Narrator");
  }
  if (!alive()) return;
  skipping = false;
  showSummary(log);
  railStep(5);
  el("tourStep").textContent = "Done";
  el("tourSummary").scrollIntoView({ block: "start" });
  await tourSay(mine, "narrator", script.outro, "Narrator");
  if (!alive()) return;
  el("tourPause").hidden = el("tourSkip").hidden = true;   // nothing left to pause or skip
}

function setUpTour() {
  el("playTour").onclick = startTour;
  el("replayTour").onclick = startTour;
  el("tourPause").onclick = () => setPaused(!paused);
  el("tourSkip").onclick = () => { skipping = true; setPaused(false); Voice.stop(); };
  el("tourStop").onclick = stopTour;
  el("tourTry").onclick = () => {
    stopTour();
    el("try").scrollIntoView({ block: "start" });
    (el("speakRow").hidden ? el("ownText") : el("speak")).focus({ preventScroll: true });
  };
  // A link to /judge#tour cannot play sound by itself: browsers need a click first.
  if (location.hash === "#tour") el("playTour").focus();
}

window.addEventListener("DOMContentLoaded", setUpTour);
