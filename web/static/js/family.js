// Parent page: the optional family account panel (account.js holds the shared helpers).
function famStatus(text) {
  el("famStatus").hidden = !text;
  el("famStatus").textContent = text || "";
}

function famError(error) {
  famStatus(error.status === 403 && /access code/i.test(error.message) ? t("acct.needCode") : serverText(error.message));
}

function showFamily() {
  const a = account();
  el("familyOut").hidden = Boolean(a);
  el("familyIn").hidden = !a;
  if (!a) return;
  el("famState").textContent = t("acct.signedIn", { code: a.family, name: a.nickname ? ` (${a.nickname})` : "" });
  el("famCopy").onclick = async () => {
    try { await navigator.clipboard.writeText(a.family); famStatus(t("acct.codeCopied")); }
    catch { famStatus(a.family); }
  };
}

// The child's settings that an adult approved in the educator view follow the family.
async function pullFamilySettings() {
  if (!account()) return;
  try {
    const me = await accountApi("/api/family/me");
    const { patience, breakAfter } = me.settings;
    saveSettings({ patience, breakAfter });
    el("patience").value = patience;
    keepSettings();
    famStatus(t("acct.synced", { wait: patience,
      breakText: breakAfter ? t("acct.syncedBreak", { m: breakAfter }) : "" }));
  } catch { /* offline or signed out: local settings stand */ }
  showFamily();
}

async function signedIn(reply) {
  store.set("account", { family: reply.family, token: reply.token, nickname: reply.nickname || "" });
  el("famPin").value = el("famPin2").value = "";
  showFamily();
  famStatus("");
  recordConsent();                 // the consent already given on this phone, with its time
  await pullFamilySettings();
  saveSessionOnline();
}

function recordConsent() {
  if (!account()) return;
  const at = settings().consentAt;
  accountApi("/api/consent", { method: "POST",
    body: { given: Boolean(at), at: at || new Date().toISOString(), lang: lang(),
      scope: { voiceHints: Boolean(at), account: true,
        olderWispr: Boolean(at) && thirdPartyVoiceAllowed(settings()) && settings().wispr === true } } }).catch(() => {});
}

function wireFamily() {
  el("famCreate").onclick = async () => {
    const pin = el("famPin").value.trim();
    if (!/^\d{6}$/.test(pin)) { famStatus(t("acct.badPin")); return; }
    famStatus(t("acct.working"));
    try {
      await signedIn(await accountApi("/api/family", { method: "POST",
        body: { pin, nickname: el("famNick").value.trim() } }));
    } catch (error) { famError(error); }
  };
  el("famSignin").onclick = async () => {
    const pin = el("famPin2").value.trim();
    if (!/^\d{6}$/.test(pin)) { famStatus(t("acct.badPin")); return; }
    famStatus(t("acct.working"));
    try {
      await signedIn(await accountApi("/api/family/signin", { method: "POST",
        body: { family: el("famCode").value.trim(), pin } }));
    } catch (error) { famError(error); }
  };
  el("famShare").onclick = async () => {
    try {
      const { token, days } = await accountApi("/api/share", { method: "POST" });
      // In the #fragment, so the link's secret never reaches a server log.
      const link = `${location.origin}/educator#t=${token}`;
      el("famLink").textContent = link;
      try { await navigator.clipboard.writeText(link); } catch { /* shown above */ }
      famStatus(t("acct.shareMade", { days }));
    } catch (error) { famError(error); }
  };
  el("famStop").onclick = async () => {
    try {
      await accountApi("/api/share", { method: "DELETE" });
      el("famLink").textContent = "";
      famStatus(t("acct.stopped"));
    } catch (error) { famError(error); }
  };
  el("famOut").onclick = async () => {
    await accountApi("/api/family/signout", { method: "POST" }).catch(() => {});
    store.remove("account");
    el("famLink").textContent = "";
    famStatus("");
    showFamily();
  };
  let armed = false;   // two taps, never a browser dialog
  el("famDelete").onclick = async () => {
    if (!armed) {
      armed = true;
      el("famDelete").textContent = t("acct.deleteConfirm");
      setTimeout(() => { armed = false; el("famDelete").textContent = t("acct.delete"); }, 6000);
      return;
    }
    armed = false;
    el("famDelete").textContent = t("acct.delete");
    try {
      await accountApi("/api/family", { method: "DELETE" });
      store.remove("account");
      el("famLink").textContent = "";
      showFamily();
      famStatus(t("acct.deleted"));
    } catch (error) { famError(error); }
  };
  // Consent given or withdrawn on this phone is also recorded in the family account.
  el("consentBox").addEventListener("change", recordConsent);
  el("voiceOff").addEventListener("click", recordConsent);
  // The wait set by hand here follows the family too (and is listed as a change).
  el("patience").addEventListener("change", () => {
    if (account()) accountApi("/api/suggestions/approve", { method: "POST",
      body: { setting: "patience", value: Number(el("patience").value) } }).catch(() => {});
  });
  window.addEventListener("ek:lang", showFamily);
}

async function beginFamily() {
  try {
    const { accounts } = await api("/api/accounts");
    if (!accounts) return;           // this server keeps nothing: the panel stays hidden
  } catch { return; }
  el("family").hidden = false;
  wireFamily();
  showFamily();
  pullFamilySettings();
}

window.addEventListener("DOMContentLoaded", beginFamily);
