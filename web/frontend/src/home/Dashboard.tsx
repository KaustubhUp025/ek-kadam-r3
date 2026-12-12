// The signed-in parent's dashboard (top of Home): who is signed in, what was saved, and the next steps.
// Everything shown comes from the family's own account; nothing here is sample data.
import { useEffect, useState } from "react";
import { t } from "../i18n";
import { getNotebookAsync } from "../data";
import { routes, saveSessionOnline, type SavedSession } from "../lib/api";
import { settings } from "../lib/storage";
import { useShell } from "../shell/ShellContext";
import { BtnLink } from "../ui/kit";

type Load = { sessions: SavedSession[]; nickname: string; sheets: number | null; ok: boolean };

/** Answered questions, and how many of them the learner did without a clue. */
export function tally(session: SavedSession): { answered: number; total: number; alone: number } {
  const entries = Array.isArray(session.entries) ? session.entries : [];
  const answered = entries.filter((e) => e.answer).length;
  const alone = entries.filter((e) => e.answer && e.rung === 0 && e.helps === 0).length;
  return { answered, total: entries.length, alone };
}

export function Dashboard() {
  const { lang } = useShell();
  const [data, setData] = useState<Load | null>(null);
  useEffect(() => {
    let live = true;
    void (async () => {
      // A session finished before signing in is still only in this browser: keep it in the account first,
      // so the card here and the count agree with the sheet.
      await saveSessionOnline(lang === "hi" ? "hi" : "en").catch(() => {});
      const [mine, book] = await Promise.allSettled([routes.sessions(), getNotebookAsync(lang === "hi" ? "hi" : "en")]);
      if (!live) return;
      setData({
        ok: mine.status === "fulfilled",
        sessions: mine.status === "fulfilled" && Array.isArray(mine.value.sessions) ? mine.value.sessions : [],
        nickname: mine.status === "fulfilled" ? String(mine.value.nickname ?? "") : "",
        sheets: book.status === "fulfilled" && Array.isArray(book.value.sheets) ? book.value.sheets.length : null,
      });
    })();
    return () => { live = false; };
  }, [lang]);

  // The newest by its own start time: the server does not promise an order.
  const last = data?.sessions.length ? [...data.sessions].sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)))[0] : undefined;
  const lastTally = last ? tally(last) : null;
  const voiceOn = Boolean(settings().consentAt);
  const when = last ? new Date(last.startedAt).toLocaleDateString(lang === "hi" ? "hi-IN" : "en-IN", { day: "numeric", month: "short" }) : "";
  return (
    <section className="dash" id="dashboard" aria-labelledby="dashTitle">
      <p className="kicker">{t("r5.dash.kicker")}</p>
      <h1 id="dashTitle">{data?.nickname ? t("r5.dash.welcomeName", { name: data.nickname }) : t("r5.dash.welcome")}</h1>
      <div className="dash-grid">
        <div className="info-card">
          <h2>{t("r5.dash.lastTitle")}</h2>
          {!data ? <p className="muted">…</p> : !data.ok ? <p className="muted">{t("r5.dash.unavailable")}</p>
            : last && lastTally ? <p>{t("r5.dash.lastLine", { date: when, n: lastTally.answered, of: lastTally.total, alone: lastTally.alone })}</p>
            : <p className="muted">{t("r5.dash.noSessions")}</p>}
          {data?.ok ? <p className="muted">{t("r5.dash.savedCount", { n: data.sessions.length })}</p> : null}
        </div>
        <div className="info-card">
          <h2>{t("r5.dash.notebookTitle")}</h2>
          <p>{data?.sheets === null || data === null ? "…" : t("r5.dash.notebookLine", { n: data.sheets })}</p>
        </div>
        <div className="info-card">
          <h2>{t("r5.dash.voiceTitle")}</h2>
          <p>{t(voiceOn ? "r5.dash.voiceOn" : "r5.dash.voiceOff")}</p>
        </div>
      </div>
      <div className="row dash-actions">
        <BtnLink href="/prep" variant="primary" id="dashStart">{t("r5.dash.start")}</BtnLink>
        <BtnLink href="/educator" variant="quiet" id="dashProgress">{t("acct.progress")}</BtnLink>
        <BtnLink href="/notebook" variant="quiet" id="dashNotebook">{t("r5.nb.title")}</BtnLink>
        <BtnLink href="/sheet" variant="quiet" id="dashSheet">{t("r5.home.seeSheet")}</BtnLink>
      </div>
    </section>
  );
}
