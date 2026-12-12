// Parent consent (slice 4, Neon's EN/HI copy; parent.js showConsent / wireConsent). Voice of any kind
// stays off until it is given; it is stored with the time; one tap turns voice off again; "Delete all
// progress" asks once more on the button itself (never a browser dialog) and wipes answers and notes.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { t } from "../i18n";
import { routes } from "../lib/api";
import { clearAllDrafts } from "../lib/drafts";
import { account, saveSettings, settings, store } from "../lib/storage";
import { useShell } from "../shell/ShellContext";

const WIPED = ["session", "demoSession", "sessionNotes", "demoSessionNotes", "copied", "sessionMeta"] as const;

/** `deleteTarget`: where "Delete all progress" renders (polish pass, 9 Dec: away from Start, below the fine print).
 *  Its message still goes to #consentState. */
export function Consent({ onChange, older = false, deleteTarget = null }:
  { onChange: (consentAt: string) => void; older?: boolean; deleteTarget?: HTMLElement | null }) {
  const { lang } = useShell();
  const [at, setAt] = useState(settings().consentAt || "");
  const [state, setState] = useState<string | null>(null);   // a one-off line replaces the standing one
  const [armed, setArmed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const store_ = (value: string) => {
    saveSettings({ consentAt: value });
    setAt(value);
    onChange(value);
    window.dispatchEvent(new Event("ek:consent"));   // FamilyAccount records it with the family too
  };
  const standing = at
    ? t("consent.given", { date: new Date(at).toLocaleDateString(lang === "hi" ? "hi-IN" : "en-IN",
      { day: "numeric", month: "long", year: "numeric" }) })
    : t("consent.needed");

  const deleteAll = () => {
    if (!armed) {
      setArmed(true);
      timer.current = setTimeout(() => setArmed(false), 6000);
      return;
    }
    clearTimeout(timer.current);
    setArmed(false);
    for (const key of WIPED) store.remove(key);
    clearAllDrafts();
    setState(t("consent.deleted"));
    window.dispatchEvent(new Event("ek:sessionDeleted"));
    if (account()) {   // signed in: the family account's copy goes too (the family, PIN and links stay)
      routes.deleteSessions()
        .then(() => setState(t("consent.deletedAccount")))
        .catch(() => setState(t("consent.deletedAccountFailed")));
    }
  };

  const deleteButton = (
    <button type="button" className="caution" id="deleteAll" onClick={deleteAll}>
      {armed ? t(account() ? "consent.deleteConfirmAccount" : "consent.deleteConfirm") : t("consent.delete")}</button>
  );

  return (
    <section className="panel" id="consent" aria-labelledby="consentTitle">
      <h2 id="consentTitle">{t(older ? "consent.titleAdult" : "consent.title")}</h2>
      <p>{t("consent.text")}</p>
      {/* r5 live voice: under 16 the same tick covers Google's voice (16-17 see it beside the age choice). */}
      {older ? null : <p id="voiceNoteU16">{t("r5.consent.voice")}</p>}
      <p><label className="check"><input type="checkbox" id="consentBox" checked={Boolean(at)}
        onChange={(e) => { setState(null); store_(e.currentTarget.checked ? new Date().toISOString() : ""); }} />
        <span>{t("consent.box")}</span></label></p>
      <p className="note" id="consentState" role="status">{state ?? standing}</p>
      <div className="row">
        <button type="button" id="voiceOff" hidden={!at} onClick={() => { store_(""); setState(t("consent.turnedOff")); }}>
          {t("consent.off")}</button>
        {deleteTarget ? null : deleteButton}
      </div>
      {deleteTarget ? createPortal(deleteButton, deleteTarget) : null}
    </section>
  );
}
