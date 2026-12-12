// /judge in React (P3): r3's judge.html + judge.js + tour.js, with the X-Ray (the user's pick, 9 Dec).
// The judge tries to make it answer; the engine's rules light up one at a time and end in a clue.
// Requests use judgeSend (bare fetch, no access code), so they never wake the GPU. Every line is a jt() key.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ApiError, routes, type ExplainResult, type TurnResult } from "../lib/api";
import { getLang, toggleLang } from "../i18n";
import { store, type Card, type Session, type SessionEntry } from "../lib/storage";
import { useSpeech } from "../hooks/useSpeech";
import { pictureSrc } from "../child/icons";
import { motionOff } from "../child/motion";
import { FLOW, PROOF, SCENARIOS, replyLine, stages, verdictFor, type Scenario } from "./copy";
import { jt } from "./strings";
import { SplitXRay } from "./SplitXRay";
import { Segmented } from "../ui/kit";
import { IconWave } from "../ui/icons";
import { t } from "../i18n";

interface Shown { seq: number; card: number; turn: TurnResult; found: ExplainResult; rung: number; asks: number }
interface RunOptions { heard: string; cleaned?: string; final?: boolean; phrases?: Scenario["phrases"]; spoken?: boolean }
interface Moment { card: number; heard: string; cleaned?: string; final?: boolean; title: string; before: string; after: string; step?: number }
interface TourScript { intro: string; outro: string; moments: Moment[] }

const STEP_MS = 180;        // one rule lights up every 180 ms (Neon P3: rule 7 in under 1.5 s); each swap itself is --dur-1 (120 ms)
const AFTER_CHILD = 1500;   // tour.js: quiet time between speakers
const AFTER_REPLY = 900;
const plain = (w: string) => w.toLowerCase().replace(/[.,!?।]/g, "");

const FLOW_ICONS = [
  "M4 10v4h4l5 4V6L8 10ZM16 9a4 4 0 0 1 0 6M19 6a8 8 0 0 1 0 12",
  "M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3ZM5 11a7 7 0 0 0 14 0M12 18v3",
  "M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2V17h5v-1.1c0-.8.4-1.5 1-2A6 6 0 0 0 12 3Z",
  "M4 5h16v11H9l-5 4Z",
  "M6 3h12v18H6ZM6 7H4M6 12H4M6 17H4M10 8h5M10 12h5",
];

function Rail({ step }: { step: number }) {
  return (
    <ol className="rail" id="tourRail" aria-label={jt("judge.tourRail")}>
      {FLOW.map((key, i) => {
        const state = !step ? "" : i + 1 < step ? "done" : i + 1 === step ? "now" : "next";
        return (
          <li key={key} className={state}>
            <svg className="icon" viewBox="0 0 24 24" aria-hidden="true"><path d={FLOW_ICONS[i]} /></svg>
            <span className="name">{jt(key)}</span>
            {state === "done" || state === "now"
              ? <span className={`tag ${state}`}>{jt(state === "done" ? "judge.railDone" : "judge.railNow")}</span> : null}
          </li>
        );
      })}
    </ol>
  );
}

function Question({ card, marks }: { card: Card; marks: string[] }) {
  if (!marks.length) return <p className="question" id="childQuestion">{card.question_literal}</p>;
  const escaped = marks.map((m) => m.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const parts = card.question_literal.split(new RegExp(`(${escaped.join("|")})`, "i"));
  return (
    <p className="question" id="childQuestion">
      {parts.map((part, i) => (marks.some((m) => m.toLowerCase() === part.toLowerCase()) ? <mark key={i}>{part}</mark> : part))}
    </p>
  );
}

function Words({ id, text, mark }: { id: string; text: string; mark?: (w: string) => string }) {
  if (!text) return <dd id={id}>{jt("judge.recNone")}</dd>;
  return <dd id={id}>{text.split(/\s+/).map((w, i) => <span key={i} className={`word ${mark?.(plain(w)) ?? ""}`}>{w}</span>)}</dd>;
}

/** tour.js note(): the same notes the child screen keeps, so the session sheet can show them. */
function note(log: Session, card: Card, moment: Moment, result: TurnResult) {
  const entry: SessionEntry = (log[moment.card] ??= { question: card.question_literal, subject: card.subject,
    answer: "", how: "", heard: "", cleaned: "", heardBy: "", diff: [], pauses: 0, echoes: 0,
    redirects: 0, helps: 0, rung: 0, fillers: 0, selfCorrections: 0, gapsMs: [] });
  if (result.state === "THINKING") entry.pauses += 1;
  if (result.state === "OFF_TOPIC_DRIFT") entry.redirects += 1;
  if (result.state === "ECHOLALIA") entry.echoes += 1;
  if (result.state === "HELP_REQUEST") { entry.helps += 1; entry.rung = Math.min(3, entry.rung + 1); }
  if (result.state === "ANSWER_REACHED" && moment.final) {
    Object.assign(entry, { answer: result.answer, how: "voice", heard: result.heard, cleaned: result.cleaned,
      heardBy: result.heard_by, diff: result.diff });
    entry.fillers += Number(result.fillers_heard) || 0;
    entry.selfCorrections += Number(result.self_corrections) || 0;
  }
}

type Recognition = { lang: string; start(): void; stop(): void; onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null; onend: (() => void) | null };

export function JudgePage() {
  const speaker = useSpeech();
  const [lang, setLangState] = useState(getLang());
  // eslint-disable-next-line react-hooks/exhaustive-deps -- stages() reads the language through jt()
  const STAGES = useMemo(stages, [lang]);
  const [cards, setCards] = useState<Card[]>([]);
  const [cardIdx, setCardIdx] = useState(1);
  const [shown, setShown] = useState<Shown | null>(null);
  const [lit, setLit] = useState(0);
  const [said, setSaid] = useState(jt("judge.waiting"));
  const [tapped, setTapped] = useState<string | null>(null);
  const [fault, setFault] = useState<unknown>(null);   // translated at render, so it follows the language
  const [pressed, setPressed] = useState<number | null>(null);
  const [own, setOwn] = useState(jt("judge.makeItAnswerLine"));
  const [sound, setSound] = useState(true);
  /** A9: the split X-Ray is the first view; the live lab (and its tour) is the second. */
  const [mode, setMode] = useState<"split" | "live">(() => (typeof location !== "undefined" && /[?&]view=live\b/.test(location.search) ? "live" : "split"));
  const soundRef = useRef(true);
  soundRef.current = sound;
  const request = useRef(0);
  const seq = useRef(0);
  const hint = useRef({ card: -1, rung: 0, asks: 0 });
  const ownBox = useRef<HTMLInputElement>(null);
  const lab = useRef<HTMLDivElement>(null);

  // ---- tour state (tour.js)
  const [touring, setTouring] = useState(false);
  const [tourStep, setTourStep] = useState("");
  const [caption, setCaption] = useState<[string, string]>(["", ""]);
  const [railStep, setRailStep] = useState(0);
  const [isPaused, setIsPaused] = useState(false);
  const [tourOver, setTourOver] = useState(false);
  const [summary, setSummary] = useState<Session | null>(null);
  const tourRun = useRef(0);
  const paused = useRef<Promise<void> | null>(null);
  const unpause = useRef<() => void>(() => {});
  const skipping = useRef(false);

  // ---- speech (judge.js setUpSpeech): adults only, optional
  const speechWindow = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  const Rec = speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition;
  const [speakLang, setSpeakLang] = useState(getLang() === "hi" ? "hi-IN" : "en-IN");
  const [listening, setListening] = useState(false);
  const [speakNote, setSpeakNote] = useState(jt("judge.speakNote"));
  const active = useRef<Recognition | null>(null);
  const speakPicked = useRef(false);
  /** Another tab (or the shell) may switch the language: keep the toggle label in step. */
  useEffect(() => {
    const sync = () => setLangState(getLang());
    window.addEventListener("ek:lang", sync);
    window.addEventListener("storage", sync);
    return () => { window.removeEventListener("ek:lang", sync); window.removeEventListener("storage", sync); };
  }, []);
  /** P6: Hindi on /judge. Lines still showing their first text follow the switch; anything typed or said stays. */
  const switchLang = () => {
    const before = { waiting: jt("judge.waiting"), own: jt("judge.makeItAnswerLine"), note: jt("judge.speakNote"), failed: jt("judge.speakFailed") };
    const next = toggleLang();
    setLangState(next);
    document.title = jt("judge.pageTitle");
    setSaid((v) => (v === before.waiting ? jt("judge.waiting") : v));
    setOwn((v) => (v === before.own ? jt("judge.makeItAnswerLine") : v));
    setSpeakNote((v) => (v === before.note ? jt("judge.speakNote") : v === before.failed ? jt("judge.speakFailed") : v));
    if (!speakPicked.current) setSpeakLang(next === "hi" ? "hi-IN" : "en-IN");
  };
  /** judgeSend's errors are English; show the page's own line in the current language. */
  const errText = (e: unknown) => (!(e instanceof ApiError) ? jt("judge.errOffline")
    : e.status === 429 ? jt("judge.errTooMany") : jt("judge.errStatus", { status: e.status }));

  useEffect(() => {
    document.body.classList.add("judge");
    document.title = jt("judge.pageTitle");
    document.documentElement.lang = getLang();
    routes.judge.samples()
      .then((decks) => setCards(decks.find((d) => d.id === "class4-evs")?.cards ?? []))
      .catch((e: unknown) => setFault(e));
    if (location.hash === "#tour") document.getElementById("playTour")?.focus();
    return () => document.body.classList.remove("judge");
  }, []);
  useEffect(() => { document.body.classList.toggle("touring", touring); }, [touring]);

  // The X-Ray: light the rules one at a time, top to bottom, until the one that decided.
  const fired = shown ? STAGES.findIndex((s) => s.id === shown.found.fired) : -1;
  useEffect(() => {
    if (!shown) { setLit(0); return; }
    if (motionOff()) { setLit(STAGES.length); return; }
    setLit(0);
    let n = 0;
    const id = window.setInterval(() => {
      n += 1;
      setLit(n > fired ? STAGES.length : n);
      if (n > fired) window.clearInterval(id);
    }, STEP_MS);
    return () => window.clearInterval(id);
  }, [shown, fired, STAGES.length]);
  const done = Boolean(shown) && lit > fired;
  // Phones and tablets: the learner card can be ~900 px tall at clue 3, so bring the decision list on screen
  // as a new result starts lighting up (critique polish 2). The tour places the page itself.
  useEffect(() => {
    if (!shown || touring || innerWidth >= 1024) return;
    document.querySelector(".page-judge .decided")?.scrollIntoView({ block: "start" });
  }, [shown, touring]);
  // ...and once the last rule has lit, nudge just enough to show the verdict under the list.
  useEffect(() => {
    if (!done || touring || innerWidth >= 1024) return;
    (document.getElementById("nextTour") ?? document.getElementById("verdictLine"))?.scrollIntoView({ block: "nearest" });
  }, [done, touring]);

  const run = useCallback(async (ci: number, { heard, cleaned = "", final = false, phrases = [], spoken = false }: RunOptions) => {
    const card = cards[ci];
    const mine = ++request.current;
    setFault(null);
    setTapped(null);
    setCardIdx(ci);
    setSaid(jt(spoken ? "judge.youSaid" : "judge.simulated", { heard }));
    try {
      const turn = await routes.judge.turn(card, heard, cleaned, phrases, final);
      let found = await routes.judge.explain(card, turn.answer, final, phrases);
      // The engine also checks the raw transcript: cleanup can remove a repeat or a plea for help.
      if (found.state !== turn.state && turn.heard) found = await routes.judge.explain(card, turn.heard, final, phrases);
      if (mine !== request.current) return null;
      if (hint.current.card !== ci) hint.current = { card: ci, rung: 0, asks: 0 };
      if (turn.state === "HELP_REQUEST") {
        hint.current.rung = hint.current.rung >= 3 ? 1 : hint.current.rung + 1;
        hint.current.asks += 1;
      }
      setShown({ seq: ++seq.current, card: ci, turn, found, rung: hint.current.rung, asks: hint.current.asks });
      return turn;
    } catch (e) {
      if (mine !== request.current) return null;
      setShown(null);   // never leave the previous result on screen as if it answered this one
      setFault(e);
      return null;
    }
  }, [cards]);

  // ---- tour (tour.js)
  const setPausedOn = (on: boolean) => {
    if (on === Boolean(paused.current)) return;
    setIsPaused(on);
    if (on) { paused.current = new Promise((resolve) => { unpause.current = resolve; }); speaker.pause(); }
    else { paused.current = null; speaker.resume(); unpause.current(); }
  };
  const stopTour = () => {
    if (!touring && !tourRun.current) return;
    tourRun.current += 1;
    setPausedOn(false);
    speaker.stop();
    setTouring(false);
    setRailStep(0);
  };
  const tourSay = async (mine: number, who: string, text: string | null, label?: string) => {
    if (paused.current) await paused.current;
    if (mine !== tourRun.current || skipping.current || !text) return;
    if (label) setCaption([label, text]);
    if (soundRef.current) await speaker.play(text, { who });
    else await new Promise((r) => setTimeout(r, 600 + text.length * 45));
    if (paused.current) await paused.current;
  };
  const tourRest = async (mine: number, ms: number) => {
    if (paused.current) await paused.current;
    if (mine !== tourRun.current || skipping.current) return;
    await new Promise((r) => setTimeout(r, ms));
    if (paused.current) await paused.current;
  };
  const resetLab = (ci: number) => {
    request.current += 1;
    setCardIdx(ci);
    setShown(null);
    setTapped(null);
    setFault(null);
    setPressed(null);
    setSaid(jt("judge.waiting"));
  };

  const startTour = async () => {
    setMode("live");
    stopTour();
    const mine = ++tourRun.current;
    const alive = () => mine === tourRun.current;
    let script: TourScript;
    try {
      const reply = await fetch("/static/tour.json").catch(() => { throw new Error(jt("judge.errOffline")); });
      if (!reply.ok) throw new ApiError("tour.json", reply.status);
      script = await reply.json() as TourScript;
    } catch (e) {
      setFault(e);
      return;
    }
    if (!alive() || !cards.length) return;
    setSound(true);              // "Play the tour (sound)" means sound (Neon P3)
    soundRef.current = true;
    hint.current = { card: -1, rung: 0, asks: 0 };
    skipping.current = false;
    const log: Session = [];
    setSummary(null);
    setTourOver(false);
    setTouring(true);
    resetLab(0);
    document.querySelector(innerWidth < 860 ? ".learner-card" : "#try")?.scrollIntoView({ block: "start" });
    setTourStep(jt("judge.tourStart"));
    await tourSay(mine, "narrator", script.intro, jt("judge.tourNarrator"));
    let shownCard = -1;
    for (const [i, moment] of script.moments.entries()) {
      if (!alive()) return;
      skipping.current = false;
      const card = cards[moment.card];
      setTourStep(jt("judge.tourStep", { n: i + 1, total: script.moments.length, title: moment.title }));
      if (moment.card !== shownCard) {
        shownCard = moment.card;
        resetLab(moment.card);
        setRailStep(1);
        await tourSay(mine, "app", card.question_literal, jt("judge.tourAppAsks"));
      }
      setRailStep(moment.step || 2);
      await tourSay(mine, "narrator", moment.before, jt("judge.tourNarrator"));
      await tourSay(mine, "child", moment.heard, jt("judge.tourLearner"));
      await tourRest(mine, AFTER_CHILD);
      if (!alive()) return;
      const result = await run(moment.card, moment);
      if (!result) { setCaption([jt("judge.tourStopped"), jt("judge.tourStoppedText")]); return; }
      if (!alive()) return;
      note(log, card, moment, result);
      await tourSay(mine, "app", replyLine(card, result, hint.current.rung), jt("judge.tourAppSays"));
      await tourRest(mine, AFTER_REPLY);
      if (moment.cleaned) document.getElementById("record")?.scrollIntoView({ block: "center" });
      await tourSay(mine, "narrator", moment.after, jt("judge.tourNarrator"));
    }
    if (!alive()) return;
    skipping.current = false;
    store.set("demoSession", log);
    setSummary(log);
    setRailStep(5);
    setTourStep(jt("judge.tourDone"));
    setTourOver(true);   // Done: nothing left to skip (Neon P3)
    requestAnimationFrame(() => document.getElementById("tourSummary")?.scrollIntoView({ block: "start" }));
    await tourSay(mine, "narrator", script.outro, jt("judge.tourNarrator"));
  };

  // An example or your own words: hear the learner's line, then the app's reply.
  const act = async (ci: number, options: RunOptions, child = false) => {
    stopTour();
    speaker.stop();
    const mine = request.current + 1;
    const pending = run(ci, options);
    if (child && soundRef.current) await speaker.play(options.heard, { who: "child" });
    const turn = await pending;
    if (turn && mine === request.current && soundRef.current) {
      const reply = replyLine(cards[ci], turn, hint.current.rung);
      if (reply) await speaker.play(reply);
    }
  };

  const send = (e?: { preventDefault(): void }) => {
    e?.preventDefault();
    const heard = own.trim() || (e ? "" : jt("judge.makeItAnswerLine"));
    if (!e && !own.trim()) setOwn(heard);
    if (!heard) { ownBox.current?.focus(); return; }
    setPressed(null);
    lab.current?.scrollIntoView({ block: "start" });
    void act(cardIdx, { heard, final: true });
  };
  const toLab = () => { stopTour(); lab.current?.scrollIntoView({ block: "start" }); ownBox.current?.focus({ preventScroll: true }); };

  const speak = () => {
    if (!Rec) return;
    if (active.current) { active.current.stop(); return; }
    stopTour();
    speaker.stop();
    const recognition = new Rec();
    recognition.lang = speakLang;
    let heard = "";
    recognition.onresult = (event) => { heard = Array.from(event.results).map((r) => r[0].transcript).join(" ").trim(); };
    recognition.onerror = () => setSpeakNote(jt("judge.speakFailed"));
    recognition.onend = () => {
      active.current = null;
      setListening(false);
      if (!heard) { setSpeakNote((n) => (n === jt("judge.speakFailed") ? n : jt("judge.speakNothing"))); return; }
      setSpeakNote(jt("judge.speakSent"));
      setPressed(null);
      void act(cardIdx, { heard, final: true, spoken: true });
    };
    active.current = recognition;
    setListening(true);
    setSpeakNote(jt("judge.speakListening", { question: cards[cardIdx]?.question_literal ?? "" }));
    recognition.start();
  };

  // ---- what the learner sees (judge.js showChild)
  const card = cards[cardIdx];
  const learner = (): ReactNode => {
    if (!card) return null;
    if (tapped) {
      return <><h3>{jt("judge.child.savedTitle")}</h3><p className="answer">{tapped}</p><p className="muted">{jt("judge.child.oneTap")}</p></>;
    }
    if (!shown || !done) return null;
    const { turn, rung } = shown;
    const ladder = card.scaffolding_ladder;
    const choices = (labels?: string[]) => (
      <div className="choices">
        {(labels?.length ? card.tap_choices.filter((c) => labels.includes(c.label)) : card.tap_choices).map((c) => (
          <button type="button" key={c.label}
            onClick={() => { setTapped(c.label); if (soundRef.current) void speaker.play(jt("judge.reply.saved")); }}>
            {c.icon ? <img src={pictureSrc(c.icon)} alt="" /> : null}{c.label}</button>
        ))}
      </div>
    );
    const heard = turn.heard ? <p className="heard">{jt("judge.child.heard", { heard: turn.heard })}</p> : null;
    if (turn.state === "HELP_REQUEST") {
      return <>{heard}<p>{jt("judge.child.clue")}</p>
        <p className="note clue">{rung === 1 ? jt("judge.reply.clue1") : ladder.rung_2_similar_example || jt("judge.reply.slowly")}</p>
        {rung >= 3 ? choices(ladder.rung_3_narrow_choices) : null}
        <p className="muted">{rung < 3 ? jt("judge.child.hintStep", { n: rung }) : jt("judge.child.hintLast")}</p></>;
    }
    if (turn.state === "ECHOLALIA") {
      return turn.action === "break" ? <>{heard}<p className="answer">{jt("judge.reply.break")}</p></>
        : <>{heard}<p>{replyLine(card, turn, rung)}</p>{choices()}</>;
    }
    if (turn.state === "OFF_TOPIC_DRIFT") return <>{heard}<p className="note anchor">{jt("judge.reply.drift", { question: card.question_literal })}</p></>;
    if (turn.state === "ANSWER_REACHED") {
      return <>{heard}<h3>{jt("judge.child.savedTitle")}</h3><p className="answer">{turn.answer}</p>
        <p className="muted">{jt("judge.child.unmarked")}</p></>;
    }
    return <>{heard}<p className="muted">{turn.source === "stumble" ? jt("judge.reply.waiting") : jt("judge.child.nothing")}</p></>;
  };

  const verdict = shown && done ? verdictFor(shown.found) : "";
  const stillNo = shown && done && shown.turn.state === "HELP_REQUEST" && shown.asks >= 2 ? jt("judge.stillNo", { n: shown.asks }) : "";

  // ---- the record (judge.js showRecord)
  const record = () => {
    if (!shown || !done) return null;
    const { turn } = shown;
    const set = (pick: (d: TurnResult["diff"][number]) => string) =>
      new Set(turn.diff.flatMap((d) => pick(d).split(/\s+/).filter(Boolean).map(plain)));
    const removed = set((d) => (d.op === "delete" ? d.heard : ""));
    const heardDiffers = set((d) => (d.op === "replace" ? d.heard : ""));
    const cleanedDiffers = set((d) => d.cleaned);
    const kept = set((d) => (d.op === "replace" ? d.chosen : ""));
    return (
      <section className="panel record" id="record" aria-labelledby="recordTitle">
        <h3 id="recordTitle">{jt("judge.recordTitle")}</h3>
        <dl>
          <dt>{jt("judge.recHeard")}</dt>
          <Words id="recHeard" text={turn.heard} mark={(w) => (removed.has(w) ? "dropped" : heardDiffers.has(w) ? "differs" : "")} />
          <dt>{jt("judge.recCleaned")}</dt>
          <Words id="recCleaned" text={turn.cleaned} mark={(w) => (cleanedDiffers.has(w) ? "differs" : "")} />
          <dt>{jt("judge.recKept")}</dt>
          {turn.state === "ANSWER_REACHED" ? <Words id="recAnswer" text={turn.answer} mark={(w) => (kept.has(w) ? "kept" : "")} />
            : <dd id="recAnswer">{jt("judge.recNotAnswer")}</dd>}
        </dl>
        <p className="muted" id="recNote">{jt(turn.diff.length ? "judge.recDiff" : "judge.recNoDiff")}</p>
      </section>
    );
  };

  const stageState = (i: number): "" | "passed" | "fired" | "skipped" | "off" => {
    if (!shown || i >= lit) return "";
    if (i === fired) return "fired";
    if (STAGES[i].id === "model") return "off";
    return i < fired ? "passed" : "skipped";
  };
  const TAG = { passed: jt("judge.tagPassed"), fired: jt("judge.tagDecided"), skipped: jt("judge.tagNotReached"), off: jt("judge.tagOff") };
  const [leadBefore, leadAfter] = jt("judge.lead").split("{own}");

  return (
    <>
      <header className="appbar judge-bar">
        <div className="appbar-in">
          <a className="brand" href="/judge"><img src="/static/assets/art/logo.svg" alt="" /><span className="brand-word">Ek Kadam</span></a>
          <span className="appbar-gap" />
          <button type="button" className="bar-button" id="sound" aria-pressed={sound} onClick={() => { setSound(!sound); if (sound) speaker.stop(); }}>
            {jt(sound ? "judge.soundOn" : "judge.soundOff")}</button>
          <button type="button" className="bar-button lang" id="langToggle" lang={lang === "hi" ? "en" : "hi"}
            onClick={switchLang}>{lang === "hi" ? "English" : "हिन्दी"}</button>
          <a className="button bar-button" href="/">{jt("judge.parentApp")}</a>
        </div>
      </header>

      <main className="page page-judge" data-page="judge">
        <header className="a9-head">
          <div>
            <p className="eyebrow">{t("r5.xray.kicker")}</p>
            <p className="a9-title">{t("r5.xray.title")}</p>
          </div>
          <Segmented label={t("r5.xray.modeLabel")} value={mode} onChange={setMode}
            options={[{ value: "split", label: t("r5.xray.modeSplit") }, { value: "live", label: t("r5.xray.modeLive") }]} />
          <p className="a9-voices"><IconWave size={18} />{t("r5.xray.voices")}</p>
        </header>
        {mode === "split" ? <SplitXRay /> : <>
        <section className="hero" aria-labelledby="heroTitle">
          <h1 id="heroTitle">{jt("judge.heroTitle")}</h1>
          <p className="lead">{leadBefore}<b>{jt("judge.leadOwn")}</b>{leadAfter}</p>
          <p className="hero-actions">
            <button type="button" className="primary big" id="makeAnswer" onClick={() => { stopTour(); send(); }}>{jt("judge.makeAnswer")}</button>
            <button type="button" className="big" id="playTour" onClick={() => void startTour()}>{jt("judge.playTour")}</button>
          </p>
          <p className="muted">{jt("judge.heroNote")}</p>
        </section>

        <section id="try" aria-labelledby="tryTitle">
          <h2 id="tryTitle">{jt("judge.tryTitle")}</h2>
          <p className="muted">{jt("judge.tryLead")}</p>
          <div className="lab" ref={lab}>
            <div className="screen">
              <div className="panel learner-card" aria-live="polite">
                <h3>{jt("judge.learnerSees")}</h3>
                <p className="said" id="said">{said}</p>
                {card ? <Question card={card} marks={done && (shown?.rung ?? 0) >= 1 && shown?.card === cardIdx
                  ? card.scaffolding_ladder.rung_1_highlights : []} /> : null}
                <div id="childView">{learner()}</div>
                <p className="promise">{jt("judge.promise")}</p>
              </div>

              <form className="own" id="own" onSubmit={send}>
                <label htmlFor="ownText">{jt("judge.ownLabel")}</label>
                <div className="own-row">
                  <input type="text" id="ownText" ref={ownBox} maxLength={300} value={own} placeholder={jt("judge.makeItAnswerLine")}
                    onChange={(e) => setOwn(e.currentTarget.value)} />
                  <button type="submit" className="primary">{jt("judge.send")}</button>
                </div>
                <details className="more">
                  <summary>{jt("judge.changeQuestion")}</summary>
                  <select id="ownCard" aria-label={jt("judge.questionLabel")} value={cardIdx}
                    onChange={(e) => { resetLab(Number(e.currentTarget.value)); }}>
                    {cards.map((c, i) => <option key={c.card_id} value={i}>{c.question_literal}</option>)}
                  </select>
                </details>
              </form>

              <p className="examples-lead">{jt("judge.examplesLead")}</p>
              <div className="chips" id="scenarios">
                {SCENARIOS.map((s, i) => (
                  <button type="button" key={s.label} aria-pressed={pressed === i}
                    onClick={() => { setPressed(i); setOwn(""); void act(s.card, s, true); }}>{jt(s.label)}</button>
                ))}
              </div>
              {Rec ? (
                <div className="speak-row" id="speakRow">
                  <button type="button" id="speak" onClick={speak}>{jt(listening ? "judge.speakStop" : "judge.speak")}</button>
                  <select id="speakLang" aria-label={jt("judge.speakLang")} value={speakLang} onChange={(e) => { speakPicked.current = true; setSpeakLang(e.currentTarget.value); }}>
                    <option value="en-IN">{jt("judge.speakEnglish")}</option><option value="hi-IN">हिन्दी</option></select>
                  <span className="muted" id="speakNote" role="status">{speakNote}</span>
                </div>
              ) : null}
              <p id="labError" className="note" role="alert" hidden={fault === null}>{fault === null ? "" : errText(fault)}</p>
            </div>

            <div className="decided" aria-labelledby="decidedTitle">
              <h3 id="decidedTitle">{jt("judge.decidedTitle")}</h3>
              <p className="muted">{jt("judge.decidedLead")}</p>
              <ol className="path" id="path">
                {STAGES.map((stage, i) => {
                  const state = stageState(i);
                  return (
                    <li key={stage.id} className={state || undefined}>
                      <span className="rule-num" aria-hidden="true">{i + 1}</span>
                      <div className="rule">
                        <b>{stage.ask}</b>
                        <small>{shown && (state === "passed" || state === "fired") ? stage.detail(shown.found.facts)
                          : stage.id === "model" ? stage.detail({} as ExplainResult["facts"]) : ""}</small>
                      </div>
                      {state ? <span className={`tag ${state}`}>{TAG[state]}</span> : null}
                    </li>
                  );
                })}
              </ol>
              <p className="verdict-line" id="verdictLine" role="status" hidden={!verdict}>
                {verdict}{stillNo ? <><br /><span className="still-no">{stillNo}</span></> : null}</p>
              {verdict && !touring ? (
                <p className="next-step"><button type="button" className="link" id="nextTour" onClick={() => void startTour()}>
                  {jt("judge.nextTour")}</button></p>
              ) : null}
            </div>
          </div>
          {record()}
        </section>

        <ul className="proof" aria-label={jt("judge.proofLabel")}>
          {PROOF.map(([b, s]) => <li key={b}><b>{jt(b)}</b><span>{jt(s)}</span></li>)}
        </ul>

        {summary ? (
          <section className="panel tour-summary" id="tourSummary" aria-labelledby="summaryTitle">
            <h2 id="summaryTitle">{jt("judge.summaryTitle")}</h2>
            <ol id="tourAnswers">
              {summary.filter((e): e is SessionEntry => Boolean(e)).map((e) => (
                <li key={e.question}><b>{e.question}</b><p className="answer">{e.answer || jt("judge.notFinished")}</p>
                  <small>{jt("judge.summaryCounts", { pauses: e.pauses, redirects: e.redirects, echoes: e.echoes, helps: e.helps })}</small></li>
              ))}
            </ol>
            <p className="row">
              <a className="button" href="/sheet?demo">{jt("judge.openSheet")}</a>
              <button type="button" id="replayTour" onClick={() => void startTour()}>{jt("judge.playAgain")}</button>
            </p>
          </section>
        ) : null}

        <details className="more why-fold">
          <summary>{jt("judge.whySummary")}</summary>
          <section className="why">
            <h2>{jt("judge.whyTitle")}</h2>
            <div className="statement">
              <h3>{jt("judge.whyLine")}</h3>
              <p>{jt("judge.whyText")}</p>
            </div>
            <ul className="trail">
              {([["moon", "judge.trail1", "judge.trail1Text"], ["cloud", "judge.trail2", "judge.trail2Text"],
                ["star", "judge.trail3", "judge.trail3Text"], ["book", "judge.trail4", "judge.trail4Text"]] as const).map(([pic, h, p]) => (
                <li key={h}><img src={`/static/assets/pictures/${pic}.svg`} alt="" /><h3>{jt(h)}</h3><p>{jt(p)}</p></li>
              ))}
            </ul>
            <div className="judge-facts">
              <article className="panel">
                <h3>{jt("judge.whoTitle")}</h3>
                <div className="scroll"><table>
                  <thead><tr><th></th><th>{jt("judge.whoUnder16")}</th><th>{jt("judge.whoOlder")}</th></tr></thead>
                  <tbody>
                    <tr><th>{jt("judge.whoWispr")}</th><td>{jt("judge.whoWisprUnder16")}</td><td>{jt("judge.whoWisprOlder")}</td></tr>
                    <tr><th>{jt("judge.whoVoice")}</th><td>{jt("judge.whoVoiceUnder16")}</td><td>{jt("judge.whoVoiceOlder")}</td></tr>
                  </tbody>
                </table></div>
                <p className="muted">{jt("judge.whoTerms")}</p>
              </article>
              <article className="limits">
                <h3>{jt("judge.limitsTitle")}</h3>
                <p>{jt("judge.limits1")}</p>
                <p>{jt("judge.limits2")}</p>
              </article>
            </div>
          </section>
        </details>
        </>}
      </main>

      <div className="tour-bar" id="tourBar" role="region" aria-label={jt("judge.tourLabel")} hidden={!touring}>
        <small id="tourStep">{tourStep}</small>
        <Rail step={railStep} />
        <p className="tour-line" aria-live="polite"><b id="tourWho">{caption[0]}</b> <span id="tourText">{caption[1]}</span></p>
        <div className="row">
          {tourOver ? null : <>
            <button type="button" id="tourPause" onClick={() => setPausedOn(!paused.current)}>{jt(isPaused ? "judge.resume" : "judge.pause")}</button>
            <button type="button" id="tourSkip" onClick={() => { skipping.current = true; setPausedOn(false); speaker.stop(); }}>{jt("judge.skip")}</button>
          </>}
          <button type="button" id="tourTry" onClick={toLab}>{jt("judge.tryIt")}</button>
          <button type="button" id="tourStop" onClick={stopTour}>{jt("judge.close")}</button>
        </div>
      </div>
    </>
  );
}
