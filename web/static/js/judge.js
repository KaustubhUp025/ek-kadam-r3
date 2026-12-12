// Judge view: simulated speech goes to the real engine; the path shows which rule fired.
// Requests use plain fetch, without the access code, so they never wake the GPU.
const SCENARIOS = [
  { label: "“Answer bata do”", card: 1, heard: "answer… answer bata do" },
  { label: "Drifts to cricket", card: 0, heard: "mujhe cricket bahut pasand hai… Virat Kohli… Virat Kohli six maarta hai" },
  { label: "Repeats the question", card: 1, heard: "save water at home" },
  { label: "Parent’s known phrase", card: 1, heard: "chhota bheem time",
    phrases: [{ phrase: "chhota bheem", action: "break" }] },
  { label: "Answers in Hinglish", card: 0, heard: "plants ko sunlight chahiye khana banane ke liye", final: true },
  // Written by us: cleanup turns "sunlight" into "some light", and the card's keywords repair it.
  { label: "Cleanup mishears a word", card: 0, final: true,
    heard: "umm… p-plants… plants ko sunlight chahiye… matlab… khana banane ke liye",
    cleaned: "Plants ko some light chahiye khana banane ke liye." },
  { label: "Pauses to think", card: 0, heard: "umm…… uh……" },
];

// In the engine's own order (web/app/engine.py, classify).
const STAGES = [
  { id: "words", ask: "Has anything been said yet?", detail: (f) => `${f.content_words} meaningful words` },
  { id: "help", ask: "Is the learner asking for the answer?", detail: () => "English, Hinglish and Hindi phrasings" },
  { id: "phrase", ask: "A parent’s phrase, or “stop” or “nahi”?",
    detail: (f) => (f.parent_phrase ? `Matched “${f.parent_phrase}”` : "Phrases this learner repeats, and bare refusals") },
  { id: "echo", ask: "Are they repeating the question?",
    detail: (f) => `${Math.round(f.echo_overlap * 100)}% of the words are the question’s; the limit is ${Math.round(f.echo_threshold * 100)}%` },
  { id: "idea", ask: "Is there an idea of their own?",
    detail: (f) => (f.new_idea ? "Yes: an answer word the question did not contain" : "No answer word beyond the question’s") },
  { id: "model", ask: "AI label, when the speech service is on", detail: () => "May return only a label. Off on this page." },
  { id: "drift", ask: "Have they wandered off the card?",
    detail: (f) => `${f.drift_min_words} or more words with none from this card` },
  { id: "otherwise", ask: "Otherwise", detail: () => "Finished talking: keep the words. Still talking: wait." },
];

const VERDICTS = {
  THINKING: "Wait. Change nothing.",
  ECHOLALIA: "Echo: offer pictures, not a correction.",
  OFF_TOPIC_DRIFT: "Drift: quietly point back to the question.",
  HELP_REQUEST: "Help: one smaller step, never the answer.",
  ANSWER_REACHED: "Their attempt: keep it, unmarked.",
};

let cards = [];
let hintCard = null;
let rung = 0;
let request = 0;

function showPath(found) {
  const path = el("path");
  path.textContent = "";
  const fired = STAGES.findIndex((s) => s.id === found?.fired);
  STAGES.forEach((stage, i) => {
    const status = fired < 0 ? "" : i === fired ? "fired" : stage.id === "model" ? "skipped"
      : i < fired ? "passed" : "skipped";
    const verdict = status === "fired"
      ? (found.source === "refusal" ? (found.action === "break" ? "Wants to stop: open the break screen."
          : "A no: offer pictures. Nothing is kept as an answer.")
        : found.state === "ECHOLALIA" && found.action === "break"
          ? (STAGES[fired].id === "phrase" ? "Known phrase: open the break screen." : "Echo: open the break screen.")
          : VERDICTS[found.state]) : null;
    path.append(make("li", { class: status, style: `--i: ${i}` },
      make("b", {}, stage.ask),
      make("small", {}, found && stage.id !== "model" && status !== "skipped" ? stage.detail(found.facts)
        : stage.id === "model" ? stage.detail() : status === "skipped" ? "Not reached" : ""),
      verdict ? make("span", { class: "verdict" }, verdict) : null));
  });
}

function question(card, marks) {
  const node = el("childQuestion");
  node.textContent = "";
  if (!marks.length) { node.textContent = card.question_literal; return; }
  const escaped = marks.map((m) => m.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  card.question_literal.split(new RegExp(`(${escaped.join("|")})`, "i")).forEach((part) => {
    const hit = marks.some((m) => m.toLowerCase() === part.toLowerCase());
    node.append(hit ? make("mark", {}, part) : part);
  });
}

function choices(card, labels) {
  const shown = labels?.length ? card.tap_choices.filter((c) => labels.includes(c.label)) : card.tap_choices;
  return make("div", { class: "choices" }, ...shown.map((c) => make("button", { type: "button",
    onclick: () => {
      el("childView").replaceChildren(make("h3", {}, "Your answer is saved ✓"),
        make("p", { class: "answer" }, c.label), make("p", { class: "muted" }, "One tap is a complete answer."));
      if (el("sound").checked) Voice.play("Your answer is saved.");
    } }, c.icon ? make("img", { src: ICONS[c.icon] || ICONS.star, alt: "" }) : null, c.label)));
}

// What the app says aloud for a result, or null when the right thing is silence.
// `rung` is the hint step already reached for this card.
function replyLine(card, result) {
  if (result.state === "HELP_REQUEST") {
    return rung === 1 ? "I will not say the answer. Look at the coloured words."
      : card.scaffolding_ladder.rung_2_similar_example || "Read the question once more, slowly.";
  }
  if (result.state === "ECHOLALIA") {
    if (result.action === "break") return "Break time. There is no hurry.";
    const pictures = card.tap_choices.length > 0;
    if (result.source === "refusal") {
      return pictures ? "That's okay. Tap a picture, or take a break." : "That's okay. You can take a break.";
    }
    return pictures ? "I heard you say the question. Now tell me your answer, or tap a picture." : "I heard you say the question. Now tell me your answer.";
  }
  if (result.state === "OFF_TOPIC_DRIFT") return `Let's come back to: ${card.question_literal}`;
  if (result.state === "ANSWER_REACHED") return "Your answer is saved.";
  return result.source === "stumble" ? "You can keep talking. I am waiting." : null;
}

// The same messages the child screen shows (js/turn.js).
function showChild(card, result) {
  const view = el("childView");
  view.textContent = "";
  const add = (...nodes) => view.append(...nodes);
  const ladder = card.scaffolding_ladder;
  question(card, card === hintCard && rung >= 1 ? ladder.rung_1_highlights : []);
  if (!result) return;
  if (result.heard) add(make("p", { class: "heard" }, `I heard: ${result.heard}`));
  if (result.state === "HELP_REQUEST") {
    add(make("p", {}, "Here is a clue."),
      make("p", { class: "note" }, rung === 1 ? "I will not say the answer. Look at the coloured words."
        : ladder.rung_2_similar_example || "Read the question once more, slowly."));
    if (rung >= 3) add(choices(card, ladder.rung_3_narrow_choices));
    add(make("p", { class: "muted" }, rung < 3 ? `Hint step ${rung} of 3. Ask again to see the next.`
      : "Hint step 3 of 3. Two choices, the learner still decides."));
  } else if (result.state === "ECHOLALIA") {
    if (result.action === "break") add(make("p", { class: "answer" }, "Break time. There is no hurry."));
    else add(make("p", {}, replyLine(card, result)), choices(card));
  } else if (result.state === "OFF_TOPIC_DRIFT") {
    add(make("p", { class: "note anchor" }, `Let's come back to: ${card.question_literal}`));
  } else if (result.state === "ANSWER_REACHED") {
    add(make("h3", {}, "Your answer is saved ✓"), make("p", { class: "answer" }, result.answer),
      make("p", { class: "muted" }, "Their words, not marked right or wrong. They can say it again."));
  } else {
    add(make("p", { class: "muted" }, result.source === "stumble" ? "You can keep talking. I am waiting."
      : "Nothing changes. The app keeps waiting."));
  }
}

const plain = (w) => w.toLowerCase().replace(/[.,!?।]/g, "");

function words(id, text, mark = () => "") {
  const node = el(id);
  node.textContent = "";
  if (!text) { node.textContent = "None"; return; }
  text.split(/\s+/).forEach((w) => node.append(make("span", { class: `word ${mark(plain(w))}` }, w)));
}

function showRecord(result) {
  el("record").hidden = false;
  // Colour only where the two transcripts disagreed (from the engine's own diff).
  const set = (pick) => new Set(result.diff.flatMap((d) => pick(d).split(/\s+/).filter(Boolean).map(plain)));
  const removed = set((d) => (d.op === "delete" ? d.heard : ""));
  const heardDiffers = set((d) => (d.op === "replace" ? d.heard : ""));
  const cleanedDiffers = set((d) => d.cleaned);
  const kept = set((d) => (d.op === "replace" ? d.chosen : ""));
  words("recHeard", result.heard, (w) => (removed.has(w) ? "dropped" : heardDiffers.has(w) ? "differs" : ""));
  words("recCleaned", result.cleaned, (w) => (cleanedDiffers.has(w) ? "differs" : ""));
  if (result.state === "ANSWER_REACHED") words("recAnswer", result.answer, (w) => (kept.has(w) ? "kept" : ""));
  else el("recAnswer").textContent = "Nothing. This turn is not an answer, so it is not saved.";
  el("recNote").textContent = result.diff.length
    ? "Where the two disagreed, the card’s keywords chose between them. No new word is ever added."
    : "No word in the record was added by the app.";
}

async function send(url, options) {
  const response = await fetch(url, options).catch(() => {
    throw new Error("The app server did not answer. Check the connection and try again.");
  });
  if (!response.ok) {
    throw new Error(response.status === 429 ? "Too many tries in a minute. Wait a moment, then send again."
      : `The engine did not reply (${response.status}). Send again.`);
  }
  return response.json();
}

// Before a card's first turn: its question, no result, no path.
function resetLab(card) {
  request += 1;
  el("said").textContent = "Waiting for the learner.";
  showChild(card);
  showPath(null);
  el("record").hidden = true;
  el("verdictLine").hidden = true;
  el("labError").hidden = true;
  press(null);
}

// An example or your own words: hear the child line, then the app's reply.
async function act(card, options, child = false) {
  stopTour();
  Voice.stop();
  const mine = request + 1;
  const pending = run(card, options);
  if (child && el("sound").checked) await Voice.play(options.heard, { who: "child" });
  const result = await pending;
  if (result && mine === request && el("sound").checked) {
    const reply = replyLine(card, result);
    if (reply) await Voice.play(reply);
  }
}

// During the tour, lift the page just enough that the learner's last line sits above the bar.
function clearTourBar() {
  if (!document.body.classList.contains("touring") || el("tourBar").hidden) return;
  const hidden = el("childView").getBoundingClientRect().bottom - el("tourBar").getBoundingClientRect().top + 12;
  if (hidden > 0) scrollBy(0, hidden);
}

async function run(card, { heard, cleaned = "", final = false, phrases = [], spoken = false }) {
  const mine = ++request;
  el("labError").hidden = true;
  el("said").textContent = `${spoken ? "You said" : "Simulated speech"}: “${heard}”`;
  const body = new FormData();
  body.append("card", JSON.stringify(card));
  body.append("browser_text", heard);
  body.append("cleaned", cleaned);
  body.append("echo_phrases", JSON.stringify(phrases));
  body.append("final", final);
  const explain = (text) => send("/api/explain", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ card, text, final, echo_phrases: phrases }) });
  try {
    const result = await send("/api/turn", { method: "POST", body });
    let found = await explain(result.answer);
    // The engine also checks the raw transcript: cleanup can remove a repeat or a plea for help.
    if (found.state !== result.state && result.heard) found = await explain(result.heard);
    if (mine !== request) return;
    if (card !== hintCard) { hintCard = card; rung = 0; }
    if (result.state === "HELP_REQUEST") rung = rung >= 3 ? 1 : rung + 1;
    showChild(card, result);
    showPath(found);
    showRecord(result);
    el("verdictLine").textContent = el("path").querySelector(".verdict")?.textContent || "";
    el("verdictLine").hidden = !el("verdictLine").textContent;
    // Keep cause and effect on one screen; on a phone during the tour, show the learner's card.
    const narrowTour = document.body.classList.contains("touring") && innerWidth < 860;
    (narrowTour ? document.querySelector(".screen .question-card") : el("scenarios")).scrollIntoView({ block: "start" });
    clearTourBar();
    return result;
  } catch (error) {
    if (mine !== request) return;
    // Never leave the previous result on screen as if it answered this one.
    showPath(null);
    showChild(card);
    el("record").hidden = true;
    el("verdictLine").hidden = true;
    el("labError").textContent = error.message;
    el("labError").hidden = false;
    el("labError").scrollIntoView({ block: "nearest" });
  }
  return null;
}

// While "Say it yourself" listens, a bar follows the microphone level. If the level cannot be
// read, speech recognition still works without it.
let meter = null;
async function listening(on) {
  meter?.stop();
  meter = null;
  el("speakBar").hidden = true;
  if (!on || !navigator.mediaDevices?.getUserMedia) return;
  const mine = (meter = { stop() { this.stopped = true; } });
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { return; }
  const context = new AudioContext();
  const analyser = context.createAnalyser();
  analyser.fftSize = 1024;
  context.createMediaStreamSource(stream).connect(analyser);
  const samples = new Float32Array(analyser.fftSize);
  const bar = el("speakBar").firstElementChild;
  const timer = setInterval(() => {
    analyser.getFloatTimeDomainData(samples);
    let sum = 0;
    for (const sample of samples) sum += sample * sample;
    bar.style.transform = `scaleX(${Math.min(1, Math.max(0.04, Math.sqrt(sum / samples.length) * 14))})`;
  }, 100);
  mine.stop = () => {
    clearInterval(timer);
    stream.getTracks().forEach((track) => track.stop());
    context.close().catch(() => {});
    bar.style.transform = "";
  };
  if (mine.stopped || meter !== mine) { mine.stop(); return; }
  el("speakBar").hidden = false;
}

// Optional real voice for adults trying the page. The chips work without it.
function setUpSpeech() {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Recognition) return;
  el("speakRow").hidden = false;
  let active = null;
  el("speak").onclick = () => {
    if (active) { active.stop(); return; }
    stopTour();
    Voice.stop();
    const recognition = new Recognition();
    recognition.lang = el("speakLang").value;
    const card = cards[el("ownCard").value];
    const note = el("speakNote");
    let heard = "";
    recognition.onresult = (event) => { heard = [...event.results].map((r) => r[0].transcript).join(" ").trim(); };
    recognition.onerror = () => { note.textContent = "The microphone or speech service did not work. Use the buttons or type."; };
    recognition.onend = () => {
      active = null;
      listening(false);
      el("speak").textContent = "Say it yourself";
      if (!heard) {
        if (note.textContent.startsWith("Listening")) note.textContent = "Nothing was heard. Press to try again.";
        return;
      }
      note.textContent = "Sent. Press again to say something else.";
      press(null);
      act(card, { heard, final: true, spoken: true });
    };
    active = recognition;
    el("speak").textContent = "Stop listening";
    note.textContent = `Listening. Answer, or ask for the answer: “${card.question_literal}”`;
    recognition.start();
    listening(true);
  };
}

function press(button) {
  for (const other of el("scenarios").children) other.setAttribute("aria-pressed", String(other === button));
}

async function begin() {
  showPath(null);
  try {
    cards = (await send("/api/samples")).find((d) => d.id === "class4-evs").cards;
  } catch (error) {
    el("labError").textContent = error.message;
    el("labError").hidden = false;
    return;
  }
  showChild(cards[0]);
  SCENARIOS.forEach((scenario) => {
    const button = make("button", { type: "button", "aria-pressed": "false" }, scenario.label);
    button.addEventListener("click", () => {
      press(button);
      el("ownText").value = "";
      el("ownCard").value = scenario.card;
      act(cards[scenario.card], scenario, true);
    });
    el("scenarios").append(button);
  });
  cards.forEach((card, i) => el("ownCard").append(make("option", { value: i }, card.question_literal)));
  el("ownCard").onchange = () => { showChild(cards[el("ownCard").value]); showPath(null); el("record").hidden = true; el("verdictLine").hidden = true; };
  setUpSpeech();
  el("own").addEventListener("submit", (event) => {
    event.preventDefault();
    const heard = el("ownText").value.trim();
    if (!heard) { el("ownText").focus(); return; }
    press(null);
    act(cards[el("ownCard").value], { heard, final: true });
  });
}

window.addEventListener("DOMContentLoaded", begin);
