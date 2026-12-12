// Child screen: one card, one turn at a time.
// The old scripted demo is now the narrated tour on the judge page.
if (new URLSearchParams(location.search).has("demo")) location.replace("/judge#tour");
const config = settings();
const INTERIM_PAUSE = 1500;

let deck = [];
let index = 0;
let turnId = 0;
let listener = null;
let aiReady = false;
let graceUsed = false;   // a turn that ended on "to…" or "because…" got its extra wait
let aiWaking = false;
// Voice of any kind needs the parent's consent from the setup page (slice 4).
const consented = Boolean(settings().consentAt);
const canListen = () => consented && (aiReady || aiWaking || browserVoice || config.wispr === true);
let checking = false;
let checkSeq = 0;   // only the newest check's reply is used
let checkedThisPause = false;
let lastResult = null;
let previousAnswer = "";
let log = [];

// False means under-16 safe mode: no Wispr paste and no browser speech service.
const thirdParty = thirdPartyVoiceAllowed(config);
if (!thirdParty) config.wispr = false;
// The browser's speech service: for confirmed speakers, or in under-16 mode if the parent allowed it.
const browserVoice = hasBrowserSpeech()
  && (thirdParty || childBrowserSpeechAllowed(config));
const WISPR_OFF = () => t("child.wisprOff");

const dictation = el("dictation");
const paste = watchForPaste(dictation, () => {
  if (!thirdParty) { paste.clear(); say(WISPR_OFF()); return; }
  if (!listener) return;
  // A paste shows Wispr is in use even if the box was not ticked: from now on
  // a pause must never submit before Wispr's words arrive.
  if (!config.wispr) { config.wispr = true; saveSettings({ wispr: true }); }
  check(true, "paste");
});

function freshEntry(card) {
  return { question: card.question_literal, subject: card.subject, answer: "", how: "",
    heard: "", cleaned: "", heardBy: "", diff: [], pauses: 0, echoes: 0, redirects: 0,
    helps: 0, rung: 0, fillers: 0, selfCorrections: 0, gapsMs: [] };
}

const card = () => deck[index];
const entry = () => (log[index] ??= freshEntry(card()));
const save = () => store.set("session", log);

// During a voice turn, listening is held while the app talks so it does not hear itself.
// With Wispr the app stays quiet: Wispr's own microphone is open and the app cannot hold it.
// A reply to the child waits a quiet moment, so it never lands on their last word.
// Reading the question (on open, or when asked) starts at once.
const SETTLE = 1000;

async function speak(text, { reply = false } = {}) {
  const current = listener;
  if (el("mute").getAttribute("aria-pressed") === "true" || (current && config.wispr)) return;
  current?.hold();
  if (reply) {
    const mine = turnId;
    await new Promise((resolve) => setTimeout(resolve, SETTLE));
    if (mine !== turnId) return;   // moved on (Next, Back, Break) while waiting
  }
  await Voice.play(text, { rate: el("slower").getAttribute("aria-pressed") === "true" ? 0.85 : 1 });
  if (current && listener === current) current.reset();
}

function say(message) {
  el("status").textContent = message || "";
}

function renderQuestion() {
  const text = card().question_literal;
  const marks = entry().rung >= 1 ? card().scaffolding_ladder.rung_1_highlights : [];
  const node = el("question");
  node.textContent = "";
  if (!marks.length) { node.textContent = text; return; }
  const escaped = marks.map((m) => m.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  // Whole words only, as the server matches them: "sun" must not light up inside "Sunday".
  text.split(new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])(${escaped.join("|")})(?![\\p{L}\\p{M}\\p{N}])`, "iu")).forEach((part) => {
    const hit = marks.some((m) => m.toLowerCase() === part.toLowerCase());
    node.append(hit ? make("mark", {}, part) : part);
  });
}

function showChoices(labels) {
  const box = el("choices");
  box.textContent = "";
  const all = card().tap_choices;
  const shown = labels?.length ? all.filter((c) => labels.includes(c.label)) : all;
  shown.forEach((choice) => box.append(make("button", {
    type: "button", onmousedown: (e) => e.preventDefault(),
    onclick: () => capture(choice.label, "tap"),
  }, choice.icon ? make("span", { "aria-hidden": "true" }, make("img", { src: ICONS[choice.icon] || ICONS.star, alt: "" })) : null,
    choice.label)));
  box.hidden = !shown.length;
  el("pictures").hidden = shown.length > 0;   // nothing left to show
}

function showHint() {
  const ladder = card().scaffolding_ladder;
  const rung = entry().rung;
  el("hint").hidden = rung < 1;
  // The clue ladder, visible: which of the three small clues this is. Never the answer.
  el("clueSteps").hidden = rung < 1;
  el("clueSteps").setAttribute("aria-label", t("child.clueOf", { n: Math.min(rung, 3) }));
  [...el("clueSteps").children].forEach((step, i) => {
    step.textContent = t("child.clueN", { n: i + 1 });
    step.className = i + 1 < rung ? "done" : i + 1 === rung ? "now" : "";
  });
  // One button asks for the next small clue; it never changes what the learner has written.
  el("clue").hidden = rung >= 3 || Boolean(log[index]?.answer);
  el("clueLabel").textContent = t(rung ? "child.nextClue" : "child.needClue", { n: Math.min(rung + 1, 3) });
  if (rung === 1) el("hint").textContent = t("child.hint1");
  if (rung >= 2) el("hint").textContent = ladder.rung_2_similar_example
    || t("child.hint2Default");
  renderQuestion();
  if (rung >= 3 && ladder.rung_3_narrow_choices.length) showChoices(ladder.rung_3_narrow_choices);
}

function render() {
  el("track").textContent = "";
  deck.forEach((_, i) => el("track").append(
    // The current question is shown by its colour and by "Step 2 of 5" beside it, not by a word here.
    make("span", { class: i === index ? "now" : log[i]?.answer ? "done" : "", "aria-current": i === index ? "step" : null },
      make("b", {}, String(i + 1)), log[i]?.answer && i !== index ? make("small", {}, t("step.done")) : null)));
  el("stepLabel").textContent = t("child.stepOf", { i: index + 1, n: deck.length });
  el("subject").textContent = card().subject;
  el("captured").hidden = true;
  el("answering").hidden = false;
  el("anchor").hidden = true;
  el("keep").hidden = true;
  el("choices").hidden = true;
  el("pictures").hidden = !card().tap_choices.length;
  showHint();
  // Tap is a first-class way to answer: pictures are on screen from the start (Neon, D33).
  if (card().tap_choices.length && entry().rung < 3) showChoices();
  paste.clear();
  setListening(false);
  showHeard("");
  showTyping(thirdParty);      // Wispr pastes into the box, so it stays open for confirmed speakers
  if (!canListen()) showTyping(true);
  say("");
  // Back to a finished card, or back from a break on one: keep the answer and the way forward.
  if (log[index]?.answer) showCaptured(log[index].answer);
  else speak(card().question_literal);
}

function showCaptured(answer) {
  el("answering").hidden = true;
  el("captured").hidden = false;
  el("hint").hidden = true;      // the hint has done its job
  el("answerText").textContent = answer;
  el("next").textContent = t(index === deck.length - 1 ? "child.finish" : "child.nextQ");
}

let listeningUi = false;    // true from Start speaking until the turn ends

function setListening(on) {
  listeningUi = on;
  el("start").hidden = on || !canListen();
  el("done").hidden = !on;
  el("answering").classList.toggle("listening", on);   // pictures step back while the learner speaks
  el("voicebar").hidden = !on;
  el("voicebar").firstElementChild.style.transform = "";
}

function endListening() {
  el("waiting").hidden = true;
  turnId += 1;           // any reply still on the way is ignored
  listener?.stop();
  listener = null;
  el("without").hidden = true;
  setListening(false);
}

const focusDictation = () => { if (thirdParty) dictation.focus(); };

async function checkAi() {
  try {
    const { ai } = await api("/api/status");
    aiReady = ai === "ready";
    aiWaking = ai === "waking";
  } catch { aiReady = false; aiWaking = false; }
  if (!listener && !listeningUi) {   // never bring Start back while a turn is starting
    el("start").hidden = !canListen();
    if (!canListen()) showTyping(true);
  }
  // Do not make "Start speaking" the loudest button when nothing could listen.
  el("start").classList.toggle("primary", canListen() && (aiReady || browserVoice || config.wispr === true));
  el("engine").textContent = !consented ? t("child.engineNoConsent")
    : aiReady ? t("child.engineOwn") : browserVoice ? t("child.engineBrowser") : t("child.engineOff");
}

function showTyping(open) {
  el("typing").hidden = !open;
  // With nothing listening, typing is simply open: a Type toggle beside it would be noise.
  el("typeToggle").hidden = thirdParty || !canListen();
  el("typeToggle").setAttribute("aria-expanded", String(open));
}

function showHeard(text) {
  el("heard").textContent = text ? t("child.heard", { text }) : "";
  el("heard").hidden = !text;
}

async function startTurn() {
  Voice.stop();
  endListening();
  paste.clear();
  el("captured").hidden = true;
  el("answering").hidden = false;
  el("keep").hidden = true;
  showHeard("");
  lastResult = null;
  graceUsed = false;
  checkedThisPause = false;
  gapNow = 0;
  spokeYet = false;
  setListening(true);
  focusDictation();
  const mine = turnId;
  if (!aiReady) await checkAi();          // it may have finished waking up
  if (mine !== turnId) return;
  if (!consented || (!aiReady && !browserVoice && !config.wispr)) {
    // Nothing could use the audio, so the microphone stays off.
    setListening(false);
    showChoices();
    showTyping(true);
    syncDone();
    say(t("child.tapOrType"));
    return;
  }
  say(config.wispr ? wisprHow("child.yourTurnWispr") : t("child.yourTurn"));
  listener = new Listener({ useBrowserSpeech: !aiReady && browserVoice, onPause, onError: say });
  if (!(await listener.start())) {
    if (mine !== turnId) return;
    endListening();
    showTyping(true);
    el("start").classList.remove("primary");
    el("engine").textContent = t("child.noMic");
    return;
  }
  focusDictation();
}

// Thinking pauses inside an answer (silence, then more words), for the adaptive profile:
// only their length is kept, never the sound.
const MIN_GAP = 700;
let gapNow = 0;
let spokeYet = false;

function onPause(silent, heardSpeech) {
  if (silent === 0) {
    if (spokeYet && gapNow >= MIN_GAP) {
      const gaps = (entry().gapsMs ??= []);
      if (gaps.length < 50) gaps.push(Math.round(gapNow));
    }
    gapNow = 0;
    spokeYet = true;
    el("waiting").hidden = true;
    checkedThisPause = false;
    return;
  }
  gapNow = silent;
  // Thinking time made visible: a calm line, no countdown, no motion.
  el("waiting").hidden = !(listener && silent >= 1500 && !checking);
  const patience = (config.patience + (el("slower").getAttribute("aria-pressed") === "true" ? 2 : 0)) * 1000;
  if (!heardSpeech) return;
  if (!thirdParty && dictation.value.trim()) return;   // typing: only "I'm done" submits
  if (silent >= patience) {
    if (config.wispr && !dictation.value.trim()) {
      say(wisprHow("child.finished"));   // never submit by itself
    } else if (!checking) {
      listener.quietSince = performance.now();
      check(true, "pause");
    }
  } else if (silent >= INTERIM_PAUSE && !checkedThisPause && !checking && !config.wispr) {
    checkedThisPause = true;
    entry().pauses += 1;
    check(false, "pause");
  }
}

async function check(final, reason) {
  if (checking && reason !== "paste" && reason !== "done") return null;
  const mine = turnId;
  const body = new FormData();
  body.append("card", JSON.stringify(card()));
  body.append("echo_phrases", JSON.stringify(config.echoPhrases));
  body.append("final", final);
  body.append("grace", reason === "done" || graceUsed);
  body.append("consent_at", settings().consentAt || "");
  body.append("cleaned", dictation.value);
  body.append("browser_text", listener?.text || "");
  const audio = listener?.blob();
  if (audio && aiReady) body.append("audio", audio, "turn.webm");
  checking = true;
  const seq = ++checkSeq;
  try {
    const result = await api("/api/turn", { method: "POST", body });   // api() adds x-device
    if (mine !== turnId) return null;   // child pressed Break, Back or Next
    if (seq !== checkSeq) return null;  // a newer check (I'm done, paste) replaced this one
    apply(result, final, reason);
    return result;
  } catch (error) {
    if (mine === turnId && seq === checkSeq) say(/429/.test(error.message) || /too many/i.test(error.message)
      ? t("child.tooMany") : t("child.notSent"));
    return null;
  } finally {
    if (seq === checkSeq) checking = false;
  }
}

// Without the microphone, "I'm done" shows only while there is typed text to send.
function syncDone() {
  if (!listener) el("done").hidden = !dictation.value.trim();
}

// Start the next stretch of speech fresh so one help request is counted once.
function freshSegment() {
  graceUsed = false;
  listener?.reset();
  paste.clear();
  syncDone();
}

function apply(result, final, reason) {
  const notes = entry();
  lastResult = result;
  if (result.heard) showHeard(result.heard);
  el("anchor").hidden = true;
  el("keep").hidden = true;
  if (result.state === "HELP_REQUEST") {
    giveClue();
  } else if (result.state === "ECHOLALIA") {
    const refused = result.source === "refusal";
    if (!refused) notes.echoes += 1;
    freshSegment();
    if (result.action === "break") { openBreak(); return; }
    const mine = turnId;
    setTimeout(() => { if (mine === turnId) showChoices(); }, 2000);
    const pictures = card().tap_choices.length > 0;
    const line = refused
      ? t(pictures ? "child.refusedPictures" : "child.refused")
      : t(pictures ? "child.echoPictures" : "child.echo");
    say(line);
    speak(line, { reply: true });
  } else if (result.state === "OFF_TOPIC_DRIFT") {
    notes.redirects += 1;
    markFirst("firstDriftMs");
    el("anchor").textContent = t("child.comeBack", { q: card().question_literal });
    el("anchor").hidden = false;   // shown, never spoken while recording
    el("keep").hidden = false;
    say("");
    freshSegment();
    speak(el("anchor").textContent, { reply: true });
  } else if (result.source === "undo") {
    previousAnswer = "";            // "undo" / "ruko peeche jao": wipe this turn's words
    dictation.value = "";
    showHeard("");
    freshSegment();
    say(t("child.cleared"));
    speak(t("child.clearedSpoken"), { reply: true });
  } else if (result.source === "repeat") {
    freshSegment();
    say("");
    speak(card().question_literal);   // asked to hear it again: not a hint, not an answer
  } else if (result.source === "dangling") {
    graceUsed = true;               // one more patience window, then the words are judged
    say(t("child.keepTalking"));
  } else if (result.state === "ANSWER_REACHED" && final) {
    capture(result.answer, howAnswered(result), result);
  } else if (result.state === "THINKING" && result.source === "ack") {
    freshSegment();
    say(t("child.ownWords"));
  } else if (result.state === "THINKING" && result.source === "stumble") {
    say(t("child.keepTalking"));
  } else if (result.state === "THINKING" && reason === "done") {
    say(t("child.noWords"));
  }
  save();
}

// Asked for by voice ("help", "madad") or with the Need a clue button: the next rung, never the answer.
function giveClue() {
  const notes = entry();
  notes.helps += 1;
  notes.rung = Math.min(3, notes.rung + 1);
  showHint();
  say(t("child.clue"));
  freshSegment();
  speak(el("hint").textContent, { reply: true });
  save();
}

// Nothing heard and no Wispr means the words were typed.
const howAnswered = (result) => (!result?.heard && !config.wispr ? "typed" : "voice");

function capture(answer, how, result) {
  const notes = entry();
  const full = [previousAnswer, answer].filter(Boolean).join(" ").trim();
  if (!full) return;
  previousAnswer = "";
  Object.assign(notes, { answer: full, how });
  if (result) {
    Object.assign(notes, { heard: result.heard, cleaned: result.cleaned, heardBy: result.heard_by,
      diff: result.diff, prompted: Boolean(result.prompted) });
    notes.fillers += result.fillers_heard;
    notes.selfCorrections += result.self_corrections;
  }
  endListening();
  paste.clear();
  save();
  saveSessionOnline();   // family account only; never waits
  showCaptured(full);
  el("anchor").hidden = true;
  speak(t("child.savedSpoken"), { reply: true });
  say("");
}

function go(step) {
  previousAnswer = "";
  endListening();
  if (index + step >= deck.length) {
    location.href = "/sheet";
    return;
  }
  index = Math.max(0, index + step);
  entry();
  render();
}

function openBreak() {
  endListening();       // discard this turn and any late paste
  paste.clear();
  el("break").hidden = false;
  el("breakButton").classList.remove("nudge");
  markFirst("firstBreakMs");
  el("resume").focus();
  speak(t("child.breakSpoken"), { reply: true });
}

let sendingFor = -1;    // the turn whose "I'm done" is in flight

async function sendDone() {
  const mine = turnId;
  if (sendingFor === mine) return;
  sendingFor = mine;
  try { await check(true, "done"); } finally { if (sendingFor === mine) sendingFor = -1; }
}

async function done() {
  if (!listener && !dictation.value.trim()) return;
  if (config.wispr && !dictation.value.trim()) {
    say(wisprHow("child.onceMore"));
    const mine = turnId;
    setTimeout(() => { if (mine === turnId) el("without").hidden = false; }, 4000);
    return;
  }
  await sendDone();
}

function toggle(button) {
  const on = button.getAttribute("aria-pressed") !== "true";
  button.setAttribute("aria-pressed", String(on));
  return on;
}

function holdToLeave(button) {
  let timer;
  const cancel = () => clearTimeout(timer);
  button.addEventListener("pointerdown", () => {
    timer = setTimeout(() => { location.href = "/"; }, 2000);
  });
  ["pointerup", "pointerleave", "pointercancel", "keyup", "blur"].forEach((e) => button.addEventListener(e, cancel));
  // Holding Enter or Space works the same way for keyboard users.
  button.addEventListener("keydown", (event) => {
    if (event.repeat || !["Enter", " "].includes(event.key)) return;
    timer = setTimeout(() => { location.href = "/"; }, 2000);
  });
}

function wire() {
  // Buttons used during a turn must not take focus away from the Wispr field.
  for (const id of ["done", "keep", "without", "pictures", "clue"]) {
    el(id).addEventListener("mousedown", (e) => e.preventDefault());
  }
  el("start").onclick = startTurn;
  el("done").onclick = done;
  el("without").onclick = () => { el("without").hidden = true; sendDone(); };
  el("typeToggle").onclick = () => {
    showTyping(el("typing").hidden);
    if (!el("typing").hidden) dictation.focus();
  };
  // Typing without the microphone still needs a way to finish.
  dictation.addEventListener("input", syncDone);
  el("keep").onclick = () => capture(lastResult?.answer, howAnswered(lastResult), lastResult);
  el("again").onclick = () => { entry().answer = ""; previousAnswer = ""; save(); render(); };
  el("pictures").onclick = () => showChoices(entry().rung >= 3
    ? card().scaffolding_ladder.rung_3_narrow_choices : undefined);
  el("read").onclick = () => speak(card().question_literal);
  el("clue").onclick = giveClue;
  el("next").onclick = () => go(1);
  el("more").onclick = () => { previousAnswer = entry().answer; startTurn(); };
  el("back").onclick = () => go(-1);
  el("breakButton").onclick = openBreak;
  el("resume").onclick = () => { el("break").hidden = true; render(); el("start").focus(); };
  el("mute").onclick = (e) => {
    const on = toggle(e.target);
    if (on) Voice.stop();
    store.set("mute", on);
  };
  el("slower").onclick = (e) => store.set("slower", toggle(e.target));
  el("still").onclick = (e) => {
    const on = toggle(e.target);
    document.body.classList.toggle("still", on);
    store.set("still", on);
  };
  for (const id of ["mute", "slower"]) {   // remembered, like Freeze motion
    if (store.get(id, false)) el(id).setAttribute("aria-pressed", "true");
  }
  if (store.get("still", false)) {     // Freeze motion is remembered
    el("still").setAttribute("aria-pressed", "true");
    document.body.classList.add("still");
  }
  // The voice bar follows the speaker's level; nothing else on this screen moves by itself.
  window.addEventListener("ek:level", ({ detail }) => {
    if (!listener) return;
    el("voicebar").firstElementChild.style.transform = `scaleX(${Math.min(1, Math.max(0.04, detail.level * 14))})`;
  });
  // A child needs the 2-second hold so setup is not opened by accident; an independent learner does not.
  if (thirdParty) el("grownups").onclick = () => { location.href = "/"; };
  else holdToLeave(el("grownups"));
  window.addEventListener("focus", () => { if (listener) focusDictation(); });
  if (!thirdParty) {
    for (const type of ["paste", "drop"]) {
      dictation.addEventListener(type, (e) => { e.preventDefault(); say(WISPR_OFF()); });
    }
  }
  el("dictationLabel").textContent = t(thirdParty ? "child.answerAdult" : "child.typeLabel");
}

// Break reminder, if an adult approved one (educator view): once, gently, never mid-answer.
function remindBreak() {
  const minutes = Number(config.breakAfter) || 0;
  const meta = sessionMeta();
  if (!minutes || meta.reminded) return;
  const wait = Date.parse(meta.startedAt) + minutes * 60_000 - Date.now();
  setTimeout(function nudge() {
    if (!el("break").hidden) return;                         // already on a break
    if (listener) { setTimeout(nudge, 5000); return; }        // wait for the answer to end
    store.set("sessionMeta", { ...sessionMeta(), reminded: true });
    el("breakButton").classList.add("nudge");
    say(t("child.breakOffer"));
    speak(t("child.breakOffer"), { reply: true });
  }, Math.max(0, wait));
}

async function begin() {
  if (new URLSearchParams(location.search).has("demo")) return;   // being redirected
  deck = store.get("deck", []);
  log = store.get("session", []).map((e, i) => (e && e.question === deck[i]?.question_literal ? e : undefined));
  const unfinished = deck.findIndex((_, i) => !log[i]?.answer);
  index = Math.max(0, unfinished < 0 ? deck.length - 1 : unfinished);
  // The approval gate is enforced here too: typing /child must not skip the parent's check.
  if (!deck.length || deck.some((c) => c.parent_approved !== true)) {
    location.href = "/";
    return;
  }
  // Independent mode (16+) gets plainer, grown-up wording and a less childlike look.
  if (thirdParty) {
    document.body.dataset.learnerMode = "adult";
    el("questionsLabel").dataset.i18n = "child.questionsAdult";
    el("breakLabel").dataset.i18n = "child.breakAdult";
    el("read").querySelector("span").dataset.i18n = "child.readAdult";
    el("grownups").dataset.i18n = "child.setupAdult";
    applyI18n();
  }
  wire();
  entry();
  render();
  await checkAi();
  if (navigator.userActivation && !navigator.userActivation.hasBeenActive) {
    say(t(thirdParty ? "child.tapReadAdult" : "child.tapRead"));
  }
  remindBreak();   // after the opening words, so it is not written over
}

window.addEventListener("DOMContentLoaded", begin);
