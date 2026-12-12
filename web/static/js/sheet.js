// End of session: the child's own words in short lines, then notes for adults.
const key = new URLSearchParams(location.search).has("demo") ? "demoSession" : "session";
const entries = store.get(key, []).filter(Boolean);

function lines(text, size = 6) {
  const words = text.split(/\s+/);
  const out = [];
  for (let i = 0; i < words.length; i += size) out.push(words.slice(i, i + size).join(" "));
  return out;
}

// Support level per answer, in plain words (no clinical labels).
function support(e) {
  if (!e.answer) return "notFinished";
  if (e.prompted) return "prompted";
  if (e.rung > 0 || e.helps > 0) return "withHint";
  return "independent";
}

function headline() {
  const done = entries.filter((e) => e.answer).length;
  const count = (level) => entries.filter((e) => support(e) === level).length;
  return t("sheet.headline", { done, all: entries.length, ind: count("independent"),
    hint: count("withHint"), prompt: count("prompted") });
}

function sum(name) { return entries.reduce((total, e) => total + (e[name] || 0), 0); }

function totals() {
  const voice = entries.filter((e) => e.how === "voice").length;
  const tap = entries.filter((e) => e.how === "tap").length;
  const typed = entries.filter((e) => e.how === "typed").length;
  const prompted = entries.filter((e) => e.prompted).length;
  return t("sheet.totals", { voice, typed, tap, redirects: sum("redirects"), echoes: sum("echoes"),
    helps: sum("helps"), pauses: sum("pauses"), prompted });
}

function howText(e) {
  return e.how ? t({ voice: "sheet.byVoice", typed: "sheet.byTyped", tap: "sheet.byTap" }[e.how] || e.how)
    : t("sheet.notFinished");
}

// Notes for the teacher: spoken by a grown-up with Wispr Flow (or typed), saved with this session.
// On Android, Wispr's bubble writes into the box like any keyboard, so saving is always an explicit tap.
const notesKey = `${key}Notes`;
const savedNotes = () => store.get(notesKey, { text: "", wispr: false, savedAt: "" });

function summary() {
  const rows = entries.map((e, i) => `${i + 1}. ${e.question}\n   ${e.answer || "(not finished)"}`
    + ` [${t(`sheet.${support(e)}`)}; ${howText(e)}]`);
  const notes = savedNotes().text.trim();
  return `Ek Kadam homework\n${headline()}\n${rows.join("\n")}\n\n${totals()}`
    + (notes ? `\n\n${t("sheet.teacherNotes")}: ${notes}` : "");
}

function showNotesState() {
  const notes = savedNotes();
  el("notesPrint").textContent = notes.text;
  el("notesState").textContent = !notes.text ? ""
    : t(notes.wispr ? "sheet.notesSavedWispr" : "sheet.notesSaved");
}

function wireNotes() {
  const notes = savedNotes();
  el("notes").value = notes.text;
  el("notesHow").textContent = wisprHow("sheet.notesHow");
  let fromWispr = notes.wispr;
  el("speakNotes").onclick = () => {
    armWispr(el("notes"));
    el("notes").focus();
    el("notesState").textContent = wisprHow("parent.speakHow");
  };
  const arriving = watchForPaste(el("notes"), () => {
    fromWispr = cameFromWispr(el("notes"));
    el("notesState").textContent = t(fromWispr ? "sheet.notesArrived" : "sheet.notesPasted");
  });
  el("notes").addEventListener("input", () => {
    if (el("notes").value.trim() !== savedNotes().text) el("notesState").textContent = t("sheet.notesUnsaved");
  });
  el("saveNotes").onclick = () => {
    arriving.flush();
    const text = el("notes").value.trim();
    if (!text) { store.remove(notesKey); fromWispr = false; } else {
      store.set(notesKey, { text, wispr: fromWispr, savedAt: new Date().toISOString() });
    }
    showNotesState();
    syncOnline();
  };
  showNotesState();
}

// The child ticks each answer once it is in the notebook.
function copiedTick(e) {
  const id = `${key}|${e.question}|${e.answer}`;
  const box = make("input", { type: "checkbox", checked: store.get("copied", []).includes(id) });
  box.addEventListener("change", () => {
    const others = store.get("copied", []).filter((item) => item !== id);
    store.set("copied", box.checked ? [...others, id] : others);
  });
  return make("label", { class: "copied noprint" }, box, t("sheet.copiedNote"));
}

function begin() {
  if (!entries.length) {
    el("notebook").append(make("p", {}, t("sheet.noAnswers")));
    for (const id of ["print", "copy", "clear"]) el(id).hidden = true;
    el("notesBox").hidden = true;
    return;
  }
  entries.forEach((e, i) => {
    el("notebook").append(make("h2", {}, `${i + 1}. ${e.question}`));
    lines(e.answer || "—").forEach((line) => el("notebook").append(make("p", {}, line)));
    if (e.answer) el("notebook").append(copiedTick(e));
  });
  el("headline").textContent = headline();
  // Three numbers a tired parent can read at a glance; the table below has the detail.
  const count = (level) => entries.filter((e) => support(e) === level).length;
  el("tiles").replaceChildren(...[
    ["sheet.tileDone", `${entries.filter((e) => e.answer).length}/${entries.length}`, ""],
    ["sheet.independent", count("independent"), "done"],
    ["sheet.withHint", count("withHint") + count("prompted"), "now"],
  ].map(([label, value, tone]) => make("div", { class: `tile ${tone}` }, make("dt", {}, t(label)), make("dd", {}, String(value)))));
  el("totals").textContent = totals();
  const head = ["colNum", "colSupport", "colHow", "colRedirects", "colEchoes", "colClues", "colPauses",
    "colFillers", "colChanged"].map((k) => t(`sheet.${k}`));
  el("table").append(make("tr", {}, ...head.map((h) => make("th", {}, h))));
  entries.forEach((e, i) => {
    const row = [i + 1, t(`sheet.${support(e)}`), howText(e), e.redirects, e.echoes, e.rung, e.pauses, e.fillers, e.selfCorrections];
    // data-label lets each row stack as a small card on a phone.
    el("table").append(make("tr", {}, ...row.map((v, c) => make("td", { "data-label": head[c] }, String(v ?? 0)))));
  });
  entries.forEach((e, i) => {
    if (!e.cleaned || !e.heard) return;
    el("diffs").append(make("p", {}, make("b", {}, `${i + 1}. ${t("sheet.heard")}`), e.heard,
      make("br", {}), make("b", {}, t(key === "demoSession" ? "sheet.cleaned" : "sheet.wispr")),
      e.cleaned, make("br", {}), make("b", {}, t("sheet.kept")), e.answer));
  });
  wireNotes();
  if (!el("diffs").children.length) {
    el("diffs").append(make("p", { class: "muted" },
      t("sheet.diffEmpty")));
  }
}

// With a family account, the session (and its notes) is kept there too. The demo never is.
async function syncOnline() {
  if (key !== "session" || !account()) return;
  const result = await saveSessionOnline();
  if (result === "saved" || result === "failed") {
    el("onlineState").textContent = t(result === "saved" ? "sheet.savedOnline" : "sheet.notSavedOnline");
  }
}

el("print").onclick = () => window.print();
el("copy").onclick = async () => {
  try {
    await navigator.clipboard.writeText(summary());
    el("copyStatus").textContent = t("sheet.copiedWhatsApp");
  } catch {
    el("copyStatus").textContent = summary();
  }
};
el("clear").onclick = () => { store.remove(key); store.remove(notesKey); store.remove("copied"); location.reload(); };
begin();
if (entries.length) syncOnline();
