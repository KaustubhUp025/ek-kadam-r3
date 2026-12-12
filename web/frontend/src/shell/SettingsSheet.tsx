// The #settings sheet (parent.html <aside id="settings">), opened by #openSettings. It stays in the
// DOM and is hidden when closed, as in r3/ui, so e2e selectors such as #patience always resolve.
// S1.5 fills the sensory section; S2.3 (consent) and S2.4 (family account) fill the two slots.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { FocusScope } from "react-aria";
import { Button } from "react-aria-components";
import { t } from "../i18n";
import { routes } from "../lib/api";
import { saveSettings, settings } from "../lib/storage";
import { BtnLink } from "../ui/kit";
import { useShell } from "./ShellContext";
import { Toggle } from "./Toggle";

export interface SettingsSheetProps {
  open: boolean;
  onClose: () => void;
  /** S2.3: consent after the first visit (r3/ui #consentHome). */
  consentSlot?: ReactNode;
  /** S2.4: the family account (#family). */
  accountSlot?: ReactNode;
}

export function SensorySection() {
  const { comfort, setComfort, page, adultLearner } = useShell();
  // A 16+ learner opens setup for themself: "after you stop", not "after they stop" (Neon, S1.5 review).
  const selfSetup = page === "child" && adultLearner;
  const onOff = (on: boolean) => t(on ? "state.on" : "state.off");
  return (
    <section className="panel sensory" aria-labelledby="sensoryTitle">
      <h3 id="sensoryTitle">{t("sensory.title")}</h3>
      <div className="toggle-list">
        <Toggle id="pictureChoices" label={t("sensory.pictures")} stateWord={onOff(comfort.pictures)}
          isSelected={comfort.pictures} defaultSelected onChange={(pictures) => setComfort({ pictures })} />
        <div className="range-field">
          <label htmlFor="patience" id="patienceLabel">{t(selfSetup ? "parent.patienceYou" : "parent.patience", { n: comfort.patience })}</label>
          <input type="range" id="patience" min={3} max={8} step={1} value={comfort.patience}
            aria-describedby="patienceHow"
            onChange={(e) => setComfort({ patience: Number(e.currentTarget.value) })} />
          <p className="muted" id="patienceHow">{t("sensory.patienceHow")}</p>
        </div>
        <Toggle id="tapShield" label={t("sensory.shield")} hint={t("sensory.shieldHow")} stateWord={onOff(comfort.tapShield)}
          isSelected={comfort.tapShield} defaultSelected onChange={(tapShield) => setComfort({ tapShield })} />
      </div>
    </section>
  );
}

/** The AI access code lives with the other settings, on every page. It shows only when the server asks for one;
 *  /prep keeps its own field in "More settings" and is told through "ek:code" when this one changes. */
function AccessCodeSection({ open }: { open: boolean }) {
  const [shown, setShown] = useState(false);
  const [word, setWord] = useState("");
  const [code, setCode] = useState(() => settings().code);
  // Ask the server, then say plainly what happened: a typed code is accepted, rejected or still being checked.
  const refresh = (typed: boolean) => {
    if (typed) setWord(t("settings.code.checking"));
    return routes.status().then((st) => {
      const has = Boolean(settings().code);
      setShown(Boolean(st.needs_code) || st.ai === "locked" || has);
      if (st.ai === "locked" && has) { saveSettings({ codeRejected: true }); setWord(t("settings.code.bad")); }
      else if (st.ai === "ready" && has) setWord(t("settings.code.ok"));
      else if (st.ai === "waking" && has) setWord(t("settings.code.waking"));
      else setWord(t(({ ready: "parent.aiReady", waking: "parent.aiWaking", locked: "parent.aiLocked", not_configured: "parent.aiOff" } as const)[st.ai]));
    }).catch(() => { if (typed) setWord(t("parent.unreachable")); });
  };
  const check = () => {
    const next = code.trim();   // a pasted code often carries a space or a line break
    setCode(next);
    saveSettings({ code: next, codeRejected: false });
    window.dispatchEvent(new Event("ek:code"));
    void refresh(true);
  };
  useEffect(() => { if (open) { setCode(settings().code); void refresh(false); } }, [open]);
  // The wrapper is always there: the sheet's FocusScope only tracks the top-level nodes it saw when it mounted, and this
  // section appears later (after the status answer). Without a standing wrapper, focus on the box is pushed back to the
  // title, so the code could be checked but never typed.
  return (
    <div className="slot" data-slot="code">{shown ? (
    <section className="panel" aria-labelledby="settingsCodeTitle">
      <h3 id="settingsCodeTitle">{t("settings.code.title")}</h3>
      <label htmlFor="settingsCode" className="code-label">{t("parent.codeLabel")}</label>
      <input type="password" id="settingsCode" autoComplete="off" value={code}
        onChange={(e) => setCode(e.currentTarget.value)}
        onKeyDown={(e) => { if (e.key === "Enter") check(); }} />
      <p><Button type="button" id="settingsCodeCheck" className="outline" onPress={check}>{t("settings.code.check")}</Button></p>
      <p className="muted" role="status" id="settingsCodeState">{word}</p>
    </section>) : null}</div>
  );
}

/** /child has no brand link, so a child can't leave by accident. The way back sits here, behind the
 *  Setup hold (a 16+ learner opens the sheet with one tap). */
function ChildExits() {
  const { page, adultLearner } = useShell();
  if (page !== "child") return null;
  return (
    <nav className="sheet-exits" id="settingsNav">
      <BtnLink href="/prep">{t(adultLearner ? "child.setupAdult" : "edu.back")}</BtnLink>
      <BtnLink href="/">{t("r5.study.home")}</BtnLink>
    </nav>
  );
}

export function SettingsSheet({ open, onClose, consentSlot, accountSlot }: SettingsSheetProps) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!open) return;
    title.current?.focus({ preventScroll: true });
    // The sheet always opens at its top (critique, 9 Dec: it opened mid-scroll on the sensory section).
    requestAnimationFrame(() => document.getElementById("settings")?.scrollTo(0, 0));
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", onKey); document.body.style.overflow = overflow; };
  }, [open, onClose]);

  const body = (
    <>
      <header className="sheet-head">
        <h2 id="settingsTitle" tabIndex={-1} ref={title}>{t("settings.title")}</h2>
        <Button className="quiet" id="closeSettings" onPress={onClose}>{t("ui.close")}</Button>
      </header>
      <ChildExits />
      <SensorySection />
      <AccessCodeSection open={open} />
      <div className="slot" data-slot="consent">{consentSlot}</div>
      <div className="slot" data-slot="account">{accountSlot}</div>
    </>
  );
  return (
    <>
      <div className="scrim" id="settingsScrim" hidden={!open} onClick={onClose} />
      <aside className="sheet" id="settings" hidden={!open} role="dialog" aria-modal="true" aria-labelledby="settingsTitle">
        {open ? <FocusScope contain restoreFocus>{body}</FocusScope> : body}
      </aside>
    </>
  );
}
