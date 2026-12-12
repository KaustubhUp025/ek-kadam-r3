// N1–N3 (/notebook): My sheets, Revisit list, Words I cleared.
// Signed-in users get API data; signed-out see fixture data for the samples.
import { useEffect, useMemo, useState } from "react";
import { subjectLabel, t } from "../i18n";
import { getNotebook, getNotebookAsync, OfflineError, type NotebookData } from "../data";
import type { GlossaryWord, Link, Sheet } from "../lib/workbook";
import { account, settings } from "../lib/storage";
import { useShell } from "../shell/ShellContext";
import { useSpeech } from "../hooks/useSpeech";
import { Btn, BtnLink, Tag } from "../ui/kit";
import { IconBook, IconSpeaker } from "../ui/icons";

type Tab = "sheets" | "revisit" | "words";
const EMPTY: NotebookData = { sheets: [], revisit: [], glossary: [] };

export function NotebookPage() {
  const { lang } = useShell();
  const wl = lang === "hi" ? "hi" as const : "en" as const;
  // Offline problem 5: a signed-in learner never sees the sample notebook as their own, not even while loading.
  const signedIn = !!account();
  const fallback = useMemo(() => (signedIn ? EMPTY : getNotebook(wl)), [wl, signedIn]);
  const [data, setData] = useState<NotebookData>(fallback);
  const [tab, setTab] = useState<Tab>("sheets");
  const [loading, setLoading] = useState(signedIn);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getNotebookAsync(wl).then((d) => { if (!cancelled) { setData(d); setOffline(false); setLoading(false); } },
      (e) => { if (!cancelled) { setData(EMPTY); setOffline(e instanceof OfflineError); setLoading(false); } });
    return () => { cancelled = true; };
  }, [wl]);

  if (offline) {
    return (
      <div className="notebook">
        <header className="notebook-head"><h1><IconBook size={24} /> {t("r5.nb.title")}</h1></header>
        <p className="muted notebook-empty notebook-offline" role="status">{t("r5.offline.notebook")}</p>
      </div>
    );
  }

  return (
    <div className="notebook">
      <header className="notebook-head">
        <h1><IconBook size={24} /> {t("r5.nb.title")}</h1>
      </header>
      <nav className="notebook-tabs" role="tablist" aria-label={t("r5.nb.title")}>
        <TabBtn id="sheets" current={tab} count={data.sheets.length} label={t("r5.nb.sheetsCount", { n: data.sheets.length })} onClick={setTab} />
        <TabBtn id="revisit" current={tab} count={data.revisit.length} label={t("r5.nb.revisitCount", { n: data.revisit.length })} onClick={setTab} />
        <TabBtn id="words" current={tab} count={data.glossary.length} label={t("r5.nb.wordsCount", { n: data.glossary.length })} onClick={setTab} />
      </nav>
      {!signedIn && data.sheets.length ? <p className="muted notebook-sample" id="sampleNote" role="note">{t("r5.nb.sampleNote")}</p> : null}
      {loading ? <p className="muted notebook-loading">…</p> : null}
      {tab === "sheets" ? <SheetsTab sheets={data.sheets} /> : null}
      {tab === "revisit" ? <RevisitTab items={data.revisit} /> : null}
      {tab === "words" ? <WordsTab words={data.glossary} /> : null}
    </div>
  );
}

function TabBtn({ id, current, count, label, onClick }: { id: Tab; current: Tab; count: number; label: string; onClick: (t: Tab) => void }) {
  return (
    <button type="button" role="tab" aria-selected={current === id} className={`notebook-tab${current === id ? " active" : ""}`}
      onClick={() => onClick(id)}>
      {label}
      {count > 0 ? <span className="tab-count">{count}</span> : null}
    </button>
  );
}

/* ---------------- N1: My sheets ---------------- */
function SheetsTab({ sheets }: { sheets: Sheet[] }) {
  if (!sheets.length) return <p className="muted notebook-empty">{t("r5.nb.empty")}</p>;
  return (
    <ul className="notebook-list" role="tabpanel">
      {sheets.map((s) => {
        const done = s.status === "completed";
        const sheetLinks = s.links ?? [];
        // The link /study opens: the one that is now, else a partly saved one.
        const activeLink = done ? sheetLinks.at(-1)
          : sheetLinks.find((l) => l.status === "now") ?? sheetLinks.find((l) => l.status === "partial") ?? sheetLinks[0];
        return (
          <li key={s.sheet_id} className="notebook-card barcard bar-done">
            <div className="nb-card-head">
              <p className="nb-subject">{subjectLabel(s.subject)}</p>
              <Tag tone={done ? "done" : "now"} check={done}>{done ? t("r5.nb.completed") : t("r5.nb.inProgress", { n: activeLink?.link_id ?? 1 })}</Tag>
            </div>
            <h3 className="nb-title">{s.title}</h3>
            {done ? (
              <BtnLink href={`/study?sheet=${encodeURIComponent(s.sheet_id)}&view=draft`} variant="outline">{t("r5.study.draftTitle")}</BtnLink>
            ) : (
              <BtnLink href={`/study?sheet=${encodeURIComponent(s.sheet_id)}`} variant="primary">
                {t("r5.nb.resume", { n: activeLink?.link_id ?? 1 })}</BtnLink>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/* ---------------- N2: Revisit list ---------------- */
function RevisitTab({ items }: { items: { sheet: Sheet; link: Link }[] }) {
  if (!items.length) return <p className="muted notebook-empty">{t("r5.nb.revisitEmpty")}</p>;
  return (
    <ul className="notebook-list" role="tabpanel">
      {items.map((r, i) => (
        <li key={`${r.sheet.sheet_id}-${r.link.link_id}-${i}`} className="notebook-card barcard bar-clue">
          <p className="nb-from">{t("r5.nb.from", { title: r.sheet.title })}</p>
          <h3 className="nb-title">{r.link.label}</h3>
          {r.link.spoken_text ? <p className="nb-words">{r.link.spoken_text}</p> : null}
          <BtnLink href={`/study?sheet=${encodeURIComponent(r.sheet.sheet_id)}`} variant="outline">
            {t("r5.nb.resume", { n: r.link.link_id })}</BtnLink>
        </li>
      ))}
    </ul>
  );
}

/* ---------------- N3: Words I cleared ---------------- */
function WordsTab({ words }: { words: GlossaryWord[] }) {
  const { lang } = useShell();
  const speaker = useSpeech();
  // A signed-in learner's own saved words may use the live voice (kind "word"); the sample words (family "demo") never do.
  const isLive = (w: GlossaryWord) => !!account() && w.family_id !== "demo" && settings().smartCheck !== false;
  if (!words.length) return <p className="muted notebook-empty">{t("r5.nb.wordsEmpty")}</p>;
  return (
    <ul className="notebook-list" role="tabpanel">
      {words.map((w) => (
        <li key={w.word_id} className="notebook-card barcard bar-done">
          <h3 className="nb-term">{w.term}</h3>
          <p className="nb-def">{w.short_answer}</p>
          {w.example ? <p className="nb-ex">{w.example}</p> : null}
          <div className="row">
            <Btn variant="quiet" icon={<IconSpeaker />} onPress={() => void speaker.play(`${w.term}. ${w.short_answer}`,
              { ref: isLive(w) ? { kind: "word", word_id: w.word_id, lang: lang === "hi" ? "hi" : "en" } : undefined })}>{t("r5.doubt.listen")}</Btn>
            <span className="nb-source">{t("r5.nb.from", { title: w.source_title })}</span>
          </div>
        </li>
      ))}
    </ul>
  );
}
