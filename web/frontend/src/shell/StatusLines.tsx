// The shared status lines. #status and #onlineState are polite live regions that stay mounted
// (a region added at the moment it speaks is often not announced); empty ones take no space.
// On /child the page places #status next to the answer (user, 9 Dec), so the app bar leaves it out.
import { t } from "../i18n";
import { useShell } from "./ShellContext";

export function StatusLine({ className = "" }: { className?: string }) {
  const { status } = useShell();
  return <p id="status" role="status" className={`status-line ${className}`.trim()}>{status}</p>;
}

export function OnlineState() {
  const { onlineState } = useShell();
  return <p id="onlineState" role="status" className="status-line muted noprint">{onlineState}</p>;
}

/** state.js showOffline(): only present while offline, and says what still works. */
export function OfflineBar() {
  const { online } = useShell();
  if (online) return null;
  return <p id="offlineBar" role="status" className="note offline-bar noprint">{t("shared.offline")}</p>;
}
