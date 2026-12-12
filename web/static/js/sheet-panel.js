// Parent page: the Settings sheet. Display only; parent.js and family.js own every decision.
// First visit: consent stays at the top of the page. Once a parent has agreed, later visits keep
// it (with "Turn off voice" and "Delete all progress") in Settings, so tonight's homework comes first.
(() => {
  const sheet = el("settings");
  const scrim = el("settingsScrim");
  const opener = el("openSettings");

  if (settings().consentAt) el("consentHome").append(el("consent"));

  const open = () => {
    sheet.hidden = false;
    scrim.hidden = false;
    opener.setAttribute("aria-expanded", "true");
    document.body.classList.add("sheet-open");
    el("settingsTitle").focus();
  };
  const close = () => {
    sheet.hidden = true;
    scrim.hidden = true;
    opener.setAttribute("aria-expanded", "false");
    document.body.classList.remove("sheet-open");
    opener.focus();
  };
  opener.addEventListener("click", open);
  el("closeSettings").addEventListener("click", close);
  scrim.addEventListener("click", close);
  document.addEventListener("keydown", (event) => { if (event.key === "Escape" && !sheet.hidden) close(); });
  // Links to Settings from elsewhere on the page (for example "#settings").
  if (location.hash === "#settings") open();
})();
