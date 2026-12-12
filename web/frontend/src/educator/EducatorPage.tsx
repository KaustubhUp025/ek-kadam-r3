// /educator in React (P5): r3's educator.html + educator.js. A teacher link (#t=…, look-only) or the parent's own
// sign-in on this phone. Saved sessions, a plain-count profile, and changes only the parent can approve.
import { useCallback, useEffect, useState } from "react";
import { getLang, serverText, t } from "../i18n";
import { ApiError, routes, type SavedEntry, type SessionsReply, type Suggestion } from "../lib/api";
import { account, eduToken, saveSettings } from "../lib/storage";
import { useShell } from "../shell/ShellContext";

const SUPPORT = ["independent", "withHint", "prompted", "notFinished"] as const;
const SETTING_NAME: Record<string, string> = { patience: "edu.wait", breakAfter: "edu.breakAt" };
const dateText = (iso?: string) => (iso ? new Date(iso).toLocaleDateString(getLang() === "hi" ? "hi-IN" : "en-IN",
  { day: "numeric", month: "short" }) : "");
const valueText = (setting: string, v: number | null | undefined) => (setting === "patience" ? t("edu.sec", { s: v ?? "" })
  : v ? t("edu.minute", { m: v }) : t("edu.off"));

export function supportOf(e: Pick<SavedEntry, "answer" | "prompted" | "rung" | "helps">): (typeof SUPPORT)[number] {
  if (!e.answer) return "notFinished";
  if (e.prompted) return "prompted";
  return e.rung > 0 || e.helps > 0 ? "withHint" : "independent";
}

/** Takes a #t= link into sessionStorage and out of the address bar (history and screenshots). */
function takeLink(): boolean {
  const next = new URLSearchParams(location.hash.slice(1)).get("t");
  if (!next) return false;
  eduToken.set(next);
  history.replaceState(null, "", location.pathname);
  return true;
}

const LockIcon = () => (
  <svg className="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
    strokeLinejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></svg>
);

function SuggestionCard({ s, parent, token, onApproved }: { s: Suggestion; parent: boolean; token: string; onApproved: () => void }) {
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState("");
  return (
    <div className="suggestion">
      <p className="why">{t(s.reason, s.params)}</p>
      <p className="change-line">
        <span className="what">{t(SETTING_NAME[s.setting])}</span>
        <span className="from">{valueText(s.setting, s.current)}</span>
        <span aria-hidden="true">→</span>
        <span className="to">{valueText(s.setting, s.value)}</span>
      </p>
      <div className="row">
        {parent ? <button type="button" className="primary" disabled={busy} onClick={async () => {
          setBusy(true);
          try {
            // The same token that loaded the page (and decided "parent") approves: no mixing a link with the sign-in.
            const reply = await routes.approve(s.setting, s.value, token);
            saveSettings({ [s.setting]: reply.settings[s.setting] });   // this phone uses it at once
            setState(t("edu.approved"));
            onApproved();
          } catch (error) { setBusy(false); setState(serverText((error as Error).message)); }
        }}>{t("edu.approve")}</button> : null}
        {parent ? <span className="muted" role="status">{state}</span>
          : <span className="muted lock" role="status"><LockIcon />{t("edu.parentOnly")}</span>}
      </div>
    </div>
  );
}

export function EducatorPage() {
  const { lang } = useShell();
  const [data, setData] = useState<SessionsReply | null>(null);
  const [who, setWho] = useState("");
  const [token, setToken] = useState("");

  const load = useCallback(async () => {
    const token = eduToken.get() || account()?.token;
    if (!token) { setData(null); setToken(""); setWho(t("edu.noLink")); return; }
    try {
      const reply = await routes.sessions(token);
      setToken(token);
      setData(reply);
    } catch (error) {
      setData(null);
      setWho(error instanceof ApiError && error.status === 401 ? t("edu.ended") : serverText((error as Error).message));
    }
  }, []);

  useEffect(() => {
    takeLink();
    void load();
    const onHash = () => { if (takeLink()) void load(); };   // a new link pasted into an open tab
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, [load]);

  void lang;   // the shell re-renders this page on a language change
  const parent = data?.kind === "parent";
  const title = !data ? t("edu.pageTitle") : data.nickname ? t("edu.for", { name: data.nickname })
    : data.family ? t("edu.forFamily", { code: data.family }) : t("edu.pageTitle");
  const whoText = !data ? who : parent ? t("edu.parentView")
    : data.expires ? t("edu.readOnlyUntil", { date: dateText(data.expires) }) : t("edu.readOnly");
  const p = data?.profile;
  // What was seen, then (apart) what is set now: a setting is not an observation (critique polish 2).
  const facts: [string, string][] = p ? [
    [t("edu.medianPause"), p.median_pause_s == null ? t("edu.none") : t("edu.seconds", { s: p.median_pause_s, n: p.pauses_counted })],
    [t("edu.firstBreak"), p.first_break_min == null ? t("edu.none") : t("edu.minute", { m: p.first_break_min })],
    [t("edu.firstDrift"), p.first_drift_min == null ? t("edu.none") : t("edu.minute", { m: p.first_drift_min })],
  ] : [];
  const settingsNow: [string, string][] = p ? [
    [t("edu.wait"), valueText("patience", p.settings.patience)],
    [t("edu.breakAt"), valueText("breakAfter", p.settings.breakAfter)],
  ] : [];
  const noSuggestions = !p?.suggestions.length;
  const depth = p ? Object.entries(p.clue_depth) : [];

  return (
    <div className="edu-wrap">
      <header className="edu-head">
        <div>
          <h1 id="eduTitle">{title}</h1>
          <p className={`ribbon${parent ? " parent" : data ? " look" : ""}`} id="eduWho" role="status">
            {data && !parent ? <LockIcon /> : null}{whoText}</p>
        </div>
        <a className="button quiet noprint" href="/" id="eduBack" hidden={!parent && Boolean(data)}>
          <svg className="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"
            strokeLinejoin="round" aria-hidden="true"><path d="M10 6l-6 6 6 6M4 12h16" /></svg>
          <span>{t("edu.back")}</span></a>
      </header>

      <div id="eduBody" hidden={!data}>
        <section className={`panel${noSuggestions ? " later" : ""}`} aria-labelledby="sugTitle">
          <h2 id="sugTitle">{t("edu.suggestions")}</h2>
          <div id="suggestions">
            {!p?.suggestions.length ? <p className="muted">{t("edu.noSuggestions")}</p>
              : p.suggestions.map((s) => <SuggestionCard key={`${s.setting}-${s.value}`} s={s} parent={parent} token={token} onApproved={() => void load()} />)}
          </div>
          <h3 hidden={!data?.changes.length}>{t("edu.changes")}</h3>
          <ul id="changes">
            {data?.changes.slice().reverse().map((c, i) => (
              <li key={i}>{t("edu.change", { at: dateText(c.at), what: t(SETTING_NAME[c.setting]),
                from: valueText(c.setting, c.from), to: valueText(c.setting, c.to) })}</li>
            ))}
          </ul>
        </section>

        <section className="panel" aria-labelledby="profTitle">
          <h2 id="profTitle">{t("edu.profile")}</h2>
          <p className="muted" id="profNote">{p ? t("edu.profileNote", { n: p.looked_at }) : ""}</p>
          <dl className="facts" id="facts">
            {facts.map(([label, value]) => <div key={label} className="fact"><dt>{label}</dt><dd>{value}</dd></div>)}
          </dl>
          <h3>{t("edu.settingsNow")}</h3>
          <dl className="settings-now">
            {settingsNow.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
          </dl>
          <h3>{t("edu.trend")}</h3>
          <div className="scroll"><table id="trend"><tbody>
            <tr><th scope="col">{t("edu.date")}</th>{SUPPORT.map((k) => <th key={k} scope="col">{t(`sheet.${k}`)}</th>)}</tr>
            {p?.trend.map((row, i) => (
              <tr key={i}><td data-label={t("edu.date")}>{dateText(row.date)}</td>
                {SUPPORT.map((k) => <td key={k} data-label={t(`sheet.${k}`)}>{String(row[k])}</td>)}</tr>
            ))}
          </tbody></table></div>
          <h3>{t("edu.depth")}</h3>
          <p id="depth">{depth.length ? depth.map(([subject, n]) => `${subject}: ${n}`).join(" · ") : t("edu.none")}</p>
        </section>

        <section className="panel" aria-labelledby="sesTitle">
          <h2 id="sesTitle">{t("edu.sessions")}</h2>
          <div id="sessions">
            {!data?.sessions.length ? <p className="muted">{t("edu.noSessions")}</p> : data.sessions.map((s, i) => {
              const levels = s.entries.map(supportOf);
              const done = s.entries.filter((e) => e.answer).length;
              return (
                <details className="session" key={s.id ?? i}>
                  <summary>{t("edu.sessionLine", { date: dateText(s.startedAt), done, all: s.entries.length,
                    ind: levels.filter((l) => l === "independent").length, hint: levels.filter((l) => l === "withHint").length,
                    prompt: levels.filter((l) => l === "prompted").length })}</summary>
                  {s.notes?.text ? <p className="notes"><b>{`${t("edu.notes")}: `}</b>{s.notes.text}
                    {s.notes.wispr ? <span className="muted">{` ${t("edu.fromWispr")}`}</span> : null}</p> : null}
                  <h4>{t("edu.answers")}</h4>
                  <ol>
                    {s.entries.map((e, n) => (
                      <li key={n}><b>{e.question}</b><br />{`${e.answer || t("sheet.notFinished")} `}
                        <span className={`level ${supportOf(e)}`}>{t(`sheet.${supportOf(e)}`)}</span></li>
                    ))}
                  </ol>
                </details>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
}
