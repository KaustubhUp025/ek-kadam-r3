// Round-5 app bar (Penpot "App bar v2"). Adult pages: brand + "Study workspace", optional My notebook,
// the English | हिन्दी segmented toggle (.lang), and Settings. The learner bar: brand, Sound and comfort,
// and the grown-up Setup button (#openSettings; under 16 it needs a 2 s hold). One hairline under it.
// Under it: #status (not on /child), #onlineState, #offlineBar.
import { Button } from "react-aria-components";
import { useHoldPress } from "../hooks/useHoldPress";
import { t } from "../i18n";
import { LangToggle } from "../ui/kit";
import { IconBook, IconSliders } from "../ui/icons";
import { ComfortDrawer } from "./ComfortDrawer";
import { useShell } from "./ShellContext";
import { OfflineBar, OnlineState, StatusLine } from "./StatusLines";

export function AppBar({ settingsOpen, onOpenSettings, notebook }: { settingsOpen: boolean; onOpenSettings: () => void; notebook?: boolean }) {
  const { page, lang, toggleLang, adultLearner } = useShell();
  const child = page === "child";
  const needsHold = child && !adultLearner;
  const { holding, holdProps } = useHoldPress(onOpenSettings, { enabled: needsHold });

  const label = !child ? t("ui.settings") : adultLearner ? t("child.setupAdult") : holding ? t("shell.holding") : t("shell.setupHold");
  const settingsButton = needsHold
    ? <button type="button" className="bar-button hold quiet-hold" id="openSettings" aria-controls="settings" aria-expanded={settingsOpen}
        aria-describedby="holdHow" {...holdProps}><IconSliders /><span>{label}</span></button>
    : <Button className="bar-button" id="openSettings" aria-controls="settings" aria-expanded={settingsOpen}
        onPress={onOpenSettings}><IconSliders /><span className="bar-label">{label}</span></Button>;

  // The brand mark: the notebook margin line and two ruled lines (Penpot App bar v2).
  const mark = <svg className="brand-mark" width="28" height="28" viewBox="0 0 28 28" aria-hidden="true" focusable="false">
    <rect className="bm-bar" x="2" y="1" width="3" height="26" rx="1" /><path className="bm-line" d="M11 10h14M11 18h9" strokeWidth="3" strokeLinecap="round" /></svg>;
  const brand = <>{mark}<span className="brand-name">Ek Kadam</span></>;
  return (
    <header className="appbar">
      <div className="appbar-in">
        {child
          ? <span className="brand">{brand}</span>
          : <a className="brand" href="/" aria-label={t("shell.home")}>{brand}<span className="brand-tag">{t("r5.bar.tagline")}</span></a>}
        <span className="appbar-gap" />
        <div className="appbar-actions">
          {notebook && !child ? <a className="btn btn-quiet btn-adult bar-notebook" href="/notebook"><IconBook /><span className="btn-label">{t("r5.bar.notebook")}</span></a> : null}
          {child ? <ComfortDrawer /> : <LangToggle lang={lang} onChange={(l) => { if (l !== lang) toggleLang(); }} />}
          {settingsButton}
        </div>
      </div>
      {needsHold ? <p id="holdHow" className="sr-only">{t("shell.holdHow")}</p> : null}
      <div className="appbar-status">
        {child ? null : <StatusLine />}
        <OnlineState />
        <OfflineBar />
      </div>
    </header>
  );
}
