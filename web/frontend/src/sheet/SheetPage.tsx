// /sheet in React (P4): r3's sheet.html + sheet.js. The learner's own words on a ruled notebook page to copy
// down, then notes for adults, teacher notes a grown-up can speak with Wispr Flow, and print.
// ?demo reads the judge tour's session (ek.demoSession), never saved online.
import { useEffect, useRef, useState } from "react";
import { getLang, subjectLabel, t } from "../i18n";
import { routes, saveSessionOnline } from "../lib/api";
import { account, sessionMeta, store, type Card, type Session, type SessionEntry, type SessionNotes } from "../lib/storage";
import { currentSheetId, setCurrentSheet, sheets, sheetWrite } from "../lib/sheets";
import { IconPrint, IconShare } from "../ui/icons";
import { armWispr, cameFromWispr, watchForPaste, wisprHow, type PasteWatch } from "../lib/wispr";
import { useShell } from "../shell/ShellContext";

type Level = "independent" | "withHint" | "prompted" | "notFinished";
const demo = typeof location !== "undefined" && new URLSearchParams(location.search).has("demo");
const key = demo ? "demoSession" : "session";
const notesKey = demo ? "demoSessionNotes" : "sessionNotes";
const noNotes: SessionNotes = { text: "", wispr: false, savedAt: "" };

/** sheet.js lines(): six words to a ruled line, short enough to copy by hand. */
export function lines(text: string, size = 6): string[] {
  const words = text.split(/\s+/);
  const out: string[] = [];
  for (let i = 0; i < words.length; i += size) out.push(words.slice(i, i + size).join(" "));
  return out;
}

/** Support level per answer, in plain words (no clinical labels). */
export function support(e: SessionEntry): Level {
  if (!e.answer) return "notFinished";
  if (e.prompted) return "prompted";
  if (e.rung > 0 || e.helps > 0) return "withHint";
  return "independent";
}

export type Idea = "reached" | "partial" | "different";

// engine.contains_phrase in the browser: whole words on normalized text, tolerant of plurals.
const stems = (text: string) => text.normalize("NFC").replaceAll("’", "'").toLowerCase().replace(/[^\p{L}\p{M}\p{N}' ]/gu, " ")
  .split(/\s+/).filter(Boolean).map((w) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w)).join(" ");
const holds = (text: string, phrase: string) => stems(phrase) !== "" && ` ${stems(text)} `.includes(` ${stems(phrase)} `);

/** Which of the parent's answer words the learner's own words hold. A word the question already says is no
 *  evidence (as on the server), so repeating the question never reads "reached". Rules only, for the grown-up's
 *  sheet; null when there is nothing fair to say: no answer words, no answer, or only the question's words. */
export function idea(card: Card | undefined, answer: string): Idea | null {
  if (!card || !answer.trim()) return null;
  const all = card.concept_rubric?.required ?? [];
  const groups = all.map((g) => g.filter((w) => !holds(card.question_literal, w))).filter((g) => g.length);
  if (!groups.length) return null;
  const hit = groups.filter((g) => g.some((w) => holds(answer, w))).length;
  if (hit === groups.length) return "reached";
  if (hit) return "partial";
  // Only the question's words: an echo, or a retelling that reuses them. The words cannot tell.
  return all.some((g) => g.some((w) => holds(card.question_literal, w) && holds(answer, w))) ? null : "different";
}

const howText = (e: SessionEntry) =>
  e.how ? t(({ voice: "sheet.byVoice", typed: "sheet.byTyped", tap: "sheet.byTap" } as Record<string, string>)[e.how] ?? e.how)
    : t("sheet.notFinished");

export function headline(entries: SessionEntry[]): string {
  const count = (level: Level) => entries.filter((e) => support(e) === level).length;
  return t("sheet.headline", { done: entries.filter((e) => e.answer).length, all: entries.length,
    ind: count("independent"), hint: count("withHint"), prompt: count("prompted") });
}

export function totals(entries: SessionEntry[]): string {
  const sum = (name: keyof SessionEntry) => entries.reduce((total, e) => total + (Number(e[name]) || 0), 0);
  const by = (how: string) => entries.filter((e) => e.how === how).length;
  return t("sheet.totals", { voice: by("voice"), typed: by("typed"), tap: by("tap"), redirects: sum("redirects"),
    echoes: sum("echoes"), helps: sum("helps"), pauses: sum("pauses"), prompted: entries.filter((e) => e.prompted).length });
}

/** sheet.js summary(): the WhatsApp text. */
export function summary(entries: SessionEntry[], notes: string): string {
  const rows = entries.map((e, i) => `${i + 1}. ${e.question}\n   ${e.answer || "(not finished)"}`
    + ` [${t(`sheet.${support(e)}`)}; ${howText(e)}]`);
  return `Ek Kadam homework\n${headline(entries)}\n${rows.join("\n")}\n\n${totals(entries)}`
    + (notes ? `\n\n${t("sheet.teacherNotes")}: ${notes}` : "");
}

const MicIcon = () => (
  <svg className="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
    strokeLinejoin="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>
);

function CopiedTick({ entry }: { entry: SessionEntry }) {
  const id = `${key}|${entry.question}|${entry.answer}`;
  const [on, setOn] = useState(() => store.get("copied", [] as string[]).includes(id));
  return (
    <label className="copied noprint">
      <input type="checkbox" checked={on} onChange={(e) => {
        const checked = e.currentTarget.checked;
        const others = store.get("copied", [] as string[]).filter((item) => item !== id);
        store.set("copied", checked ? [...others, id] : others);
        setOn(checked);
      }} />
      <span>{t("sheet.copiedNote")}</span>
    </label>
  );
}

export function SheetPage() {
  const { lang, setOnlineState } = useShell();
  const [entries, setEntries] = useState<SessionEntry[]>(() => (store.get(key, []) as (SessionEntry | null)[]).filter((e): e is SessionEntry => Boolean(e)));
  // Delete then Undo (the user's pick, polish 2): one tap deletes at once; the copy waits in memory for 10 s.
  const [undo, setUndo] = useState<null | { session: Session | null; notes: SessionNotes | null; copied: string[] | null; entries: SessionEntry[] }>(null);
  const undoTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(undoTimer.current), []);
  const [saved, setSaved] = useState<SessionNotes>(() => store.get(notesKey, noNotes));
  const [notesState, setNotesState] = useState("");
  const [copyStatus, setCopyStatus] = useState("");
  // r5 U2: on a server sheet, the grown-up's flags come back as card ids (summary.flagged); a failed undo says so calmly.
  const [serverFlagged, setServerFlagged] = useState<string[]>([]);
  const [syncLine, setSyncLine] = useState("");
  useEffect(() => {
    if (demo || !currentSheetId()) return;
    void sheetWrite((id) => sheets.get(id)).then((r) => { if (r?.ok) setServerFlagged(r.value.summary.flagged); });
  }, [demo]);
  const notes = useRef<HTMLTextAreaElement>(null);
  const watch = useRef<PasteWatch | null>(null);
  const fromWispr = useRef(saved.wispr);

  const savedState = (n: SessionNotes) => (!n.text ? "" : t(n.wispr ? "sheet.notesSavedWispr" : "sheet.notesSaved"));

  // With a family account, the session (and its notes) is kept there too. The demo never is.
  const syncOnline = async () => {
    if (demo) return;
    const result = await saveSessionOnline(getLang());
    if (result === "saved" || result === "failed") setOnlineState(t(result === "saved" ? "sheet.savedOnline" : "sheet.notSavedOnline"));
  };

  useEffect(() => {
    document.body.classList.add("sheet-page");
    setNotesState(savedState(saved));
    if (entries.length) void syncOnline();
    // The table, the cleanup and the copy page are folded on screen; a printout always has them.
    const unfold = () => document.querySelectorAll<HTMLDetailsElement>("details.a5-more").forEach((d) => { d.open = true; });
    window.addEventListener("beforeprint", unfold);
    return () => { document.body.classList.remove("sheet-page"); window.removeEventListener("beforeprint", unfold); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const field = notes.current;
    if (!field) return;
    field.value = store.get(notesKey, noNotes).text;
    watch.current = watchForPaste(field, () => {
      fromWispr.current = cameFromWispr(field);
      setNotesState(t(fromWispr.current ? "sheet.notesArrived" : "sheet.notesPasted"));
    });
    const onInput = () => { if (field.value.trim() !== store.get(notesKey, noNotes).text) setNotesState(t("sheet.notesUnsaved")); };
    field.addEventListener("input", onInput);
    return () => { watch.current?.stop(); field.removeEventListener("input", onInput); };
  }, []);

  const saveNotes = () => {
    watch.current?.flush();
    const text = notes.current?.value.trim() ?? "";
    let next = noNotes;
    if (!text) { store.remove(notesKey); fromWispr.current = false; } else {
      next = { text, wispr: fromWispr.current, savedAt: new Date().toISOString() };
      store.set(notesKey, next);
    }
    setSaved(next);
    void sheetWrite((id) => sheets.note(id, next.text, next.wispr)).then((r) => { if (r && !r.ok) setSyncLine(t("r5.sync.failed")); });
    // The watcher's "arrived" line may land after flush(); the saved line is the last word.
    setTimeout(() => setNotesState(savedState(next)), 0);
    void syncOnline();
  };

  const count = (level: Level) => entries.filter((e) => support(e) === level).length;
  const head = ["colNum", "colSupport", "colHow", "colRedirects", "colEchoes", "colClues", "colPauses", "colFillers", "colChanged"]
    .map((k) => t(`sheet.${k}`));
  const diffs = entries.map((e, i) => ({ e, i })).filter(({ e }) => e.answer && e.how === "voice" && e.cleaned && e.heard);   // only spoken answers have a cleanup (Neon chat 3)
  const remove = () => {
    window.clearTimeout(undoTimer.current);
    const accountId = sessionMeta().id;
    setUndo({ session: store.get(key, null) as Session | null, notes: store.get(notesKey, null) as SessionNotes | null,
      copied: store.get("copied", null) as string[] | null, entries });
    store.remove(key); store.remove(notesKey); store.remove("copied");
    setEntries([]);
    setCopyStatus("");
    undoTimer.current = window.setTimeout(() => { setUndo(null); setCurrentSheet(""); }, 10_000);
    void sheetWrite((id) => sheets.remove(id));
    // The family account keeps its own copy: it goes too, or the dashboard would still count this session.
    if (!demo && account()) void routes.deleteSession(accountId).catch(() => {});
  };
  const restore = () => {
    if (!undo) return;
    window.clearTimeout(undoTimer.current);
    if (undo.session !== null) store.set(key, undo.session);
    if (undo.notes !== null) store.set(notesKey, undo.notes);
    if (undo.copied !== null) store.set("copied", undo.copied);
    setEntries(undo.entries);
    setUndo(null);
    if (!demo) void saveSessionOnline(getLang());   // Undo puts the account's copy back
    void sheetWrite((id) => sheets.restore(id)).then((r) => {
      if (r && !r.ok) setSyncLine(t(r.status === 410 ? "r5.sync.gone" : "r5.sync.failed"));
    });
  };
  const empty = !entries.length;
  void lang;   // re-render on a language change (the shell's state)

  const answered = entries.filter((e) => e.answer).length;
  const deck = store.get("deck", []) as Card[];
  const originals = store.get("cardOriginals", {}) as Record<string, Card>;
  const localFlags = demo ? [] : (store.get("grownupFlags", []) as number[]);
  const flags = [...new Set([...localFlags, ...deck.flatMap((c, i) => (serverFlagged.includes(c.card_id) ? [i] : []))])];
  const subject = deck.length ? subjectLabel(deck[0].subject) : "";
  const started = store.get("sessionMeta", null) as { startedAt?: string } | null;
  const day = new Date(started?.startedAt || Date.now()).toLocaleDateString(lang === "hi" ? "hi-IN" : "en-IN", { day: "numeric", month: "short" });
  const clueKind = (rung: number) => t(rung <= 1 ? "r5.clue.kind1" : rung === 2 ? "r5.clue.kind2" : "r5.clue.kind3");

  return (
    <div className="sheet-wrap a5">
      <div className="a5-cols">
        <div className="a5-main">
          <header className="a5-head">
            <p className="eyebrow">{[t("r5.sheet.kicker"), subject, day].filter(Boolean).join(" · ")}</p>
            <h1 id="copyTitle">{t("r5.sheet.title")}</h1>
            <p className="a5-lead">{t("r5.sheet.lead")}</p>
          </header>
          {empty ? (
            <div className="notebook" id="notebook">
              <p>{t("sheet.noAnswers")}</p>
              {/* P7 (Neon): the empty sheet is not a dead end. */}
              <p className="row noprint empty-links">
                {account() && !demo ? <>
                  <a className="btn btn-primary btn-adult" id="toDashboard" href="/">{t("r5.sheet.dashboard")}</a>
                  <a className="btn btn-quiet btn-adult" href="/prep">{t("parent.start")}</a>
                </> : <>
                  <a className="btn btn-primary btn-adult" href="/prep">{t("parent.start")}</a>
                  <a className="btn btn-quiet btn-adult" href="/judge">{t("parent.judgeOpen")}</a>
                </>}</p>
            </div>
          ) : <>
            <h2 className="a5-tally">{t(answered === 1 ? "r5.sheet.tallyOne" : "r5.sheet.tally", { n: answered, ind: count("independent"), hint: count("withHint") + count("prompted") })}</h2>
            <ol className="a5-list">
              {entries.map((e, i) => {
                const level = support(e);
                const card = deck[i];
                const edited = card ? Boolean(originals[card.card_id]) : false;
                // Only when the card at this place is still the question that was answered.
                const found = card?.question_literal === e.question ? idea(card, e.answer) : null;
                return (
                  <li key={`${i}-${e.question}`} className={`barcard ${level === "independent" ? "bar-done" : level === "notFinished" ? "bar-none" : "bar-now"} a5-row`}>
                    <p className="said-q">{t("r5.done.qLine", { n: i + 1, q: e.question })}</p>
                    {e.answer ? <p className="said-a">“{e.answer}”</p> : null}
                    {found ? <p className="a5-idea"><span className="tag tag-clue-outline">{t(`r5.sheet.idea.${found}`)}</span></p> : null}
                    <p className="a5-meta">
                      {level === "independent" ? <span className="a5-own">{t("sheet.independent")}</span>
                        : level === "notFinished" ? <span className="tag tag-clue-outline">{t("r5.done.waiting")}</span>
                        : <span className="a5-clue">{t("r5.sheet.clueHelped", { n: Math.max(1, e.rung), kind: clueKind(e.rung) })}</span>}
                      <span className="a5-dot" aria-hidden="true">·</span>
                      <span>{t("r5.sheet.from", { n: i + 1 })}{edited ? ` · ${t("r5.sheet.edited")}` : ""}</span>
                    </p>
                  </li>);
              })}
            </ol>
            {flags.length ? (
              <section className="barcard bar-now a5-flags" aria-labelledby="flagsTitle">
                <h2 id="flagsTitle">{t("r5.sheet.flagsTitle")}</h2>
                {flags.map((n) => (
                  <div key={n} className="a5-flag">
                    <p className="a5-flag-q">{t("r5.sheet.flagged", { n: n + 1 })}</p>
                    <p className="a5-flag-how">{t("r5.sheet.flaggedHow", { n: n + 1 })}</p>
                  </div>))}
              </section>) : null}
            {diffs.length ? (
              <details className="a5-more">
                <summary>{t("sheet.cleanup")}</summary>
                <div id="diffs">
                  {diffs.map(({ e, i }) => (
                    <p key={i}><b>{`${i + 1}. ${t("sheet.heard")}`}</b>{e.heard}<br />
                      <b>{t(demo ? "sheet.cleaned" : "sheet.wispr")}</b>{e.cleaned}<br />
                      <b>{t("sheet.kept")}</b>{e.answer}</p>))}
                </div>
              </details>) : null}
            <details className="by-question a5-more">
              <summary>{t("sheet.byQuestion")}</summary>
              <p className="muted">{t("sheet.notAssessment")}</p>
              <p id="totals">{totals(entries)}</p>
              <div className="scroll"><table id="table"><tbody>
                <tr>{head.map((h) => <th key={h} scope="col">{h}</th>)}</tr>
                {entries.map((e, i) => {
                  const row = [i + 1, t(`sheet.${support(e)}`), howText(e), e.redirects, e.echoes, e.rung, e.pauses, e.fillers, e.selfCorrections];
                  return <tr key={i}>{row.map((v, c) => <td key={c} data-label={head[c]}
                    data-zero={c > 2 && !Number(v) ? "" : undefined}>{String(v ?? 0)}</td>)}</tr>;
                })}
              </tbody></table></div>
            </details>
            <details className="a5-more a5-copy">
              <summary>{t("sheet.copyTitle")}</summary>
              <div className="notebook-page">
              <p className="copy-lead">{t("sheet.copyLead")}</p>
              <div className="notebook" id="notebook">
                {entries.map((e, i) => (
                  <div className="copy-item" key={`${i}-${e.question}`}>
                    <h2>{`${i + 1}. ${e.question}`}</h2>
                    {e.answer ? lines(e.answer).map((line, n) => <p key={n}>{line}</p>) : <p className="not-finished">{t("sheet.notFinished")}</p>}
                    {e.answer ? <CopiedTick entry={e} /> : null}
                  </div>))}
              </div>
              </div>
            </details>
          </>}
        </div>

        <aside className="a5-side" hidden={empty}>
          <section id="notesBox" aria-labelledby="notesTitle">
            <h2 id="notesTitle">{t("r5.sheet.notesTitle")}</h2>
            <p className="muted noprint" id="notesHow">{wisprHow("sheet.notesHow")}</p>
            <div className="a5-note noprint">
              <label htmlFor="notes" className="eyebrow">{t("r5.sheet.yourNote")}</label>
              <textarea id="notes" ref={notes} rows={4} placeholder={t("sheet.notesPlaceholder")} />
              <div className="row notes-actions">
                <button type="button" id="speakNotes" className="speak-field btn btn-quiet btn-adult"
                  onClick={() => { if (notes.current) { armWispr(notes.current); notes.current.focus(); } setNotesState(wisprHow("parent.speakHow")); }}>
                  <MicIcon /><span>{t("parent.speakField")}</span></button>
                <button type="button" id="saveNotes" className="btn btn-tint btn-adult" onClick={saveNotes}>{t("sheet.saveNotes")}</button>
              </div>
              <p id="notesState" role="status">{notesState}</p>
            </div>
            <p id="notesPrint" className="printonly">{saved.text}</p>
          </section>
          <div className="a5-actions noprint">
            <button type="button" id="print" className="btn btn-primary btn-adult" hidden={empty} onClick={() => window.print()}>
              <IconPrint /><span>{t("r5.sheet.print")}</span></button>
            <button type="button" className="btn btn-outline btn-adult" id="copy" hidden={empty} onClick={async () => {
              const text = summary(entries, store.get(notesKey, noNotes).text.trim());
              try { await navigator.clipboard.writeText(text); setCopyStatus(t("sheet.copiedWhatsApp")); } catch { setCopyStatus(text); }
            }}><IconShare /><span>{t("sheet.copy")}</span></button>
            <p id="copyStatus" role="status">{copyStatus}</p>
            {syncLine ? <p className="sync-line" role="status">{syncLine}</p> : null}
          </div>
          <section className="a5-privacy noprint">
            <p>{t("r5.sheet.privacy")}</p>
            <div className="row">
              <button type="button" id="clear" className="btn btn-stone btn-adult" hidden={empty} onClick={remove}>{t("sheet.delete")}</button>
              <span className="muted">{t("r5.sheet.undoFor")}</span>
            </div>
            <p className="muted">{t("sheet.shareCue")}</p>
          </section>
        </aside>
      </div>
      {undo ? (
        <p className="undo-line noprint" role="status">{t("sheet.deleted")}{" "}
          <button type="button" id="undoDelete" className="btn btn-tint btn-adult" onClick={restore}>{t("sheet.undo")}</button></p>
      ) : null}
    </div>
  );
}
