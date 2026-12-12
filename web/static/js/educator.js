// Educator view: a teacher link (#t=…, read-only) or the parent's own sign-in on this phone.
// Shows saved sessions, a plain-count profile, and changes only the parent can approve.
const fromLink = new URLSearchParams(location.hash.slice(1)).get("t");
if (fromLink) {   // keep the secret out of history and screenshots of the address bar
  sessionStorage.setItem("ek.eduToken", fromLink);
  history.replaceState(null, "", location.pathname);
}
const linkToken = () => sessionStorage.getItem("ek.eduToken");
let data = null;

const SUPPORT = ["independent", "withHint", "prompted", "notFinished"];
const SETTING_NAME = { patience: "edu.wait", breakAfter: "edu.breakAt" };
const dateText = (iso) => (iso ? new Date(iso).toLocaleDateString(lang() === "hi" ? "hi-IN" : "en-IN",
  { day: "numeric", month: "short" }) : "");
const valueText = (setting, v) => (setting === "patience" ? `${v} s`
  : v ? t("edu.minute", { m: v }) : t("edu.off"));

function supportOf(e) {
  if (!e.answer) return "notFinished";
  if (e.prompted) return "prompted";
  return e.rung > 0 || e.helps > 0 ? "withHint" : "independent";
}

function fact(label, value) {
  return [make("dt", {}, label), make("dd", {}, value)];
}

function renderProfile(p) {
  el("profNote").textContent = t("edu.profileNote", { n: p.looked_at });
  el("facts").replaceChildren(
    ...fact(t("edu.medianPause"), p.median_pause_s == null ? t("edu.none")
      : t("edu.seconds", { s: p.median_pause_s, n: p.pauses_counted })),
    ...fact(t("edu.firstBreak"), p.first_break_min == null ? t("edu.none") : t("edu.minute", { m: p.first_break_min })),
    ...fact(t("edu.firstDrift"), p.first_drift_min == null ? t("edu.none") : t("edu.minute", { m: p.first_drift_min })),
    ...fact(t("edu.wait"), valueText("patience", p.settings.patience)),
    ...fact(t("edu.breakAt"), valueText("breakAfter", p.settings.breakAfter)));
  const head = make("tr", {}, make("th", {}, t("edu.date")), ...SUPPORT.map((k) => make("th", {}, t(`sheet.${k}`))));
  el("trend").replaceChildren(head, ...p.trend.map((row) => make("tr", {}, make("td", { "data-label": t("edu.date") }, dateText(row.date)),
    ...SUPPORT.map((k) => make("td", { "data-label": t(`sheet.${k}`) }, String(row[k]))))));
  const depth = Object.entries(p.clue_depth);
  el("depth").textContent = depth.length ? depth.map(([subject, n]) => `${subject}: ${n}`).join(" · ") : t("edu.none");
}

function renderSuggestions(p, parent) {
  const box = el("suggestions");
  box.replaceChildren();
  if (!p.suggestions.length) box.append(make("p", { class: "muted" }, t("edu.noSuggestions")));
  for (const s of p.suggestions) {
    const state = make("span", { class: parent ? "muted" : "muted lock", role: "status" }, parent ? "" : t("edu.parentOnly"));
    const approve = parent ? make("button", { type: "button", class: "primary", onclick: async () => {
      approve.disabled = true;
      try {
        const reply = await accountApi("/api/suggestions/approve", { method: "POST",
          body: { setting: s.setting, value: s.value } });
        saveSettings({ [s.setting]: reply.settings[s.setting] });   // this phone uses it at once
        state.textContent = t("edu.approved");
        load();
      } catch (error) { approve.disabled = false; state.textContent = error.message; }
    } }, t("edu.approve")) : null;
    box.append(make("div", { class: "suggestion" },
      make("p", {}, t(s.reason, s.params)),
      make("p", { class: "muted" }, `${t(SETTING_NAME[s.setting])}: ${valueText(s.setting, s.current)} → ${valueText(s.setting, s.value)}`),
      make("div", { class: "row" }, approve, state)));
  }
  el("changes").replaceChildren(...data.changes.slice().reverse().map((c) => make("li", {},
    t("edu.change", { at: dateText(c.at), what: t(SETTING_NAME[c.setting]),
      from: valueText(c.setting, c.from), to: valueText(c.setting, c.to) }))));
  el("changes").previousElementSibling.hidden = !data.changes.length;
}

function renderSessions(sessions) {
  const box = el("sessions");
  box.replaceChildren();
  if (!sessions.length) box.append(make("p", { class: "muted" }, t("edu.noSessions")));
  for (const s of sessions) {
    const levels = s.entries.map(supportOf);
    const done = s.entries.filter((e) => e.answer).length;
    const answers = make("ol", {}, ...s.entries.map((e) => make("li", {}, make("b", {}, e.question), make("br", {}),
      `${e.answer || t("sheet.notFinished")} [${t(`sheet.${supportOf(e)}`)}]`)));
    const notes = s.notes?.text ? make("p", {}, make("b", {}, `${t("edu.notes")}: `), s.notes.text,
      s.notes.wispr ? make("span", { class: "muted" }, ` ${t("edu.fromWispr")}`) : null) : null;
    box.append(make("details", { class: "session" },
      make("summary", {}, `${dateText(s.startedAt)} · ${t("sheet.headline", { done, all: s.entries.length,
        ind: levels.filter((l) => l === "independent").length, hint: levels.filter((l) => l === "withHint").length,
        prompt: levels.filter((l) => l === "prompted").length })}`),
      notes, make("h4", {}, t("edu.answers")), answers));
  }
}

function render() {
  if (!data) return;
  const parent = data.kind === "parent";
  el("eduTitle").textContent = data.nickname ? t("edu.for", { name: data.nickname })
    : data.family ? t("edu.forFamily", { code: data.family }) : t("edu.pageTitle");
  el("eduWho").textContent = parent ? t("edu.parentView")
    : data.expires ? t("edu.readOnlyUntil", { date: dateText(data.expires) }) : t("edu.readOnly");
  el("eduBack").hidden = !parent;
  renderProfile(data.profile);
  renderSuggestions(data.profile, parent);
  renderSessions(data.sessions);
  el("eduBody").hidden = false;
}

async function load() {
  const token = linkToken() || account()?.token;
  if (!token) { el("eduWho").textContent = t("edu.noLink"); return; }
  try {
    data = await accountApi("/api/sessions", { token });
    render();
  } catch (error) {
    el("eduBody").hidden = true;
    el("eduWho").textContent = error.status === 401 ? t("edu.ended") : serverText(error.message);
  }
}

el("langToggle").onclick = () => {
  saveSettings({ lang: lang() === "hi" ? "en" : "hi" });
  applyI18n();
  render();
};
window.addEventListener("DOMContentLoaded", load);
window.addEventListener("hashchange", () => {   // a new link pasted into an open tab
  const next = new URLSearchParams(location.hash.slice(1)).get("t");
  if (!next) return;
  sessionStorage.setItem("ek.eduToken", next);
  history.replaceState(null, "", location.pathname);
  load();
});
