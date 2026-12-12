// The optional family account (P2; ports family.js with the same ids and copy). It lives in the
// Settings sheet's account slot on "/". Without a server that keeps accounts, #family stays hidden.
// Sign-in, sharing a read-only teacher link, stop sharing, sign out, and delete (two taps on the
// button, never a browser dialog). Approved settings (wait, break reminder) follow the family.
//
// Phase 1 (r5): "Continue with Google" as the primary sign-in, with code+PIN as a secondary path.
// The Google Identity Services script loads only when the parent opens sign-in, never on /child.
// When GOOGLE_CLIENT_ID is not set (googleClientId === ""), today's code+PIN panel is unchanged.
import { useCallback, useEffect, useRef, useState } from "react";
import { serverText, t } from "../i18n";
import { ApiError, routes, type FamilySignedIn } from "../lib/api";
import { clearAllDrafts } from "../lib/drafts";
import { account, saveSettings, settings, store, thirdPartyVoiceAllowed, type Lang } from "../lib/storage";
import { useShell } from "../shell/ShellContext";

const PIN_RE = /^\d{6}$/;

/** family.js recordConsent(): the consent given or withdrawn on this phone, kept with the family too. */
export function recordConsent(lang: Lang): void {
  if (!account()) return;
  const s = settings();
  const at = s.consentAt;
  routes.consent({ given: Boolean(at), at: at || new Date().toISOString(), lang,
    scope: { voiceHints: Boolean(at), account: true, olderWispr: Boolean(at) && thirdPartyVoiceAllowed(s) && s.wispr === true } })
    .catch(() => {});
}

// GIS script loader: loads accounts.google.com/gsi/client once, only when called
let gisLoaded = false;
let gisPromise: Promise<void> | null = null;
function loadGis(): Promise<void> {
  if (gisLoaded) return Promise.resolve();
  if (gisPromise) return gisPromise;
  gisPromise = new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.onload = () => { gisLoaded = true; resolve(); };
    script.onerror = () => { gisPromise = null; reject(new Error(t("r5.google.loadFailed"))); };
    document.head.appendChild(script);
  });
  return gisPromise;
}

/** Initialize Google One Tap / button and return the credential on success. */
function initGoogleSignIn(clientId: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const g = (globalThis as Record<string, unknown>).google as
      { accounts: { id: { initialize: (c: Record<string, unknown>) => void; prompt: (cb?: (n: { getMomentType: () => string; getDismissedReason?: () => string }) => void) => void } } } | undefined;
    if (!g?.accounts?.id) { reject(new Error("GIS not loaded")); return; }
    g.accounts.id.initialize({
      client_id: clientId,
      callback: (response: { credential?: string }) => {
        if (response.credential) resolve(response.credential);
        else reject(new Error("No credential"));
      },
      auto_select: false,
      cancel_on_tap_outside: true,
    });
    g.accounts.id.prompt((notification) => {
      if (notification.getMomentType() === "skipped" || notification.getMomentType() === "dismissed") {
        reject(new Error("dismissed"));
      }
    });
  });
}

export function FamilyAccount() {
  const { lang, comfort, setComfort } = useShell();
  const [enabled, setEnabled] = useState(false);
  const [signed, setSigned] = useState(() => account());
  const [status, setStatus] = useState("");
  const [link, setLink] = useState("");
  const [armed, setArmed] = useState(false);
  const [nick, setNick] = useState("");
  const [pin, setPin] = useState("");
  const [code, setCode] = useState("");
  const [pin2, setPin2] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const lastPatience = useRef(comfort.patience);

  // Google sign-in state
  const [googleClientId, setGoogleClientId] = useState("");
  const [attested, setAttested] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  // PIN management (for Google families that need to set a PIN, or any family changing PIN)
  const [newPin, setNewPin] = useState("");
  const [oldPin, setOldPin] = useState("");
  const [hasPin, setHasPin] = useState(() => Boolean(account()?.hasPin));
  const [hasGoogle, setHasGoogle] = useState(() => Boolean(account()?.google));
  const [googlePin, setGooglePin] = useState("");

  const fail = (error: unknown) => {
    const e = error as ApiError;
    if (e.status === 409 && /already/i.test(e.message)) { setStatus(t("r5.google.conflict")); return; }
    if (e.status === 409 && /pin/i.test(e.message)) { setStatus(t("r5.google.needPin")); return; }
    if (e.status === 503) { setStatus(t("r5.google.cap")); return; }
    if (e.status === 422 && /attest/i.test(e.message)) { setStatus(t("r5.google.attest")); return; }
    if (e.status === 403 && e.message === "google_reauth") { setStatus(t("r5.google.reauth")); return; }
    if (e.status === 403 && /pin/i.test(e.message)) { setStatus(t("r5.pin.wrong")); return; }
    if (e.status === 400 && /common|easy/i.test(e.message)) { setStatus(t("r5.pin.easy")); return; }
    setStatus(e.status === 403 && /access code/i.test(e.message) ? t("acct.needCode") : serverText(e.message));
  };

  const pull = useCallback(async () => {
    if (!account()) return;
    try {
      const me = await routes.familyMe();
      const { patience, breakAfter } = me.settings;
      saveSettings({ breakAfter });
      // A device that signs in without its own consent takes the family's recorded one. Chrome's speech
      // service (browserSpeech) is never switched on this way: that stays a choice made on each device.
      if (me.consent?.given && !settings().consentAt) {
        saveSettings({ consentAt: me.consent.at || new Date().toISOString() });   // no "ek:consent" event: this device does not post a new record
      }
      lastPatience.current = patience;
      setComfort({ patience });
      setStatus(t("acct.synced", { wait: patience, breakText: breakAfter ? t("acct.syncedBreak", { m: breakAfter }) : "" }));
      setHasPin(Boolean(me.hasPin));
      setHasGoogle(Boolean(me.google));
    } catch { /* offline or signed out: local settings stand */ }
    setSigned(account());
  }, [setComfort]);

  useEffect(() => {
    let live = true;
    routes.accounts().then(({ accounts }) => {
      if (!live || !accounts) return;
      setEnabled(true);
      void pull();
    }).catch(() => {});
    // Fetch google client id
    routes.config().then(({ googleClientId: gid }) => {
      if (live && gid) setGoogleClientId(gid);
    }).catch(() => {});
    return () => { live = false; clearTimeout(timer.current); };
  }, [pull]);

  useEffect(() => {
    const onConsent = () => recordConsent(lang);
    window.addEventListener("ek:consent", onConsent);
    return () => window.removeEventListener("ek:consent", onConsent);
  }, [lang]);

  useEffect(() => {
    if (comfort.patience === lastPatience.current) return;
    lastPatience.current = comfort.patience;
    if (account()) routes.approve("patience", comfort.patience).catch(() => {});
  }, [comfort.patience]);

  const signedIn = async (reply: FamilySignedIn & { google?: boolean; hasPin?: boolean }) => {
    store.set("account", { family: reply.family, token: reply.token, nickname: reply.nickname || "",
      google: Boolean(reply.google), hasPin: Boolean(reply.hasPin) });
    setPin(""); setPin2(""); setNewPin(""); setOldPin("");
    setHasPin(Boolean(reply.hasPin));
    setHasGoogle(Boolean(reply.google));
    setSigned(account());
    setStatus("");
    recordConsent(lang);
    await pull();
    window.dispatchEvent(new Event("ek:accountChanged"));
  };

  // Code+PIN sign-in (the existing path)
  const create = async () => {
    if (!PIN_RE.test(pin.trim())) { setStatus(t("acct.badPin")); return; }
    setStatus(t("acct.working"));
    try { await signedIn(await routes.createFamily(pin.trim(), nick.trim())); } catch (error) { fail(error); }
  };
  const signIn = async () => {
    if (!PIN_RE.test(pin2.trim())) { setStatus(t("acct.badPin")); return; }
    setStatus(t("acct.working"));
    try { await signedIn(await routes.signIn(code.trim(), pin2.trim())); } catch (error) { fail(error); }
  };

  // Google sign-in
  const googleSignIn = async () => {
    if (!googleClientId) return;
    setGoogleLoading(true);
    setStatus(t("acct.working"));
    try {
      await loadGis();
      const credential = await initGoogleSignIn(googleClientId);
      const reply = await routes.googleSignIn(credential, attested, lang, nick.trim() || undefined);
      await signedIn(reply);
    } catch (error) {
      if (error instanceof ApiError) fail(error);
      else setStatus(serverText((error as Error).message));
    } finally {
      setGoogleLoading(false);
    }
  };

  // Google link/unlink
  const googleLink = async () => {
    if (!googleClientId) return;
    if (hasPin && !PIN_RE.test(googlePin.trim())) { setStatus(t("r5.google.pinFirst")); return; }
    setGoogleLoading(true);
    setStatus(t("acct.working"));
    try {
      await loadGis();
      const credential = await initGoogleSignIn(googleClientId);
      await routes.googleLink(credential, hasPin ? googlePin.trim() : undefined);
      setGooglePin("");
      setHasGoogle(true);
      setStatus(t("r5.google.linked"));
      const a = account();
      if (a) store.set("account", { ...a, google: true });
    } catch (error) {
      if (error instanceof ApiError) fail(error);
      else setStatus(serverText((error as Error).message));
    } finally {
      setGoogleLoading(false);
    }
  };
  // A Google family's first PIN needs a fresh sign-in with the same Google account, so a
  // stolen sign-in token alone cannot add a PIN.
  const googleAgain = async (): Promise<string> => {
    await loadGis();
    return initGoogleSignIn(googleClientId);
  };
  // Unlink is only offered once the family has a PIN, so the PIN is the proof here: it also
  // lets the owner remove a Google account they cannot sign in to.
  const googleUnlink = async () => {
    if (!PIN_RE.test(googlePin.trim())) { setStatus(t("r5.google.pinFirst")); return; }
    setGoogleLoading(true);
    setStatus(t("acct.working"));
    try {
      await routes.googleUnlink({ pin: googlePin.trim() });
      setGooglePin("");
      setHasGoogle(false);
      const a = account();
      if (a) store.set("account", { ...a, google: false });
      setStatus("");
    } catch (error) {
      if (error instanceof ApiError) fail(error);
      else setStatus(serverText((error as Error).message));
    } finally {
      setGoogleLoading(false);
    }
  };

  // PIN management
  const savePin = async () => {
    if (!PIN_RE.test(newPin.trim())) { setStatus(t("acct.badPin")); return; }
    const needsGoogle = !hasPin && hasGoogle;
    setStatus(needsGoogle ? t("r5.google.reauth") : t("acct.working"));
    try {
      const credential = needsGoogle && googleClientId ? await googleAgain() : undefined;
      const reply = await routes.setPin(newPin.trim(), hasPin ? oldPin.trim() || undefined : undefined, credential);
      setHasPin(true);
      setNewPin(""); setOldPin("");
      const a = account();
      if (a) store.set("account", { ...a, hasPin: true, family: reply.family });
      setSigned(account());
      setStatus(t("r5.pin.saved"));
    } catch (error) {
      if (error instanceof ApiError || !(error instanceof Error)) fail(error);
      else setStatus(serverText(error.message));
    }
  };

  const share = async () => {
    try {
      const { token, days } = await routes.share();
      const made = `${location.origin}/educator#t=${token}`;
      setLink(made);
      try { await navigator.clipboard.writeText(made); } catch { /* shown on the page */ }
      setStatus(t("acct.shareMade", { days }));
    } catch (error) { fail(error); }
  };
  const stop = async () => {
    try { await routes.stopSharing(); setLink(""); setStatus(t("acct.stopped")); } catch (error) { fail(error); }
  };
  const signOut = async () => {
    await routes.signOut().catch(() => {});
    store.remove("account");
    clearAllDrafts();
    setLink(""); setStatus(""); setSigned(null);
    setHasGoogle(false); setHasPin(false);
    window.dispatchEvent(new Event("ek:accountChanged"));
  };
  const remove = async () => {
    if (!armed) {
      setArmed(true);
      timer.current = setTimeout(() => setArmed(false), 6000);
      return;
    }
    clearTimeout(timer.current);
    setArmed(false);
    try {
      await routes.deleteFamily();
      store.remove("account");
      clearAllDrafts();
      setLink(""); setSigned(null);
      setHasGoogle(false); setHasPin(false);
      setStatus(t("acct.deleted"));
      window.dispatchEvent(new Event("ek:accountChanged"));
    } catch (error) { fail(error); }
  };
  const copyCode = async () => {
    if (!signed) return;
    try { await navigator.clipboard.writeText(signed.family); setStatus(t("acct.codeCopied")); } catch { setStatus(signed.family); }
  };

  const showGoogle = googleClientId !== "";

  return (
    <section className="panel family" id="family" hidden={!enabled} aria-labelledby="familyTitle">
      {/* "(optional)" and the introduction are for someone who has not signed in yet. */}
      <h2 id="familyTitle">{signed ? t("acct.title").replace(/\s*\([^)]*\)$/, "") : t("acct.title")}</h2>
      {signed ? null : <p className="muted">{t("acct.why")}</p>}

      {/* ---- Signed out ---- */}
      <div id="familyOut" hidden={Boolean(signed)}>
        {showGoogle && (
          <div className="google-signin">
            <p className="attest-notice">
              <label className="check">
                <input type="checkbox" checked={attested} onChange={(e) => setAttested(e.currentTarget.checked)} />
                <span>{t("r5.google.attest")}</span>
              </label>
            </p>
            <p className="muted notice-text">{t("r5.google.notice")}</p>
            <p>
              <button type="button" className="btn btn-primary btn-adult" disabled={!attested || googleLoading}
                onClick={() => void googleSignIn()}>{t("r5.google.button")}</button>
            </p>
            <p className="muted or-code">{t("r5.google.or")}</p>
          </div>
        )}
        <div className={showGoogle ? "code-signin secondary" : ""}>
          <div className="grid2">
            <label><span>{t("acct.nickname")}</span>
              <input type="text" id="famNick" maxLength={30} autoComplete="off" value={nick} onChange={(e) => setNick(e.currentTarget.value)} /></label>
            <label><span>{t("acct.pin")}</span>
              <input type="password" id="famPin" inputMode="numeric" maxLength={6} autoComplete="new-password" value={pin}
                onChange={(e) => setPin(e.currentTarget.value)} /></label>
          </div>
          <p><button type="button" className="tint" id="famCreate" onClick={() => void create()}>{t("acct.create")}</button></p>
          <details>
            <summary>{t("acct.haveOne")}</summary>
            <div className="grid2">
              <label><span>{t("acct.code")}</span>
                <input type="text" id="famCode" maxLength={9} autoComplete="off" autoCapitalize="characters" value={code}
                  onChange={(e) => setCode(e.currentTarget.value)} /></label>
              <label><span>{t("acct.pin")}</span>
                <input type="password" id="famPin2" inputMode="numeric" maxLength={6} autoComplete="current-password" value={pin2}
                  onChange={(e) => setPin2(e.currentTarget.value)} /></label>
            </div>
            <p><button type="button" id="famSignin" onClick={() => void signIn()}>{t("acct.signin")}</button></p>
          </details>
        </div>
      </div>

      {/* ---- Signed in ---- */}
      <div id="familyIn" hidden={!signed}>
        {/* The code only opens the family with a PIN, so a Google family without one is not told it does. */}
        <p id="famState">{!signed ? "" : hasGoogle && !hasPin ? `${t("acct.code")}: ${signed.family}` : t("acct.signedIn", { code: signed.family, name: signed.nickname ? ` (${signed.nickname})` : "" })}</p>
        <div className="row">
          <a className="button tint" href="/educator" id="famProgress">{t("acct.progress")}</a>
          <button type="button" id="famShare" onClick={() => void share()}>{t("acct.share")}</button>
          <button type="button" id="famCopy" onClick={() => void copyCode()}>{t("acct.copyCode")}</button>
        </div>
        <p className="muted fam-link" id="famLink">{link}</p>

        {/* Google link/unlink (only when server has Google configured) */}
        {showGoogle && (
          <div className="google-manage">
            {hasPin && (
              <label><span>{t("r5.google.pinFirst")}</span>
                <input type="password" inputMode="numeric" maxLength={6} autoComplete="current-password"
                  value={googlePin} onChange={(e) => setGooglePin(e.currentTarget.value)} /></label>
            )}
            {hasGoogle ? (
              <div className="google-status">
                <p className="note">{t("r5.google.linked")}</p>
                {hasPin ? (
                  <button type="button" className="quiet" onClick={() => void googleUnlink()} disabled={googleLoading}>
                    {t("r5.google.unlink")}</button>
                ) : (
                  <p className="muted">{t("r5.google.needPin")}</p>
                )}
              </div>
            ) : (
              <button type="button" onClick={() => void googleLink()} disabled={googleLoading}>
                {t("r5.google.link")}</button>
            )}
          </div>
        )}

        {/* PIN management */}
        <details className="pin-manage">
          <summary>{hasPin ? t("r5.pin.change") : t("r5.pin.set")}</summary>
          {hasPin && (
            <label><span>{t("r5.pin.old")}</span>
              <input type="password" inputMode="numeric" maxLength={6} autoComplete="current-password"
                value={oldPin} onChange={(e) => setOldPin(e.currentTarget.value)} /></label>
          )}
          <label><span>{t("r5.pin.label")}</span>
            <input type="password" inputMode="numeric" maxLength={6} autoComplete="new-password"
              value={newPin} onChange={(e) => setNewPin(e.currentTarget.value)} /></label>
          <p><button type="button" className="tint" onClick={() => void savePin()}>{hasPin ? t("r5.pin.change") : t("r5.pin.set")}</button></p>
        </details>

        <div className="row quiet-row">
          <button type="button" className="quiet" id="famStop" onClick={() => void stop()}>{t("acct.stopShare")}</button>
          <button type="button" className="quiet" id="famOut" onClick={() => void signOut()}>{t("acct.signout")}</button>
          <button type="button" className="quiet caution" id="famDelete" onClick={() => void remove()}>
            {armed ? t("acct.deleteConfirm") : t("acct.delete")}</button>
        </div>
      </div>
      <p className="note" id="famStatus" role="status" hidden={!status}>{status}</p>
    </section>
  );
}
