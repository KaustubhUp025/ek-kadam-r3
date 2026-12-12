// Parent setup: bring homework in, check the cards, hand over.
let deck = store.get("deck", []);

const list = (value) => value.split(",").map((s) => s.trim()).filter(Boolean);

function persist() { store.set("deck", deck); }

function field(labelText, value, onChange, multiline = false, speak = false) {
  const input = make(multiline ? "textarea" : "input", multiline ? { rows: 2 } : { type: "text" });
  input.value = value;
  input.addEventListener("change", () => onChange(input.value.trim()));
  const label = make("label", {}, labelText, input);
  if (!speak) return label;
  // Card edits by voice: a grown-up focuses the field and speaks with Wispr Flow (desktop app
  // shortcut, or the Android bubble). The page only sees text arriving; it never hears anything.
  const state = make("span", { class: "muted", role: "status" });
  watchForPaste(input, () => {
    state.textContent = t(cameFromWispr(input) ? "parent.fromWispr" : "parent.fromPaste");
  });
  const button = make("button", { type: "button", class: "speak-field",
    onclick: () => { armWispr(input); input.focus(); state.textContent = wisprHow("parent.speakHow"); } },
  t("parent.speakField"));
  return make("div", { class: "speakable" }, label, make("div", { class: "row" }, button, state));
}

// Cards changed after approval (this visit), so the badge can say why approval is needed again.
const editedCards = new WeakSet();

function badge(card) {
  const state = card.parent_approved ? "ok" : editedCards.has(card) ? "edited" : "draft";
  return make("span", { class: `badge ${state}` }, t(`parent.badge_${state}`));
}

function edited(card) {
  if (card.parent_approved) editedCards.add(card);
  card.parent_approved = false;
  persist();
  renderCards();
}

function cardEditor(card, number) {
  const ladder = card.scaffolding_ladder;
  const warnings = make("div", { class: "warnings" });
  postJson("/api/check", { card }).then(({ warnings: found }) => {
    found.forEach((w) => warnings.append(make("p", { class: "note" }, serverText(w))));
  }).catch(() => {});
  const approve = make("input", { type: "checkbox", checked: card.parent_approved });
  let shown;
  approve.addEventListener("change", () => {
    card.parent_approved = approve.checked;
    approve.closest(".card-item")?.classList.toggle("approved", approve.checked);
    if (approve.checked) editedCards.delete(card);
    persist();
    const next = badge(card);
    shown.replaceWith(next);
    shown = next;
  });
  shown = badge(card);

  // A card reads first as the learner will see it: the question and its picture choices.
  // Everything a parent might change sits under "Edit card", so the page stays short.
  const choices = card.tap_choices.length
    ? make("ul", { class: "chips", "aria-label": t("parent.fChoices") },
      ...card.tap_choices.map((c) => make("li", { class: "chip" }, c.label)))
    : make("p", { class: "muted" }, t("parent.noPictures"));
  const switchText = make("span", {}, t(card.parent_approved ? "parent.approveSwitch" : "parent.toApprove"));
  approve.addEventListener("change", () => { switchText.textContent = t(approve.checked ? "parent.approveSwitch" : "parent.toApprove"); });
  approve.classList.add("switch");
  approve.setAttribute("aria-label", t("parent.checked").trim());

  return make("article", { class: `card-item margin-rule${card.parent_approved ? " approved" : ""}` },
    make("header", { class: "card-head" },
      make("span", { class: "card-n" }, t("parent.cardN", { n: number + 1, subject: card.subject })), shown),
    make("p", { class: "card-q" }, card.question_literal),
    choices,
    warnings,
    make("footer", { class: "card-foot" },
      make("details", { class: "edit" },
        make("summary", {}, t("parent.editCard")),
        make("div", { class: "edit-body" },
          field(t("parent.fQuestion"), card.question_literal, (v) => { card.question_literal = v; edited(card); }, true, true),
          make("div", { class: "grid2" },
            field(t("parent.fChoices"), card.tap_choices.map((c) => c.label).join(", "),
              (v) => {
                card.tap_choices = list(v).slice(0, 3).map((label) =>
                  card.tap_choices.find((c) => c.label === label) || { label, icon: "star" });
                edited(card);
              }),
            // Each line is one idea the answer must contain; any word on that line counts for it.
            field(t("parent.fWords"),
              card.concept_rubric.required.map((group) => group.join(", ")).join("\n"),
              (v) => {
                card.concept_rubric.required = v.split("\n").map(list).filter((g) => g.length).slice(0, 5);
                edited(card);
              }, true, true),
            field(t("parent.fExample"), ladder.rung_2_similar_example,
              (v) => { ladder.rung_2_similar_example = v; edited(card); }, true, true),
            field(t("parent.fNarrow"), ladder.rung_3_narrow_choices.join(", "),
              (v) => { ladder.rung_3_narrow_choices = list(v).slice(0, 2); edited(card); })),
          // Removing is kept away from the everyday controls.
          make("div", { class: "remove-row" }, make("button", { type: "button", class: "quiet caution",
            onclick: () => { deck.splice(number, 1); persist(); renderCards(); } }, t("parent.remove"))))),
      make("label", { class: "approve" }, switchText, approve)));
}

function renderCards() {
  el("noCards").hidden = deck.length > 0;
  el("approveAll").hidden = !deck.length;
  el("cards").textContent = "";
  deck.forEach((card, i) => el("cards").append(cardEditor(card, i)));
}

function setDeck(cards, message) {
  deck = cards;
  persist();
  renderCards();
  el("ingestStatus").textContent = message;
}

// Paint the top strip of a photo black on this phone, so the name never leaves it (D33).
// Returns null when the browser cannot open the file (PDF, HEIC): then nothing is sent.
const TOP_STRIP = 0.15;
async function hideTopStrip(file) {
  if (!file.type.startsWith("image/")) return null;
  let bitmap;
  try { bitmap = await createImageBitmap(file); } catch { return null; }
  const scale = Math.min(1, 3000 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const pen = canvas.getContext("2d");
  pen.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  pen.fillStyle = "#000";
  pen.fillRect(0, 0, canvas.width, Math.ceil(canvas.height * TOP_STRIP));
  bitmap.close?.();
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
  return blob ? new File([blob], "homework.jpg", { type: "image/jpeg" }) : null;
}

async function compile(request) {
  el("ingestStatus").textContent = t("parent.making");
  try {
    const result = await request();
    const messages = { model: t("parent.madeModel"), page: t("parent.madePage"), rules: t("parent.madeRules") };
    const dropped = result.dropped ? t("parent.dropped", { n: result.dropped }) : "";
    if (!result.cards.length) {
      el("ingestStatus").textContent = t("parent.noQuestions");
      return;
    }
    setDeck(result.cards, messages[result.engine] + dropped);
    // Show what was read from a photo, so a parent can spot a wrong reading.
    el("readBox").hidden = !result.transcript?.length;
    el("readText").textContent = (result.transcript || []).join("\n");
  } catch (error) {
    el("ingestStatus").textContent = serverText(error.message);
  }
}

function readEchoPhrases() {
  return el("echo").value.split("\n").map((line) => {
    const [phrase, action] = line.split("=").map((s) => s.trim());
    return phrase ? { phrase, action: action === "break" ? "break" : "choices" } : null;
  }).filter(Boolean);
}

let aiState = "";
let statusTimer;
let sentCode = "";

function keepSettings() {
  el("patienceLabel").textContent = t("parent.patience", { n: el("patience").value });
  const speaker = el("older").checked ? "older" : "under16";
  el("confirmed").disabled = speaker !== "older";
  if (speaker !== "older") el("confirmed").checked = false;
  const allowed = thirdPartyVoiceAllowed({ speaker, confirmed: el("confirmed").checked });
  el("wispr").disabled = !allowed;
  if (!allowed) el("wispr").checked = false;
  el("browserSpeech").disabled = speaker === "older";
  saveSettings({ browserSpeech: el("browserSpeech").checked,
    patience: Number(el("patience").value), speaker,
    confirmed: el("confirmed").checked, wispr: el("wispr").checked,
    echoPhrases: readEchoPhrases(), code: el("code").value });
  voiceNote();
}

// Can the child speak? Ours when ready; Chrome's only where the parent has allowed it.
function voiceReady() {
  const current = settings();
  if (!current.consentAt) return false;   // no voice of any kind before the parent agrees
  if (aiState === "ready" || (thirdPartyVoiceAllowed(current) && current.wispr)) return true;
  return hasBrowserSpeech()
    && (thirdPartyVoiceAllowed(current) || childBrowserSpeechAllowed(current));
}

function voiceNote() {
  el("startSession").textContent = t(voiceReady() ? "parent.start" : "parent.startTap");
  const show = el("under16").checked && aiState && aiState !== "ready";
  el("voiceNote").hidden = !show;
  if (!show) return;
  const why = t(aiState === "waking" ? "parent.whyWaking"
    : aiState === "unreachable" ? "parent.whyUnreachable"
    : settings().codeRejected ? "parent.whyRejected"
      : aiState === "locked" ? "parent.whyLocked" : "parent.whyOff");
  if (el("browserSpeech").checked && !hasBrowserSpeech()) {
    el("voiceNote").textContent = t("parent.noBrowserSpeech", { why });
    return;
  }
  el("voiceNote").textContent = el("browserSpeech").checked
    ? t("parent.untilReady", { why }) : t("parent.cannotSpeak", { why });
}

async function showStatus() {
  clearTimeout(statusTimer);
  const words = { ready: t("parent.aiReady"), waking: t("parent.aiWaking"), locked: t("parent.aiLocked"),
    not_configured: t("parent.aiOff") };
  try {
    const status = await api("/api/status");
    el("aiStatus").textContent = words[status.ai];
    aiState = status.ai;
    el("voiceOwn").hidden = status.hears_with === "gemini";   // bake-off mode sends speech to Gemini
    if (status.ai === "locked" && settings().code) saveSettings({ codeRejected: true });
    voiceNote();
    el("codeRow").hidden = !(status.needs_code || status.ai === "locked");
    if (status.ai === "waking") statusTimer = setTimeout(showStatus, 10000);
  } catch (error) {
    aiState = "unreachable";
    el("aiStatus").textContent = error.message ? serverText(error.message) : t("parent.unreachable");
    voiceNote();
    statusTimer = setTimeout(showStatus, 15000);
  }
}

// Parent consent (slice 4, Neon's EN/HI copy): voice of any kind stays off until it is given.
// Stored with the time; one tap turns voice off again; "Delete all progress" wipes answers and notes.
function showConsent() {
  const at = settings().consentAt;
  el("consentBox").checked = Boolean(at);
  el("voiceOff").hidden = !at;
  el("consentState").textContent = at
    ? t("consent.given", { date: new Date(at).toLocaleDateString(lang() === "hi" ? "hi-IN" : "en-IN",
      { day: "numeric", month: "long", year: "numeric" }) })
    : t("consent.needed");
  voiceNote();
}

function wireConsent() {
  el("consentBox").addEventListener("change", () => {
    saveSettings({ consentAt: el("consentBox").checked ? new Date().toISOString() : "" });
    showConsent();
  });
  el("voiceOff").onclick = () => {
    saveSettings({ consentAt: "" });
    showConsent();
    el("consentState").textContent = t("consent.turnedOff");
  };
  let armed = false;   // two taps, never a browser dialog
  el("deleteAll").onclick = () => {
    if (!armed) {
      armed = true;
      el("deleteAll").textContent = t(typeof account === "function" && account() ? "consent.deleteConfirmAccount" : "consent.deleteConfirm");
      setTimeout(() => { armed = false; el("deleteAll").textContent = t("consent.delete"); }, 6000);
      return;
    }
    armed = false;
    for (const key of ["session", "demoSession", "sessionNotes", "demoSessionNotes", "copied", "sessionMeta"]) store.remove(key);
    el("deleteAll").textContent = t("consent.delete");
    el("lastSheet").hidden = true;
    el("consentState").textContent = t("consent.deleted");
    // Signed in: the family account's copy goes too (the family, PIN and links stay).
    if (typeof account === "function" && account()) {
      accountApi("/api/sessions", { method: "DELETE" })
        .then(() => { el("consentState").textContent = t("consent.deletedAccount"); })
        .catch(() => { el("consentState").textContent = t("consent.deletedAccountFailed"); });
    }
  };
}

function switchLanguage() {
  saveSettings({ lang: lang() === "hi" ? "en" : "hi" });
  applyI18n();
  window.dispatchEvent(new Event("ek:lang"));
  renderCards();
  keepSettings();
  showConsent();
  showStatus();
}

const sampleName = (sample) => (I18N[`sample.${sample.id}`] ? t(`sample.${sample.id}`) : sample.title);

async function begin() {
  el("langToggle").onclick = switchLanguage;
  wireConsent();
  const current = settings();
  el("patience").value = current.patience;
  el(current.speaker === "older" ? "older" : "under16").checked = true;
  el("confirmed").checked = current.confirmed;
  el("wispr").checked = current.wispr;
  el("browserSpeech").checked = current.browserSpeech;
  el("code").value = current.code;
  sentCode = current.code;
  el("echo").value = current.echoPhrases
    .map((p) => (p.action === "break" ? `${p.phrase} = break` : p.phrase)).join("\n");
  el("shortcut").textContent = shortcutName();
  keepSettings();
  ["patience", "under16", "older", "confirmed", "browserSpeech", "wispr", "echo"].forEach((id) => el(id).addEventListener("input", keepSettings));
  // Not on every keystroke: half-typed codes would count as wrong guesses.
  const useCode = () => {
    if (el("code").value === sentCode) return;   // paste and change both fire
    sentCode = el("code").value;
    saveSettings({ codeRejected: false });
    keepSettings();
    showStatus();
  };
  el("code").addEventListener("change", useCode);
  el("code").addEventListener("paste", () => setTimeout(useCode, 0));

  watchForPaste(el("wisprTest"), () => {
    if (!thirdPartyVoiceAllowed(settings())) {
      el("wisprResult").textContent =
        t("parent.wisprWorksU16");
      return;
    }
    el("wisprResult").textContent = t("parent.wisprArrived");
    el("wispr").checked = true;
    keepSettings();
  });

  // The tap must visibly do something: the box lights up and says what to do next.
  el("dictate").onclick = () => {
    el("text").classList.add("wispr-ready");
    el("text").focus();
    el("ingestStatus").textContent = wisprHow("parent.dictateHow");
  };
  el("text").addEventListener("blur", () => el("text").classList.remove("wispr-ready"));
  el("compile").onclick = () => compile(() => postJson("/api/compile/text", { text: el("text").value }));
  el("hideTop").checked = settings().hideTop;
  el("hideTop").onchange = () => saveSettings({ hideTop: el("hideTop").checked });
  el("file").onchange = async () => {
    if (!el("file").files.length) return;
    let file = el("file").files[0];
    el("sentBox").hidden = true;
    if (el("hideTop").checked) {
      const masked = await hideTopStrip(file);
      if (!masked) {   // never send the unmasked page when the parent asked for the strip hidden
        el("ingestStatus").textContent = t("parent.cannotMask");
        el("file").value = "";
        return;
      }
      file = masked;
      el("sentPhoto").src = URL.createObjectURL(masked);
      el("sentBox").hidden = false;
    }
    const body = new FormData();
    body.append("file", file);
    compile(() => api("/api/compile/file", { method: "POST", body }));
  };
  el("approveAll").onclick = () => { deck.forEach((c) => { c.parent_approved = true; }); persist(); renderCards(); };
  el("wordlist").onclick = async () => {
    const words = [...new Set(deck.flatMap((c) => c.ncert_keywords))].join(", ");
    if (!words) { el("wordStatus").textContent = t("parent.addFirst"); return; }
    try { await navigator.clipboard.writeText(words); el("wordStatus").textContent = t("parent.copied", { words }); }
    catch { el("wordStatus").textContent = words; }
  };
  el("startSession").onclick = () => {
    if (!deck.length) el("startStatus").textContent = t("parent.needDeck");
    else if (deck.some((c) => !c.parent_approved)) el("startStatus").textContent = t("parent.needApprove");
    else if (el("older").checked && !el("confirmed").checked) {
      el("startStatus").textContent = t("parent.needAge");
    } else {
      // The button already says "Start with tap and type" when voice is not ready: one press.
      keepSettings();
      store.remove("session");
      store.remove("sessionNotes");
      store.remove("sessionMeta");   // a new session id, start time and break reminder
      location.href = "/child";
    }
  };

  renderCards();
  showConsent();
  el("lastSheet").hidden = !store.get("session", []).length;
  showStatus();
  const samples = await api("/api/samples");
  const nios = samples.find((sample) => sample.id === "nios-secondary");
  el("loadNios").hidden = !nios;
  if (nios) el("loadNios").onclick = () => setDeck(nios.cards, t("parent.loaded", { title: sampleName(nios) })
    + (el("under16").checked ? t("parent.olderSample") : ""));
  samples.forEach((sample) => el("samples").append(make("button", {
    // Age belongs to the learner, not the homework: say so, never switch the mode for them.
    type: "button", onclick: () => setDeck(sample.cards, t("parent.loaded", { title: sampleName(sample) })
      + (sample.id === "nios-secondary" && el("under16").checked ? t("parent.olderSample") : "")),
  }, t("parent.load", { title: sampleName(sample) }))));
}

window.addEventListener("DOMContentLoaded", begin);
