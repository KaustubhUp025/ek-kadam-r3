// /study?sheet=… — the 16+ workbook (r5 A6, A6o, A7, A7-doubt, A8).
//   ?view=brief     A6  plan + "Read first"
//   ?view=original  A6o the original page
//   ?view=draft     A8  answer + receipt
//   (otherwise)     A7  workbench on the active link
import { useCallback, useEffect, useMemo, useState } from "react";
import { getLang, subjectLabel, t } from "../i18n";
import { checkLinkAsync, getStudySheet, getStudySheetAsync, isSample, OfflineError, SAMPLE_IDS, type AnswerCheck } from "../data";
import { AnswerFeedback } from "./AnswerFeedback";
import { ApiError } from "../lib/api";
import { clearDraft, readDraft, writeDraft } from "../lib/drafts";
import type { Link, LinkStatus, Sheet } from "../lib/workbook";
import { links as linksApi, sheets as sheetsApi, type DraftReply, type DoubtReply, type SpeakRef } from "../lib/sheets";
import { account, saveSettings, settings } from "../lib/storage";
import { useShell } from "../shell/ShellContext";
import { useSpeech } from "../hooks/useSpeech";
import { IDEA_VOICE, ideaSpeech } from "./ideaSpeech";
import { useVoiceCommands, type Heard } from "./useVoiceCommands";
import { VOICE_COMMANDS_ON } from "./voiceCommands";
import { Btn, BtnLink, ClueRung, DoubtCard, IdeaCard, Reflection, Segmented, SpineStrip, stateWord, Tag, WisprField, type StepState } from "../ui/kit";
import { IconBack, IconCopy, IconCup, IconDoc, IconMap, IconMic, IconPen, IconSpeaker } from "../ui/icons";

type View = "brief" | "original" | "work" | "draft" | "stopped";
/** A partly saved step is "Partial" until the learner is back on it; only one step reads "Now" (U1). */
const stateOf = (s: LinkStatus, current: boolean): StepState => (s === "partial" ? (current ? "now" : "partial") : s);
const pad = (n: number) => String(n).padStart(2, "0");

/** May this sheet use Google's AI? An 18+ learner says so once, at the start (user, 12 Dec); for 16-17 the parent
 *  agreed at setup and the server checks it. The samples and signed-out visitors never do. */
const googleOk = (sheet: Sheet, choice = settings().smartCheck) =>
  !!account() && !isSample(sheet.sheet_id) && (!sheet.learner_18_plus || choice === true);

/** The live voice reads a learner's own sheet; otherwise the recorded clip or the browser's voice. */
function liveRef(sheet: Sheet, ref: Omit<SpeakRef, "sheet_id" | "lang">, lang: string): SpeakRef | undefined {
  return googleOk(sheet) ? { ...ref, sheet_id: sheet.sheet_id, lang: lang === "hi" ? "hi" : "en" } : undefined;
}

export function StudyPage() {
  const { lang } = useShell();
  const params = useMemo(() => new URLSearchParams(typeof location === "undefined" ? "" : location.search), []);
  const sheetId = params.get("sheet");
  const wl = lang === "hi" ? "hi" : "en";
  const sample = useMemo(() => getStudySheet(sheetId, wl), [sheetId, wl]);
  // B2: a learner's own sheet lives on the server; the samples stay on the device.
  const fetchOwn = !sample && !!sheetId && !!account();   // signed out, only the samples can open
  const [own, setOwn] = useState<Sheet | null | "loading" | "offline" | "down">(fetchOwn ? "loading" : null);
  useEffect(() => {
    if (!fetchOwn) return;
    let live = true;
    setOwn("loading");
    // A learner's own 16+ sheet that was made but never started (a paste left half-done) is started here: it needs no
    // parent approval, and without it every answer is refused with "Start the session before answering".
    const open = async () => {
      const s = await getStudySheetAsync(sheetId, wl);
      if (s && s.track === "16plus" && s.status === "prep") {
        try { await sheetsApi.start(s.sheet_id); return { ...s, status: "in_progress" as const }; } catch { return s; }
      }
      return s;
    };
    void open().then((s) => { if (live) setOwn(s); },
      (e) => { if (live) setOwn(e instanceof OfflineError ? "offline" : "down"); });
    return () => { live = false; };
  }, [fetchOwn, sheetId, wl]);
  const initial = sample ?? (own === "loading" || own === "offline" || own === "down" ? null : own);
  if (own === "loading") return <p className="study-loading muted" role="status">{t("r5.study.loading")}</p>;
  // Offline problem 4: the learner's own sheet is on the server, so say so instead of "Pick a topic".
  if (own === "offline" || own === "down") return <StudyUnavailable why={own} />;
  if (!initial) return <StudyEmpty />;
  return <Workbook key={`${initial.sheet_id}-${lang}`} initial={initial} startView={params.get("view")} />;
}

function StudyUnavailable({ why }: { why: "offline" | "down" }) {
  return (
    <section className={`study-empty study-${why} barcard bar-none`}>
      <p role="status">{t(why === "offline" ? "r5.offline.sheet" : "parent.unreachable")}</p>
      <div className="row"><BtnLink href="/">{t("r5.study.home")}</BtnLink></div>
    </section>
  );
}

function StudyEmpty() {
  return (
    <section className="study-empty barcard bar-none">
      <h1>{t("r5.study.emptyTitle")}</h1>
      <p>{t("r5.study.emptyText")}</p>
      <div className="row">
        <BtnLink href={`/study?sheet=${SAMPLE_IDS.rbi}&view=brief`} variant="primary">{t("r5.home.rbiTitle")}</BtnLink>
        <BtnLink href="/">{t("r5.study.home")}</BtnLink>
      </div>
    </section>
  );
}

function Workbook({ initial, startView }: { initial: Sheet; startView: string | null }) {
  const [sheet, setSheet] = useState<Sheet>(initial);
  const fresh = sheet.links.every((l) => l.status !== "done" && !l.spoken_text);
  // Nothing left to start: every link is done, or saved as partial. The learner can then see their sheet.
  const finishable = sheet.links.every((l) => l.status === "done" || l.status === "partial");
  const defaultView: View = startView === "original" ? "original" : startView === "draft" ? "draft" : startView === "brief" || fresh ? "brief" : "work";
  const [view, setView] = useState<View>(defaultView);
  const [smart, setSmart] = useState(() => settings().smartCheck);   // undefined: not asked yet
  const chooseSmart = (on: boolean) => { saveSettings({ smartCheck: on }); setSmart(on); };
  const ask = smart === undefined && sheet.learner_18_plus && !!account() && !isSample(sheet.sheet_id) ? (
    <div className="barcard bar-doubt smart-ask" role="group" aria-labelledby="smartTitle">
      <p className="refl-head" id="smartTitle">{t("r5.smart.title")}</p>
      <p>{t("r5.smart.text")}</p>
      <div className="row">
        <Btn variant="primary" onPress={() => chooseSmart(true)}>{t("r5.smart.allow")}</Btn>
        <Btn variant="outline" onPress={() => chooseSmart(false)}>{t("r5.smart.keep")}</Btn>
      </div>
    </div>) : null;
  const go = (v: View) => {
    setView(v);
    const url = new URL(location.href);
    if (v === "work") url.searchParams.delete("view"); else url.searchParams.set("view", v);
    history.replaceState(null, "", url);
    window.scrollTo({ top: 0 });
  };
  const steps = sheet.links.map((l, i) => ({ label: l.label, state: stateOf(l.status, i === sheet.active_link_idx) }));
  const setLink = (idx: number, patch: Partial<Link>) =>
    setSheet((s) => ({ ...s, links: s.links.map((l, i) => (i === idx ? { ...l, ...patch } : l)) }));
  const moveOn = (idx: number, status: LinkStatus) => setSheet((s) => {
    const links = s.links.map((l, i) => (i === idx ? { ...l, status } : l));
    // The same order as the server's links.advance_link, so a reload lands on the same link: the first
    // "next" link, otherwise (test5) a link saved as partial, so the learner can still finish it.
    const next = links.findIndex((l) => l.status === "next");
    if (next >= 0) links[next] = { ...links[next], status: "now" };
    const back = next >= 0 ? -1 : links.findIndex((l, i) => i !== idx && l.status === "partial");
    return { ...s, links, active_link_idx: next >= 0 ? next : back >= 0 ? back : idx };
  });

  if (view === "stopped") {
    return (
      <div className="study study-work">
        <SpineStrip steps={steps} />
        <section className="study-break work-card" aria-labelledby="stoppedTitle">
          <h1 id="stoppedTitle" className="work-prompt">{t("r5.study.stoppedTitle")}</h1>
          <p>{t("r5.study.stoppedText")}</p>
          <div className="row"><BtnLink href="/" variant="primary">{t("r5.study.toHome")}</BtnLink></div>
        </section>
      </div>);
  }
  if (view === "draft") {
    return <DraftView sheet={sheet} steps={steps} onBack={() => go("work")} onEditLink={(idx) => { setSheet((s) => ({ ...s, active_link_idx: idx })); go("work"); }} />;
  }
  if (view === "work") {
    // One desk per link: its words, feedback, clues and open doubt must not carry over to the next link.
    return <>{ask}<LinkDesk key={`${sheet.sheet_id}-${sheet.links[sheet.active_link_idx].link_id}`} sheet={sheet} steps={steps} onLink={setLink} onMoveOn={moveOn} onOriginal={() => go("original")}
      onDraft={finishable ? () => go("draft") : undefined} onFinish={() => go("draft")} onStopped={() => { setView("stopped"); window.scrollTo({ top: 0 }); }}
      smart={smart} onSmart={chooseSmart} /></>;
  }
  return (
    <div className="study">
      <Segmented label={t("r5.study.viewLabel")} value={view} onChange={(v) => go(v)}
        options={[{ value: "brief" as View, label: t("r5.xray.map"), icon: <IconMap size={20} /> },
          { value: "original" as View, label: t("r5.xray.original"), icon: <IconDoc size={20} /> }]} />
      <header className="study-head">
        <p className="eyebrow">{t("r5.study.kicker", { subject: subjectLabel(sheet.subject) })}</p>
        <h1 id="studyTitle">{sheet.title}</h1>
      </header>
      {ask}
      {view === "original" ? <OriginalPage sheet={sheet} onBack={() => go("brief")} /> : <Brief sheet={sheet} steps={steps} onStart={() => go("work")} />}
    </div>
  );
}

/* ---------------- A6: the plan and "Read first" ---------------- */
function Brief({ sheet, steps, onStart }: { sheet: Sheet; steps: { label: string; state: StepState }[]; onStart: () => void }) {
  const [open, setOpen] = useState(0);
  const [example, setExample] = useState(false);
  const { lang } = useShell();
  const speaker = useSpeech();
  const active = sheet.active_link_idx;   // the step Start opens
  return <>
    <p className="finish-line"><b>{t("r5.study.finish", { n: sheet.links.length })}</b><span>{t("r5.study.finishNote")}</span></p>
    <div className="brief-cols">
      <section aria-labelledby="planTitle">
        <h2 id="planTitle" className="brief-label">{t("r5.plan.your")}</h2>
        <ol className="plan-list">
          {steps.map((s, i) => (
            <li key={i} className={`plan-item st-${s.state}`} aria-current={s.state === "now" ? "step" : undefined}>
              <span className="spine-num">{pad(i + 1)}</span>
              <div className="plan-card">
                <p className="plan-name">{s.label}<Tag tone={s.state === "done" ? "done" : s.state === "now" ? "now" : "next"} check={false}>
                  {stateWord(s.state)}</Tag></p>
                {s.state === "now" ? <p className="plan-sub">{t("r5.study.stepReady", { n: i + 1 })}</p> : null}
              </div>
            </li>))}
        </ol>
      </section>
      <section aria-labelledby="readTitle">
        <h2 id="readTitle" className="brief-label">{t("r5.study.readFirst")}</h2>
        <div className="idea-list">
          {sheet.links.map((l, i) => i === open ? (
            <IdeaCard key={i} n={i + 1} of={sheet.links.length}
              actions={<>
                <Btn variant="outline" icon={<IconSpeaker />} onPress={() => void speaker.play(ideaSpeech(l, example),
                  { who: IDEA_VOICE, ref: liveRef(sheet, { kind: "link_idea", link_id: l.link_id, with_example: example }, lang) })}>{t("r5.gloss.listen")}</Btn>
                <Btn variant="tint" aria-expanded={example} onPress={() => setExample(!example)}>{t("r5.idea.example")}</Btn>
              </>}>
              <p className="idea-title">{l.label}</p>
              <p className="idea-text">{l.idea_text}</p>
              {example ? <p className="idea-ex">{l.idea_example}</p> : null}
            </IdeaCard>
          ) : (
            <button key={i} type="button" className="idea-closed" aria-expanded={false} onClick={() => { setOpen(i); setExample(false); }}>
              <span>{t("r5.idea.of", { n: i + 1, of: sheet.links.length })} · {l.label}</span><span className="idea-open">{t("r5.idea.open")}</span>
            </button>))}
        </div>
      </section>
    </div>
    <div className="brief-start">
      <Btn variant="primary" icon={<IconMic />} onPress={onStart}>{t("r5.study.startLink", { n: active + 1 })}</Btn>
    </div>
  </>;
}

/* ---------------- A6o: the original page ---------------- */
function OriginalPage({ sheet, onBack }: { sheet: Sheet; onBack: () => void }) {
  return (
    <section className="orig-tray study-orig" aria-label={t("r5.xray.original")}>
      <div className="orig-paper">
        {sheet.original_text.split(/\n+/).map((p, i) => <p key={i}>{p}</p>)}
      </div>
      {sheet.pii_redacted ? <p className="orig-note">{t("r5.study.redacted")}</p> : null}
      <Btn variant="link" onPress={onBack}>{t("r5.study.backToMap")}</Btn>
    </section>
  );
}

/* ---------------- A7: one link at a time ---------------- */
function LinkDesk({ sheet, steps, onLink, onMoveOn, onOriginal, onDraft, onFinish, onStopped, smart, onSmart }: { sheet: Sheet; steps: { label: string; state: StepState }[];
  onLink: (idx: number, patch: Partial<Link>) => void; onMoveOn: (idx: number, status: LinkStatus) => void; onOriginal: () => void; onDraft?: () => void;
  onFinish: () => void; onStopped: () => void; smart?: boolean; onSmart: (on: boolean) => void }) {
  const idx = sheet.active_link_idx;
  const link = sheet.links[idx];
  // Offline problem 2: unsent words survive a reload (this browser only; see lib/drafts).
  const [text, setTextState] = useState(() => readDraft(sheet.sheet_id, link.link_id) ?? link.spoken_text);
  // Once the sign-in has ended, words on a learner's own sheet stay on screen only.
  const setText = (v: string) => { setTextState(v); if (account() || isSample(sheet.sheet_id)) writeDraft(sheet.sheet_id, link.link_id, v); };
  const [checked, setChecked] = useState<null | { quote: string; missing: number }>(
    link.spoken_text ? { quote: link.spoken_text, missing: Math.max(0, link.expected_slots.length - link.matched_slots.length) } : null);
  const [rung, setRung] = useState(link.max_clue_rung);
  const [idea, setIdea] = useState(false);
  const [onBreak, setOnBreak] = useState(false);
  const [doubtOpen, setDoubtOpen] = useState(false);
  const [activeDoubt, setActiveDoubt] = useState<DoubtReply | null>(null);
  const [notSaved, setNotSaved] = useState(false);
  const [offlineCheck, setOfflineCheck] = useState(false);
  const [doubtProblem, setDoubtProblem] = useState<DoubtProblem>(null);
  const allDone = sheet.links.every((l) => l.status === "done");
  // Every other link is done: finishing this one leaves nothing to open but the draft (B-A6). A link saved as
  // partial still pulls the learner back to it (test5), so it does not count.
  const lastOne = sheet.links.every((l, i) => i === idx || l.status === "done");
  const signedIn = !!account();
  const sample = isSample(sheet.sheet_id);
  const [reply, setReply] = useState<AnswerCheck | null>(null);
  const [doubtText, setDoubtText] = useState("");
  const answerBox = () => document.getElementById("linkWords") as HTMLTextAreaElement | null;

  // A server sheet keeps every step on the server (test5): check, save partial and clue rungs. When a write
  // fails, the learner's words stay on screen and one calm line says it was not saved; nothing moves on.
  const onServer = signedIn && !sample;
  // Google's AI is offered only to a learner of 18 or over, on their own sheet.
  const smartHere = onServer && sheet.learner_18_plus;
  const done = reply?.intent === "COMPLETE";
  const [notAnswer, setNotAnswer] = useState("");   // words the check read as no answer
  const speaker = useSpeech();
  const { lang } = useShell();
  const check = async () => {
    voice.clear();
    let r: AnswerCheck;
    try { r = await checkLinkAsync(sheet.sheet_id, link, text, "typed", smartHere && smart === true, getLang()); } catch (e) {
      // Offline problem 1: nothing was checked, so give no verdict; the words stay in the box and in the draft.
      if (e instanceof OfflineError) { setOfflineCheck(true); setNotSaved(false); } else { setNotSaved(true); setOfflineCheck(false); }
      return;
    }
    setNotSaved(false); setOfflineCheck(false);
    setReply(r);
    // "I don't know", a question or another topic is not the learner's answer, so it is not kept as one.
    // The same for "I need a break": a reply to the learner, never an answer (and never stored).
    if (r.intent === "DONT_KNOW" || r.intent === "QUESTION" || r.intent === "OFF_TOPIC" || r.intent === "DISTRESS" || r.intent === "SAFETY") { setNotAnswer(text.trim()); return; }
    setNotAnswer("");
    clearDraft(sheet.sheet_id, link.link_id);
    setChecked({ quote: text.trim(), missing: r.missing });
    onLink(idx, { spoken_text: text.trim(), matched_slots: r.matched, max_clue_rung: rung });
  };
  // Back to the answer box, with the words the learner had before.
  const rewrite = (words: string) => { setReply(null); setText(words); answerBox()?.focus(); };
  const useStarter = (starter: string) => {
    rewrite([link.spoken_text, starter].filter(Boolean).join(" "));
    requestAnimationFrame(() => { const box = answerBox(); const at = box?.value.indexOf("___") ?? -1; if (box && at >= 0) box.setSelectionRange(at, at + 3); });
  };
  const savePartial = async (): Promise<boolean> => {
    const words = text.trim() === notAnswer ? link.spoken_text : text.trim();   // never file "I don't know"
    if (onServer) {
      try { await linksApi.savePartial(sheet.sheet_id, link.link_id, words); } catch { setNotSaved(true); return false; }
    }
    setNotSaved(false); setOfflineCheck(false);
    onLink(idx, { spoken_text: words }); onMoveOn(idx, "partial"); setText(""); setChecked(null); setRung(0);
    clearDraft(sheet.sheet_id, link.link_id);
    return true;
  };
  const openClue = () => {
    const next = rung + 1;
    setRung(next);
    onLink(idx, { max_clue_rung: next });
    if (onServer) void linksApi.clue(sheet.sheet_id, link.link_id, next).then(() => setNotSaved(false), () => setNotSaved(true));
  };

  const askDoubt = useCallback(async (questionText: string) => {
    if (!signedIn || sample) return;
    try {
      const res = await linksApi.doubt(sheet.sheet_id, link.link_id, questionText, false, !sheet.learner_18_plus || smart === true);
      setDoubtProblem(null);
      setActiveDoubt(res.doubt);
      onLink(idx, { paused_by_doubt_id: res.doubt.doubt_id });
    } catch (e) {
      // Offline problem 3: say why nothing happened; the typed question stays in its box. A 409 stays quiet.
      // Any other server answer (429 too many requests, 5xx) did not take the doubt, so say that too.
      setDoubtProblem(!(e instanceof ApiError) ? "offline" : e.status === 409 ? null : "failed");
    }
  }, [sheet.sheet_id, sheet.learner_18_plus, link.link_id, signedIn, sample, idx, onLink, smart]);

  // Back from a doubt, dictation goes to the answer again (Wispr Flow types into whatever has focus).
  const toAnswer = () => document.getElementById("linkWords")?.focus();
  const resumeLink = useCallback(async () => {
    if (!signedIn || sample) { setActiveDoubt(null); setDoubtOpen(false); onLink(idx, { paused_by_doubt_id: null }); toAnswer(); return; }
    try {
      await linksApi.resume(sheet.sheet_id, link.link_id);
      onLink(idx, { paused_by_doubt_id: null });
    } catch { /* keep going anyway */ }
    setActiveDoubt(null);
    setDoubtOpen(false);
    toAnswer();
  }, [sheet.sheet_id, link.link_id, signedIn, sample, idx, onLink]);

  // The server allows one open doubt per link: close the last one before the box for the next opens, or it would be refused.
  const anotherDoubt = async () => {
    if (onServer) {
      try { await linksApi.resume(sheet.sheet_id, link.link_id); } catch { /* the box opens anyway; a refusal is shown there */ }
      onLink(idx, { paused_by_doubt_id: null });
    }
    setActiveDoubt(null); setDoubtText(""); setDoubtOpen(true);
  };

  const paused = !!link.paused_by_doubt_id || !!activeDoubt;
  // Leaving a finished link, from its button or a confirmed voice command: one place, so both stay the same.
  const goNext = () => { setReply(null); onMoveOn(idx, "done"); if (lastOne) onFinish(); };
  const maxRung = Math.min(3, link.clues.length);
  const readIdea = () => void speaker.play(ideaSpeech(link, false),
    { who: IDEA_VOICE, ref: liveRef(sheet, { kind: "link_idea", link_id: link.link_id, with_example: false }, lang) });

  // 16+ hands-free commands through Wispr Flow (learners of 18 and over only, as Wispr is). A clue, reading
  // aloud and opening the doubt box run by themselves; saving or moving on waits for one tap, as neither can
  // be taken back. Each has its own button on this screen too.
  const [offer, setOffer] = useState<null | "partial" | "next" | "checkFirst" | "notNow">(null);
  const runCommand = ({ command, before }: Heard) => {
    setText(before);   // the command is not part of the answer
    if (command.kind === "read") { readIdea(); return; }
    if (command.kind === "next") { setOffer(done && !paused ? "next" : "checkFirst"); return; }
    if (paused || done) { setOffer("notNow"); return; }
    if (command.kind === "partial") setOffer("partial");
    else if (command.kind === "clue") { if (rung < maxRung) openClue(); else setOffer("notNow"); }
    else if (onServer) { setDoubtText(command.question); setActiveDoubt(null); setDoubtOpen(true); }
    else setOffer("notNow");
  };
  const voice = useVoiceCommands(VOICE_COMMANDS_ON && !!sheet.learner_18_plus, runCommand);
  const typed = (value: string) => { setOffer(null); setText(value); voice.onChange(text, value); };
  const keepWords = () => { if (!voice.heard) return; setText(voice.heard.after); setOffer(null); voice.clear(); };

  // After every hook: an early return above them crashed the page on "Take a break".
  if (onBreak) {
    return (
      <div className="study study-work">
        <SpineStrip steps={steps} />
        <section className="study-break work-card" aria-labelledby="breakTitle">
          <h1 id="breakTitle" className="work-prompt">{t("child.breakTitle")}</h1>
          <p>{t("r5.study.breakKept")}</p>
          <Btn variant="primary" onPress={() => setOnBreak(false)}>{t("r5.study.back")}</Btn>
        </section>
      </div>);
  }

  return (
    <div className="study study-work">
      <SpineStrip steps={steps} />
      {paused ? <p className="pause-banner"><Tag tone="doubt" check={false}>{t("r5.doubt.paused")}</Tag></p> : null}
      {/* A doubt left open (the page was reloaded, or the box was closed) must never lock the link: there is always a way back. */}
      {link.paused_by_doubt_id && !activeDoubt ? <div className="row"><Btn variant="primary" icon={<IconBack />} onPress={resumeLink}>{t("r5.study.doubtResume")}</Btn></div> : null}
      <div className="work-cols">
        <section className={`work-card${paused ? " work-paused" : ""}`} aria-labelledby="linkPrompt">
          <p className="work-tags"><span className="tag tag-clue-outline">{t("r5.study.linkTag", { n: link.link_id, label: link.label })}</span>
            <span className="muted">{t("r5.study.ownWords")}</span></p>
          <h1 id="linkPrompt" className="work-prompt">{link.prompt}</h1>
          {reply ? (
            <AnswerFeedback check={reply} step={link.label} last={lastOne} voice={liveRef(sheet, { kind: "feedback", link_id: link.link_id }, getLang())} onStarter={useStarter} onAdd={() => answerBox()?.focus()}
              onClear={() => rewrite("")} onBack={() => rewrite(link.spoken_text)} onShowStep={() => setIdea(true)}
              onNext={goNext}
              onBreak={() => { setReply(null); setOnBreak(true); }}
              onStop={async () => { if (await savePartial()) onStopped(); }}
              onKeep={() => setReply(null)}
              onAskDoubt={onServer ? () => { setDoubtText(text.trim()); rewrite(link.spoken_text); setActiveDoubt(null); setDoubtOpen(true); } : undefined} />
          ) : checked && checked.quote ? (
            <Reflection state={checked.missing ? "missing" : "ok"} quote={checked.quote}
              note={checked.missing ? t("r5.study.addPart") : t(lastOne ? "r5.study.lastDone" : "r5.study.linkDone")} />) : null}
          {rung > 0 ? <div className="clue-list">{link.clues.slice(0, rung).map((c, i) => <ClueRung key={i} n={i + 1} text={c} />)}</div> : null}
          {link.stem_options ? <StemPicker stem={link.stem_options} /> : null}
          <WisprField id="linkWords" label={t("r5.study.wordsLink", { n: link.link_id })} state={text ? "filled" : "empty"} value={text} onChange={typed}
            wisprOff={!sheet.learner_18_plus} />
          {voice.heard ? (
            <div className="voice-heard">
              <p role="status">{t("r5.cmd.heard", { words: voice.heard.words })}</p>
              {offer === "checkFirst" ? <p role="status">{t("r5.cmd.checkFirst")}</p> : null}
              {offer === "notNow" ? <p role="status">{t("r5.cmd.notNow")}</p> : null}
              <div className="row">
                {offer === "partial" && !paused && !done ? <Btn variant="primary" onPress={() => { voice.clear(); setOffer(null); void savePartial(); }}>{t("r5.cmd.yesPartial")}</Btn> : null}
                {offer === "next" && done && !paused ? <Btn variant="primary" onPress={() => { voice.clear(); setOffer(null); goNext(); }}>{t("r5.cmd.yesNext")}</Btn> : null}
                <Btn variant="link" onPress={keepWords}>{t("r5.cmd.keep")}</Btn>
              </div>
            </div>
          ) : VOICE_COMMANDS_ON && sheet.learner_18_plus ? <p className="muted voice-help">{t("r5.cmd.help")}</p> : null}
          <div className="row">
            <Btn variant="primary" onPress={check} disabled={!text.trim() || paused || done}>{t("r5.study.check")}</Btn>
            <Btn variant="outline" disabled={paused || done} onPress={savePartial}>
              {t("r5.study.savePartial")}</Btn>
          </div>
          {smartHere && smart !== undefined ? (
            <div className="row"><Btn variant="link" onPress={() => onSmart(!smart)}>
              <span className="smart-pill">{t(smart ? "r5.smart.on" : "r5.smart.off")}</span></Btn></div>) : null}
          {notSaved ? <p className="muted not-saved" role="status">{t("r5.study.notSaved")}</p> : null}
          {offlineCheck ? <p className="muted not-saved offline-check" role="status">{t("r5.offline.check")}</p> : null}
          <div className="row">
            {rung < maxRung
              ? <Btn variant="tint" disabled={paused || done} onPress={openClue}>{t("r5.study.needClue", { n: maxRung - rung })}</Btn> : null}
            <Btn variant="tint" icon={<IconCup />} disabled={paused} onPress={() => setOnBreak(true)}>{t("r5.child.break")}</Btn>
          </div>
          {onDraft && !done ? <div className="row"><Btn variant="primary" onPress={onDraft}>{t("r5.study.draftTitle")}</Btn></div> : null}
          {allDone && !onDraft ? <p className="lock-line ready">{t("r5.study.allLinks")}</p> : null}
        </section>
        <aside className="work-side">
          {activeDoubt ? (
            <ActiveDoubt doubt={activeDoubt} live={googleOk(sheet, smart)} onResume={resumeLink}
              onAnother={anotherDoubt} />
          ) : doubtOpen && signedIn && !sample ? (
            <DoubtAskPane key={doubtText} linkId={link.link_id} wisprOff={!sheet.learner_18_plus} onAsk={askDoubt} problem={doubtProblem} initial={doubtText}
              onCancel={() => { setDoubtOpen(false); setDoubtProblem(null); toAnswer(); }} />
          ) : (
            <DoubtSidebar linkId={link.link_id} signedIn={signedIn} sample={sample}
              onOpen={() => { setDoubtText(""); setDoubtOpen(true); }} />
          )}
          <Btn variant="outline" full icon={<IconSpeaker />} onPress={readIdea}>{t("r5.cmd.listen")}</Btn>
          <Btn variant="outline" full icon={<IconDoc />} aria-expanded={idea} onPress={() => setIdea(!idea)}>{t("r5.study.viewIdea", { n: link.link_id })}</Btn>
          {idea ? <>
            <IdeaCard n={link.link_id} of={sheet.links.length}><p className="idea-title">{link.label}</p><p className="idea-text">{link.idea_text}</p>
              <p className="idea-ex">{link.idea_example}</p></IdeaCard>
            <Btn variant="link" onPress={onOriginal}>{t("r5.xray.original")}</Btn>
          </> : null}
        </aside>
      </div>
    </div>
  );
}

/* ---------------- A7k: stem options (formula picker) ---------------- */
function StemPicker({ stem }: { stem: { options: string[]; known_vars: string[]; find_var: string } }) {
  const [picked, setPicked] = useState<string | null>(null);
  return (
    <div className="stem-picker" role="group" aria-label={t("r5.stem.pick")}>
      <p className="stem-label">{t("r5.stem.pick")}</p>
      <div className="stem-options">
        {stem.options.map((opt) => (
          <button key={opt} type="button" className={`stem-opt${picked === opt ? " stem-picked" : ""}`}
            aria-pressed={picked === opt} onClick={() => setPicked(opt)}>
            {opt}
          </button>
        ))}
      </div>
      <div className="stem-vars">
        <p className="stem-given"><b>{t("r5.stem.given")}</b> {stem.known_vars.join(", ")}</p>
        <p className="stem-find"><b>{t("r5.stem.find", { v: stem.find_var })}</b></p>
      </div>
    </div>
  );
}

/* ---------------- A7-doubt: sidebar states ---------------- */
function DoubtSidebar({ linkId, signedIn, sample, onOpen }: { linkId: number; signedIn: boolean; sample: boolean; onOpen: () => void }) {
  const canAsk = signedIn && !sample;
  return (
    <section className="barcard bar-doubt doubt-ask" aria-labelledby="doubtTitle">
      <h2 id="doubtTitle">{t("r5.study.stuck")}</h2>
      <p>{t("r5.study.stuckText", { n: linkId })}</p>
      {canAsk
        ? <Btn variant="tint" onPress={onOpen}>{t("r5.doubt.ask")}</Btn>
        : <p className="muted">{t(sample ? "r5.study.doubtNeedSignin" : "r5.study.doubtSoon")}</p>}
    </section>
  );
}

type DoubtProblem = null | "offline" | "failed";

function DoubtAskPane({ linkId, wisprOff, onAsk, problem = null, onCancel, initial = "" }: { linkId: number; wisprOff: boolean; onAsk: (q: string) => void | Promise<void>;
  problem?: DoubtProblem; onCancel: () => void; initial?: string }) {
  const [q, setQ] = useState(initial);
  const [sending, setSending] = useState(false);
  return (
    <section className="barcard bar-doubt doubt-ask-open" aria-labelledby="doubtAskTitle">
      <h2 id="doubtAskTitle">{t("r5.doubt.ask")}</h2>
      <p>{t("r5.study.stuckText", { n: linkId })}</p>
      <WisprField id="doubtInput" label={t("r5.doubt.ask")} state={q ? "filled" : "empty"} value={q} onChange={setQ}
        rows={2} placeholder={t("r5.doubt.placeholder")} wisprOff={wisprOff} autoFocus />
      {problem ? <p className={`muted not-saved doubt-${problem}`} role="status">{t(problem === "offline" ? "r5.offline.doubt" : "r5.study.notSaved")}</p> : null}
      <div className="row">
        <Btn variant="primary" disabled={!q.trim() || sending} onPress={async () => { setSending(true); await onAsk(q.trim()); setSending(false); }}>
          {t("r5.doubt.ask")}</Btn>
        <Btn variant="link" onPress={onCancel}>{t("r5.study.doubtResume")}</Btn>
      </div>
    </section>
  );
}

function ActiveDoubt({ doubt, live, onResume, onAnother }: { doubt: DoubtReply; live: boolean; onResume: () => void; onAnother: () => void }) {
  const [saved, setSaved] = useState(doubt.saved_to_glossary);
  const { lang } = useShell();
  const speaker = useSpeech();
  const ref: SpeakRef | undefined = live ? { kind: "doubt_answer", sheet_id: doubt.sheet_id, link_id: doubt.link_id, doubt_id: doubt.doubt_id,
    lang: lang === "hi" ? "hi" : "en" } : undefined;
  const saveWord = async () => {
    try { await linksApi.saveGlossary(doubt.doubt_id); setSaved(true); } catch { /* ignore */ }
  };
  return (
    <div className="doubt-active">
      <DoubtCard question={doubt.question_text} answer={doubt.short_answer} example={doubt.example || undefined}>
        <div className="row">
          <Btn variant="outline" icon={<IconSpeaker />} onPress={() => void speaker.play([doubt.short_answer, doubt.example].filter(Boolean).join(" "), { ref })}>
            {t("r5.doubt.listen")}</Btn>
          {saved
            ? <span className="doubt-saved">{t("r5.study.doubtSaved")}</span>
            : <Btn variant="tint" onPress={saveWord}>{t("r5.study.doubtSaveWord")}</Btn>}
        </div>
      </DoubtCard>
      <div className="row">
        <Btn variant="primary" icon={<IconBack />} onPress={onResume}>{t("r5.study.doubtResume")}</Btn>
        <Btn variant="outline" onPress={onAnother}>{t("r5.doubt.another")}</Btn>
      </div>
    </div>
  );
}

/* ---------------- A8: answer & receipt ---------------- */
function DraftView({ sheet, steps, onBack, onEditLink }: { sheet: Sheet; steps: { label: string; state: StepState }[];
  onBack: () => void; onEditLink: (idx: number) => void }) {
  const [mode, setMode] = useState<"spoken" | "ready">("spoken");
  const [draft, setDraft] = useState<DraftReply | null>(null);
  const [copied, setCopied] = useState(false);
  const signedIn = !!account();
  const sample = isSample(sheet.sheet_id);

  const loadDraft = useCallback(async () => {
    if (!signedIn || sample) return;
    try { setDraft(await linksApi.draft(sheet.sheet_id)); } catch { /* stay on spoken */ }
  }, [sheet.sheet_id, signedIn, sample]);

  // The receipt ("How you got here") needs the server's counts as soon as the page opens (B9).
  useEffect(() => { void loadDraft(); }, [loadDraft]);

  const spokenSentences = sheet.links.map((l) => ({ text: l.spoken_text, source_link_id: l.link_id })).filter((s) => s.text);
  const sentences = mode === "ready" && draft ? draft.sentences : spokenSentences;

  const receipt = sheet.links.map((l) => {
    const clueUsed = l.max_clue_rung > 0;
    const tries = draft?.path.find((p) => p.link_id === l.link_id)?.tries ?? 0;
    return { link_id: l.link_id, label: l.label, status: l.status, clueUsed, clueRung: l.max_clue_rung, tries };
  });
  const totalDoubts = draft?.doubt_count ?? 0;
  const totalWords = draft?.words_saved ?? 0;

  const copyDraft = async () => {
    const text = sentences.map((s) => s.text).join("\n\n");
    try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* */ }
  };

  return (
    <div className="study study-draft">
      <SpineStrip steps={steps} />
      <header className="study-head">
        <h1>{t("r5.study.draftTitle")}</h1>
        <p className="honesty-line">{t("r5.study.draftHonesty")}</p>
      </header>
      {signedIn && !sample ? (
        <Segmented label={t("r5.study.draftTitle")} value={mode} onChange={(v) => { setMode(v); if (v === "ready" && !draft) loadDraft(); }}
          options={[{ value: "spoken" as const, label: t("r5.draft.spoken") }, { value: "ready" as const, label: t("r5.draft.ready") }]} />
      ) : null}
      <section className="draft-body" aria-label={t("r5.study.draftTitle")}>
        {sentences.length ? sentences.map((s, i) => (
          <div key={i} className="draft-sentence">
            <p className="draft-text">{s.text}</p>
            <span className="draft-source">{t("r5.draft.fromLink", { n: s.source_link_id })}</span>
          </div>
        )) : <p className="muted">{t("r5.study.draftEmpty")}</p>}
      </section>
      <section className="draft-receipt" aria-labelledby="receiptTitle">
        <h2 id="receiptTitle">{t("r5.draft.howTitle")}</h2>
        <ul className="receipt-list">
          {receipt.map((r) => (
            <li key={r.link_id} className="receipt-item">
              <span className="receipt-label">{r.label}{r.status === "partial" ? <> <Tag tone="next" check={false}>{t("r5.draft.partial")}</Tag></> : null}</span>
              <span className="receipt-value">{r.tries > 1 ? `${t("r5.draft.tries", { n: r.tries })} · ` : ""}{r.clueUsed ? t("r5.draft.withClue", { n: r.clueRung }) : t("r5.draft.onOwn")}</span>
            </li>
          ))}
          {totalDoubts > 0 ? <li className="receipt-item"><span className="receipt-value">{t("r5.draft.doubtsAsked", { n: totalDoubts })}</span></li> : null}
          {totalWords > 0 ? <li className="receipt-item"><span className="receipt-value">{t("r5.draft.wordsSaved", { n: totalWords })}</span></li> : null}
        </ul>
      </section>
      <div className="row draft-actions">
        <Btn variant="primary" icon={<IconCopy />} onPress={copyDraft}>{copied ? t("r5.study.draftCopied") : t("r5.study.draftCopy")}</Btn>
        <Btn variant="outline" icon={<IconPen />} onPress={() => onEditLink(sheet.active_link_idx)}>{t("r5.draft.editLink")}</Btn>
        <Btn variant="link" icon={<IconBack />} onPress={onBack}>{t("r5.study.back")}</Btn>
      </div>
    </div>
  );
}
