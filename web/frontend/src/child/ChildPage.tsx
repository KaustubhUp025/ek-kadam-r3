// /child, the learner desk (S2.1). One question at a time, driven by useLearnerMachine (the
// turn.js state machine). This file runs the machine's side effects (speech, microphone, the
// /api/turn check) and renders child.html's DOM contract: every e2e id stays, mounted and toggled
// with `hidden` as in r3/ui. The answer key never reaches this page's DOM: only the question, the
// parent-approved clues and the picture labels are rendered.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { subjectLabel, t } from "../i18n";
import { api, bearer, routes, saveSessionOnline, turnForm } from "../lib/api";
import { currentSheetId, sheets, sheetWrite, type SpeakRef } from "../lib/sheets";
import { settings, saveSettings, store, thirdPartyVoiceAllowed, childBrowserSpeechAllowed, type Card } from "../lib/storage";
import { watchForPaste, wisprHow, type PasteWatch } from "../lib/wispr";
import { browserVadDeps, VadListener } from "../hooks/useVad";
import { useSpeech } from "../hooks/useSpeech";
import { useLearnerMachine } from "../learner/useLearnerMachine";
import { clueButtonShown, clueRung, currentEntry, type Effect, type LearnerEvent, type QuestionInfo, type SpeakWhat,
  type TurnResponse } from "../learner/machine";
import { SETTLE_MS } from "../learner/timing";
import { useShell } from "../shell/ShellContext";
import { StatusLine } from "../shell/StatusLines";
import { SafeButton } from "./SafeButton";
import { reopenMic } from "./reopenMic";
import { LandingWords, motionOff, useFresh } from "./motion";
import { BackIcon, BulbIcon, CheckIcon, CupIcon, KeyboardIcon, MicIcon, PictureIcon, SpeakerIcon, pictureSrc } from "./icons";
import { BtnLink, PauseMeter, TermGloss } from "../ui/kit";
import { IconWave } from "../ui/icons";
import { AllDone, IconBookmark } from "./AllDone";
import { glossaryFor } from "../data";

const hasBrowserSpeech = (): boolean => {
  const w = globalThis as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown };
  return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
};

/** The hint line (turn.js showHint): rung 1 points at the coloured words; 2 and 3 show the similar example. */
export function hintText(card: Card, rung: number): string {
  if (rung < 1) return "";
  if (rung === 1) return t("child.hint1");
  if (rung >= 3 && card.scaffolding_ladder.rung_3_cloze_stem) return card.scaffolding_ladder.rung_3_cloze_stem;
  return card.scaffolding_ladder.rung_2_similar_example || t("child.hint2Default");
}

/** What the clue note says (A3b): rung 1 names the question's own words; 2 and 3 are the parent-approved clue. */
export function clueLine(card: Card, rung: number): string {
  const marks = card.scaffolding_ladder.rung_1_highlights;
  return rung === 1 && marks.length ? t("r5.clue.look", { words: marks.join(" · ") }) : hintText(card, rung);
}

/** Clue 3 on a card with no sentence to finish, its pictures narrowed: the two pictures are the clue, so the
 *  clue-2 example is neither shown nor read again. */
export function picturesAreTheClue(card: Card, rung: number, picturesOn: boolean): boolean {
  const ladder = card.scaffolding_ladder;
  return rung >= 3 && picturesOn && !ladder.rung_3_cloze_stem
    && (card.tap_choices ?? []).some((c) => ladder.rung_3_narrow_choices.includes(c.label));
}

/** Splits the question so clue words (rung 1+) can be marked: whole words only, as the server matches. */
export function markQuestion(text: string, marks: string[]): { text: string; mark: boolean }[] {
  if (!marks.length) return [{ text, mark: false }];
  const escaped = marks.map((m) => m.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const split = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])(${escaped.join("|")})(?![\\p{L}\\p{M}\\p{N}])`, "iu");
  return text.split(split).filter((p) => p !== "").map((p) => ({ text: p, mark: marks.some((m) => m.toLowerCase() === p.toLowerCase()) }));
}

/** The question with clue marks (rung 1+) and the parent-approved glossary words (always tappable, A3). */
export function questionParts(text: string, marks: string[], terms: string[]): { text: string; mark: boolean; term: boolean }[] {
  return markQuestion(text, [...new Set([...marks, ...terms])]).map((p) => ({
    text: p.text, mark: p.mark && marks.some((m) => m.toLowerCase() === p.text.toLowerCase()),
    term: p.mark && terms.some((m) => m.toLowerCase() === p.text.toLowerCase()) }));
}

/** /child?preview, the grown-up's look at the learner's screen: answering is off and nothing is sent or
 *  saved (user, 12 Dec). Only these effects of the machine still run; "navigate" is the way out of an empty deck. */
const PREVIEW_EFFECTS = new Set<Effect["type"]>(["speak", "stopVoice", "focus", "navigate"]);

const toQuestion = (c: Card): QuestionInfo => ({
  question: c.question_literal, subject: c.subject, pictures: c.tap_choices.length > 0,
  narrowChoices: c.scaffolding_ladder.rung_3_narrow_choices.length > 0, approved: c.parent_approved === true,
});

export function ChildPage() {
  const shell = useShell();
  const { comfort, rate, setStatus } = shell;
  const deck = useMemo(() => {
    const d = store.get("deck", []);
    return Array.isArray(d) ? (d as Card[]) : [];
  }, []);
  const preview = useMemo(() => new URLSearchParams(window.location.search).has("preview"), []);
  // A preview shows every question, approved or not: nobody can answer it.
  const questions = useMemo(() => deck.map((c) => (preview ? { ...toQuestion(c), approved: true } : toQuestion(c))), [deck, preview]);
  const initial = useMemo(() => settings(), []);
  const thirdParty = thirdPartyVoiceAllowed(initial);
  const consentAt = initial.consentAt || "";
  const browserVoice = useMemo(() => hasBrowserSpeech() && (thirdParty || childBrowserSpeechAllowed(initial)), [thirdParty, initial]);
  const [wispr, setWispr] = useState(thirdParty && initial.wispr === true);
  const [ai, setAi] = useState({ ready: false, waking: false, known: false });
  const [typeOpen, setTypeOpen] = useState(false);
  /** "Start this answer again" asks once before it clears the learner's words (critique, 9 Dec). */
  const [againArmed, setAgainArmed] = useState(false);
  const [level, setLevel] = useState(0);
  const [termOpen, setTermOpen] = useState("");
  const [allDone, setAllDone] = useState(false);
  const [flags, setFlags] = useState<number[]>(() => { const f = preview ? [] : store.get("grownupFlags", []); return Array.isArray(f) ? f : []; });

  const speaker = useSpeech();
  const listener = useRef<VadListener | null>(null);
  const speaking = useRef(0);   // counts spoken lines, so an older one never reopens the mic over a newer one
  const dictation = useRef<HTMLTextAreaElement>(null);
  const paste = useRef<PasteWatch | null>(null);
  const startButton = useRef<HTMLButtonElement>(null);
  const resumeButton = useRef<HTMLButtonElement>(null);
  const live = useRef({ ai, wispr, mute: comfort.mute, rate, turnId: 0, index: 0, gapNow: 0 });
  live.current = { ...live.current, ai, wispr, mute: comfort.mute, rate };

  const checkAi = useCallback(async () => {
    try {
      const { ai: state } = await routes.status();
      const next = { ready: state === "ready", waking: state === "waking", known: true };
      setAi(next);
      return next;
    } catch {
      const next = { ready: false, waking: false, known: true };
      setAi(next);
      return next;
    }
  }, []);

  const textOf = useCallback((what: SpeakWhat, index: number): string => {
    const card = deck[index];
    if (!card) return "";
    if (what.kind === "question") return card.question_literal;
    if (what.kind === "hint") {
      if (picturesAreTheClue(card, what.rung, comfort.pictures)) return t("child.narrowed");
      return hintText(card, what.rung).replace(/_{2,}/g, "...");   // the blank is heard as a pause, not "underscore"
    }
    return t(what.key, what.params);
  }, [deck, comfort.pictures]);

  // r5 live voice: on a server sheet, with the parent's consent, the server may read the question and
  // clues 2-3 in Google's voice (it checks that the consent came after the text named it). Fixed lines stay clips.
  const refFor = useCallback((what: SpeakWhat | "own_words", index: number): SpeakRef | undefined => {
    const sheetId = currentSheetId();
    const cardId = deck[index]?.card_id;
    const consentAt = settings().consentAt || "";
    if (preview || !sheetId || !cardId || !consentAt) return undefined;   // a preview spends nothing on the live voice
    const base = { sheet_id: sheetId, card_id: cardId, lang: shell.lang === "hi" ? "hi" as const : "en" as const, consent_at: consentAt };
    if (what === "own_words") return { ...base, kind: "own_words" };
    if (what.kind === "question") return { ...base, kind: "question" };
    const card = deck[index];
    if (what.kind === "hint" && what.rung >= 2 && !(card && picturesAreTheClue(card, what.rung, comfort.pictures))) {
      return { ...base, kind: "clue", n: what.rung };
    }
    return undefined;
  }, [deck, shell.lang, preview, comfort.pictures]);

  // speak (turn.js:58-67): the app holds the microphone while it talks, and stays quiet under Wispr.
  const speak = useCallback(async (effect: Extract<Effect, { type: "speak" }>, index: number) => {
    const text = textOf(effect.what, index);
    const current = listener.current;
    if (!text || live.current.mute || (current && live.current.wispr)) return;
    current?.hold();
    if (effect.reply) {
      await new Promise((resolve) => setTimeout(resolve, effect.delayMs ?? SETTLE_MS));
      if (effect.turnId !== live.current.turnId) return;   // moved on (Next, Back, Break) while waiting
    }
    const mine = ++speaking.current;
    const how = await speaker.play(text, { rate: live.current.rate, ref: refFor(effect.what, index) });
    if (current) await reopenMic(how, () => speaking.current === mine && listener.current === current, () => current.reset());
  }, [speaker, textOf, refFor]);

  const runCheck = useCallback(async (effect: Extract<Effect, { type: "check" }>, index: number, dispatch: (e: LearnerEvent) => void) => {
    const card = deck[index];
    const l = listener.current;
    const s = settings();
    const body = turnForm({ card, echoPhrases: s.echoPhrases, final: effect.final, grace: effect.grace, consentAt: s.consentAt || "",
      cleaned: dictation.current?.value ?? "", browserText: l?.text ?? "", audio: live.current.ai.ready ? l?.blob() : null });
    // r5 Part 2: on a server sheet the server judges its own approved card and logs where the answer came from.
    // Under 16 the source is never Wispr: our own voice, or typing (sent explicitly; a typed answer also rides in browser_text).
    if (currentSheetId()) {
      body.append("sheet_id", currentSheetId());
      body.append("input_source", l ? "private_voice" : "typed");
      body.append("silence_held_ms", String(Math.max(0, Math.round(live.current.gapNow))));
    }
    const { seq, turnId, final, reason } = effect;
    try {
      // B1: a server sheet's turn needs the family token (sheets.turn_context answers 401 without it).
      const result = await api<TurnResponse>("/api/turn", { method: "POST", body, headers: bearer() });
      dispatch({ type: "CHECK_RESULT", seq, turnId, final, reason, result });
    } catch (error) {
      const message = String((error as Error)?.message ?? error);
      dispatch({ type: "CHECK_FAILED", seq, turnId, reason, tooMany: /429/.test(message) || /too many/i.test(message) });
    }
  }, [deck]);

  // `index` comes from the machine with the effect: after Next the page has not re-rendered yet, so a ref
  // updated in render still holds the old question and the app read question 1 aloud again.
  const onEffect = useCallback((effect: Effect, dispatch: (e: LearnerEvent) => void, index: number) => {
    if (preview && !PREVIEW_EFFECTS.has(effect.type)) return;
    switch (effect.type) {
      case "speak": void speak(effect, index); break;
      case "stopVoice": speaker.stop(); break;
      case "startListener": {
        const l = new VadListener(browserVadDeps(), effect.useBrowserSpeech, {
          onPause: (silentMs, heardSpeech) => dispatch({ type: "SILENCE", silentMs, heardSpeech }),
          onError: (code) => dispatch({ type: "LISTENER_ERROR", code }),
        });
        listener.current = l;
        void l.start().then((ok) => { if (!ok && listener.current === l) { listener.current = null; dispatch({ type: "MIC_FAILED", turnId: effect.turnId }); } });
        break;
      }
      case "stopListener": listener.current?.stop(); listener.current = null; setLevel(0); break;
      case "resetListener": listener.current?.reset(); break;
      case "restartQuiet": if (listener.current) listener.current.quietSince = performance.now(); break;
      case "clearPaste": paste.current?.clear(); break;
      case "clearDictation": if (dictation.current) dictation.current.value = ""; break;
      case "focusDictation": if (thirdParty) dictation.current?.focus(); break;
      case "check": void runCheck(effect, index, dispatch); break;
      case "saveOnline": void saveSessionOnline(shell.lang).catch(() => {}); break;
      // r5 A4/A4s: finishing opens the all-done view here; the grown-up opens the sheet from it.
      case "navigate": if (effect.to === "/sheet") { setAllDone(true); void sheetWrite((id) => sheets.complete(id)); } else window.location.assign(effect.to); break;
      case "focus": requestAnimationFrame(() => {
        if (effect.target === "next") document.getElementById("next")?.focus();
        else (effect.target === "resume" ? resumeButton : startButton).current?.focus();
      }); break;
      default: break;
    }
  }, [speak, speaker, runCheck, thirdParty, shell.lang, preview]);

  const machine = useLearnerMachine({
    questions,
    config: { thirdParty, wispr, patience: comfort.patience, slower: comfort.slower, consented: Boolean(consentAt), browserVoice },
    breakAfter: preview ? 0 : initial.breakAfter,
    storage: preview ? null : undefined,   // null keeps nothing; undefined is localStorage
    onEffect,
    saveSettings: (patch) => { if (preview) return; saveSettings(patch); setWispr(true); },
  });
  const { state, phase, dispatch } = machine;
  live.current.gapNow = state.gapNow;
  live.current.turnId = state.turnId;

  // Begin: AI status, then the "tap Read to me" line when the page has had no tap yet (turn.js:584-590).
  // A notice already on screen (the break reminder at minute 10) is not replaced by the opening line.
  const noticeNow = useRef(state.notice);
  noticeNow.current = state.notice;
  useEffect(() => {
    void checkAi().then(() => {
      const activation = (navigator as { userActivation?: { hasBeenActive: boolean } }).userActivation;
      if (activation && !activation.hasBeenActive && !noticeNow.current) setStatus(t(thirdParty ? "child.tapReadAdult" : "child.tapRead"));
    });
  }, [checkAi, setStatus, thirdParty]);

  // The machine's status line goes to #status; a newer notice replaces the opening line.
  const notice = state.notice;
  useEffect(() => {
    setStatus(notice ? (notice.wispr ? wisprHow(notice.key, notice.params) : t(notice.key, notice.params)) : "");
  }, [notice, setStatus, shell.lang]);
  useEffect(() => () => setStatus(""), [setStatus]);

  useEffect(() => { if (comfort.mute) speaker.stop(); }, [comfort.mute, speaker]);
  useEffect(() => () => { listener.current?.stop(); listener.current = null; }, []);

  // The voice bar follows the speaker's level (vad.js "ek:level"); nothing else here moves by itself.
  useEffect(() => {
    const onLevel = (e: Event) => { if (listener.current) setLevel((e as CustomEvent<{ level: number }>).detail.level); };
    window.addEventListener("ek:level", onLevel);
    return () => window.removeEventListener("ek:level", onLevel);
  }, []);

  // Wispr pastes count only for a confirmed 16+ learner (turn.js:33-40); under 16 a paste is refused.
  useEffect(() => {
    const field = dictation.current;
    if (!field || !thirdParty || preview) return;
    const watch = watchForPaste(field, () => dispatch({ type: "PASTE" }));
    paste.current = watch;
    return () => { watch.clear(); paste.current = null; };
  }, [thirdParty, dispatch, preview]);

  const startTurn = useCallback(async (type: "START_TURN" | "MORE") => {
    let status = live.current.ai;
    if (!status.ready) status = await checkAi();   // it may have finished waking up
    dispatch({ type, aiReady: status.ready });
  }, [checkAi, dispatch]);

  // "Clue grows in place" (user's pick, 9 Dec): a new rung lights the question's own words and opens the note under
  // them; on clue 3 the pictures that lead away fold out over one short transition instead of vanishing.
  const rungNow = deck.length ? clueRung(state) : 0;
  const clueFresh = useFresh(rungNow);
  // r5 Part 2: a new clue rung is logged on the server sheet (the only place clue_shown is written).
  const cardIdNow = deck[state.index]?.card_id ?? "";
  useEffect(() => {
    if (preview || rungNow < 1 || !cardIdNow) return;
    void sheetWrite((id) => sheets.card(id, cardIdNow, { action: "progress", max_clue_rung: rungNow }));
  }, [rungNow, cardIdNow, preview]);
  const [leaving, setLeaving] = useState<string[]>([]);
  const choicesMode = state.choices;
  useEffect(() => {
    const c = deck[state.index];
    if (choicesMode !== "narrow" || !c || motionOff()) { setLeaving([]); return; }
    const keep = c.scaffolding_ladder.rung_3_narrow_choices;
    setLeaving(c.tap_choices.map((x) => x.label).filter((l) => !keep.includes(l)));
    const id = window.setTimeout(() => setLeaving([]), 160);
    return () => window.clearTimeout(id);
  }, [choicesMode, state.index, deck]);
  // A new question or a new capture disarms the clear.
  useEffect(() => { setAgainArmed(false); }, [state.index, phase]);
  useEffect(() => { setTermOpen(""); }, [state.index]);

  if (!deck.length || phase === "blocked") return <StatusLine />;   // the machine sends the browser to setup
  if (allDone || phase === "finished") {
    return <AllDone deck={deck} answers={deck.map((_, i) => state.log[i]?.answer ?? "")} adult={thirdParty}
      onListen={comfort.mute ? undefined : (parts) => void (async () => {
        // "Listen to my work": each question, then the learner's own words, one after another; Stop ends it.
        for (const part of parts) {
          const ref = part.index === undefined ? undefined : refFor(part.own ? "own_words" : { kind: "question" }, part.index);
          if (await speaker.play(part.text, { rate, ref }) === "stopped") return;
        }
      })()} />;
  }
  const card = deck[state.index] ?? deck[0];
  const entry = currentEntry(state);
  const rung = clueRung(state);
  const captured = phase === "captured";
  const consented = Boolean(consentAt);
  const canListen = consented && (ai.ready || ai.waking || browserVoice || wispr);
  const choiceList = state.choices === "none" ? [] : state.choices === "narrow"
    ? card.tap_choices.filter((c) => card.scaffolding_ladder.rung_3_narrow_choices.includes(c.label)) : card.tap_choices;
  const picturesShown = choiceList.length > 0 && comfort.pictures;
  // Under 16, while pictures are on screen the typing box waits behind "Type the answer" (one way at a
  // time); 16+ always has the box open, as Wispr types into it.
  const typingOpen = thirdParty || typeOpen
    || (!picturesShown && (!canListen || state.micUnavailable || state.notice?.key === "child.tapOrType"));
  const engine = !consented ? t(thirdParty ? "child.engineNoConsentAdult" : "child.engineNoConsent") : state.micUnavailable ? t("child.noMic")
    : ai.ready ? t("child.engineOwn") : browserVoice ? t("child.engineBrowser") : t("child.engineOff");
  const startPrimary = canListen && !state.micUnavailable && (ai.ready || browserVoice || wispr);
  const marks = rung >= 1 ? card.scaffolding_ladder.rung_1_highlights : [];
  const last = state.index === deck.length - 1;
  const adult = thirdParty;
  const glossary = glossaryFor(card, store.get("deckSource", ""), shell.lang === "hi" ? "hi" : "en");
  const gloss = glossary.find((g) => g.term === termOpen);
  const flagged = flags.includes(state.index);
  /** "Save for my grown-up": this question waits for the grown-up, and the learner moves on (A4s). */
  const saveForGrownup = () => {
    const next = flagged ? flags : [...flags, state.index];
    setFlags(next);
    store.set("grownupFlags", next);
    if (!flagged && card.card_id) void sheetWrite((id) => sheets.card(id, card.card_id, { action: "flag", value: true }));
    dispatch({ type: "NEXT" });
  };
  const pauseTicks = Math.min(8, Math.round((state.gapNow / Math.max(1000, comfort.patience * 1000)) * 8));

  return (
    <div className="desk" data-register={adult ? "older" : "under16"}>
      {preview ? <div className="note preview-note" id="previewNote"><span>{t("r5.prep.previewOnly")}</span>
        <BtnLink href="/prep" variant="stone" id="previewBack" icon={<BackIcon />}>{t("edu.back")}</BtnLink></div> : null}
      <nav className="steps" aria-labelledby="questionsLabel">
        <b id="questionsLabel" className="sr-only">{t(adult ? "child.questionsAdult" : "child.questions")}</b>
        <ol className="track" id="track">
          {deck.map((_, i) => {
            const done = Boolean(state.log[i]?.answer) && i !== state.index;
            // A question saved for the grown-up and left behind reads "Later", not "Next" (B12).
            const later = !done && i !== state.index && flags.includes(i);
            return (
              <li key={i} className={i === state.index ? "now" : done ? "done" : later ? "later" : ""} aria-current={i === state.index ? "step" : undefined}>
                <b>{i + 1}</b><small>{t(i === state.index ? "step.now" : done ? "step.done" : later ? "r5.tag.later" : i === deck.length - 1 ? "r5.child.last" : "r5.tag.next")}</small>
              </li>
            );
          })}
        </ol>
        <p className="where sr-only"><span id="stepLabel">{t("child.stepOf", { i: state.index + 1, n: deck.length })}</span>
          <span className="sep" aria-hidden="true">, </span><span id="subject">{subjectLabel(card.subject)}</span></p>
      </nav>

      <div className="desk-card">
      <section className="question-card" aria-labelledby="question">
        {card.passage ? <blockquote className="passage" id="passage" lang={shell.lang === "hi" ? "hi" : "en"}>{card.passage}</blockquote> : null}
        <h1 className="question" id="question" data-fresh={(clueFresh && rung === 1) || undefined}>
          {questionParts(card.question_literal, marks, glossary.map((g) => g.term)).map((part, i) => {
            const word = part.term ? (
              <SafeButton key={i} className="term" keepFocus aria-expanded={termOpen === part.text} aria-controls="gloss"
                onPress={() => setTermOpen(termOpen === part.text ? "" : part.text)}>{part.text}</SafeButton>) : part.text;
            return part.mark ? <mark key={i}>{word}</mark> : <span key={i}>{word}</span>;
          })}
        </h1>
        <div className="row tools">
          <SafeButton id="read" className="outline" onPress={() => dispatch({ type: "READ" })}><SpeakerIcon />
            <span>{t(adult ? "child.readAdult" : "child.read")}</span></SafeButton>
          {glossary.length ? <p className="tools-help">{t("r5.child.tapWords")}</p> : null}
        </div>
        {gloss ? <TermGloss id="gloss" size="learner" term={gloss.term} gloss={gloss.gloss} example={gloss.example}
          onListen={comfort.mute ? undefined : () => void speaker.play(`${gloss.term}. ${gloss.gloss}`, { rate })} onClose={() => setTermOpen("")} /> : null}
        {/* The ladder stays for screen readers and the account agent; the callout's "Clue n of 3" tag is what eyes read. */}
        <ol className="clue-steps sr-only" id="clueSteps" hidden={rung < 1} aria-label={t("child.clueOf", { n: Math.min(rung, 3) })}>
          {[1, 2, 3].map((n) => (
            // "Now" is drawn from data-now (CSS), so the rung's own text stays "Clue n" for the e2e agents.
            <li key={n} className={n < rung ? "done" : n === rung ? "now" : ""} aria-current={n === rung ? "step" : undefined}
              data-now={n === rung ? t("step.now") : undefined}>
              {n < rung ? <CheckIcon /> : null}<span>{t("child.clueN", { n })}</span></li>))}
        </ol>
        <div className="clue-callout" data-rung={rung} data-fresh={clueFresh || undefined} hidden={rung < 1 || captured}>
          {rung >= 1 ? <p className="clue-head"><span className="tag tag-clue-outline">{t("r5.tag.clueOf", { n: Math.min(rung, 3), of: 3 })}</span>
            <span className="clue-kind">{t(rung === 1 ? "r5.clue.kind1" : rung === 2 ? "r5.clue.kind2" : card.scaffolding_ladder.rung_3_cloze_stem ? "r5.clue.kind3" : "r5.clue.kind3pics")}</span></p> : null}
          {/* One instruction at a time: with a sentence to finish, that is the clue. */}
          {rung >= 3 && state.choices === "narrow" && !card.scaffolding_ladder.rung_3_cloze_stem ? <p className="narrowed">{t("child.narrowed")}</p> : null}
          <p className="anchor" id="hint" aria-live="polite" hidden={rung < 1 || captured || (state.choices === "narrow" && picturesAreTheClue(card, rung, comfort.pictures))}>
            {clueLine(card, rung)}</p>
        </div>
        <p className="note anchor" id="anchor" aria-live="polite" hidden={!state.anchor}>
          {state.anchor ? t("child.comeBack", { q: card.question_literal }) : ""}</p>
      </section>

      <section className="answering" id="answering" hidden={captured} data-listening={state.listening || undefined}>
        <p className="lead" id="engine">{engine}</p>
        <div className="choices" id="choices" data-lead={!startPrimary || undefined} hidden={!choiceList.length || !comfort.pictures}>
          {card.tap_choices.map((c) => (choiceList.includes(c) ? (
            <SafeButton key={c.label} keepFocus disabled={preview} onPress={() => dispatch({ type: "TAP", label: c.label })}>
              {c.icon ? <span aria-hidden="true"><img src={pictureSrc(c.icon)} alt="" /></span> : null}{c.label}</SafeButton>
          ) : leaving.includes(c.label) ? (
            <div key={c.label} className="tile leaving" aria-hidden="true">
              {c.icon ? <span><img src={pictureSrc(c.icon)} alt="" /></span> : null}{c.label}</div>
          ) : null))}
        </div>
        <StatusLine />   {/* with the answer, but outside the ruled sheet: the sheet holds only the learner's words (user, 9 Dec) */}
        {/* With no way to speak and the typing box put away there are no words to show: no empty sheet. */}
        <div className="paper" aria-labelledby="wordsTitle" hidden={!canListen && !typingOpen && !state.heard}>
          <div className="paper-head">
            <span id="wordsTitle">{t("child.yourWords")}</span>
            {state.listening ? <span className="state-word listening-badge"><IconWave size={18} />
              {ai.ready ? t("r5.child.listeningPrivate") : t("child.wordsListening")}</span> : null}
          </div>
          <div className="lines">
            <p className="heard" id="heard" hidden={!state.heard}>{state.heard ? <LandingWords full={t("child.heard", { text: state.heard })} words={state.heard} /> : ""}</p>
            <div id="typing" className="typing" hidden={!typingOpen}>
              <label htmlFor="dictation" id="dictationLabel" className="sr-only">{t(adult ? "child.answerAdult" : "child.typeLabel")}</label>
              <textarea id="dictation" rows={2} ref={dictation} disabled={preview} placeholder={adult ? t("child.wordsHere") : undefined}
                onInput={(e) => dispatch({ type: "DICTATION", hasText: e.currentTarget.value.trim() !== "" })}
                onPaste={thirdParty ? undefined : (e) => { e.preventDefault(); dispatch({ type: "PASTE" }); }}
                onDrop={thirdParty ? undefined : (e) => { e.preventDefault(); dispatch({ type: "PASTE" }); }} />
            </div>
            {!state.heard && !typingOpen ? <p className="placeholder">{t("child.wordsHere")}</p> : null}
          </div>
          <div className="voicebar" id="voicebar" hidden={!state.listening || comfort.still} aria-hidden="true">
            <span style={{ transform: `scaleX(${Math.min(1, Math.max(0.04, level * 14))})` }} />
          </div>
          <div className="paper-foot">
            {state.listening ? <p className="pause-line"><PauseMeter ticks={pauseTicks} />{t("r5.voice.listenHelp")}</p>
              : !captured ? <p className="pause-line">{t("r5.voice.idleHelp")}</p> : null}
            <p className="waiting" id="waiting" role="status" hidden={!state.waiting}>{t("child.waiting")}</p>
          </div>
        </div>
        <div className="act">
            <div className="row">
              <SafeButton ref={startButton} id="start" className={`mic speak${startPrimary ? " primary" : ""}`}
                disabled={preview}
                hidden={state.listening || !canListen} onPress={() => void startTurn("START_TURN")}>
                <MicIcon /><span>{t("r5.voice.tap")}</span></SafeButton>
              <SafeButton id="done" className="primary mic speak" keepFocus disabled={preview} hidden={!state.listening && !state.typed}
                onPress={() => dispatch({ type: "DONE" })}>
                <CheckIcon /><span>{t("r5.child.saveAnswer")}</span></SafeButton>
              <SafeButton id="pictures" className="speak tint" keepFocus hidden={!card.tap_choices.length || choiceList.length > 0 || !comfort.pictures}
                onPress={() => dispatch({ type: "PICTURES" })}><PictureIcon /><span>{t("child.pictures")}</span></SafeButton>
              <SafeButton id="keep" keepFocus hidden={!state.keep} onPress={() => dispatch({ type: "KEEP" })}>{t("child.keep")}</SafeButton>
              {thirdParty ? (   // Wispr exists only for a confirmed 16+ learner: under 16 there is no node at all
                <SafeButton id="without" keepFocus hidden={!state.without} onPress={() => dispatch({ type: "WITHOUT" })}>{t("child.without")}</SafeButton>
              ) : null}
            </div>
            <div className="row type-row">
              <SafeButton id="typeToggle" className="speak outline" disabled={preview} aria-expanded={typingOpen} hidden={thirdParty || (!canListen && !picturesShown)}
                onPress={() => { const open = !typeOpen; setTypeOpen(open); if (open) requestAnimationFrame(() => dictation.current?.focus()); }}>
                <KeyboardIcon /><span>{t("r5.voice.type")}</span></SafeButton>
            </div>
          </div>
      </section>

      <section className="captured paper" id="captured" hidden={!captured} aria-labelledby="savedTitle">
        <div className="paper-head"><h2 id="savedTitle" className="state-word done">{t("child.saved")}</h2></div>
        <div className="lines"><p className="answer-text" id="answerText">{captured ? entry?.answer ?? "" : ""}</p></div>
        <div className="row act">
          <SafeButton id="next" className="primary mic" onPress={() => dispatch({ type: "NEXT" })}>
            {t(last ? "child.finish" : "child.nextQ")}</SafeButton>
          <SafeButton id="more" className="tint" onPress={() => void startTurn("MORE")}>{t("child.more")}</SafeButton>
          <SafeButton id="again" className="tint" aria-live="polite"
            onPress={() => { if (!againArmed) { setAgainArmed(true); return; } setAgainArmed(false); dispatch({ type: "AGAIN" }); }}>
            {t(againArmed ? "child.againConfirm" : adult ? "child.againAdult" : "child.again")}</SafeButton>
        </div>
      </section>

      </div>

      {state.offRamp && !captured ? <div className="row offramp" id="offRamp" role="group" aria-label={t("r5.child.offRamp")}>
        <SafeButton id="offPick" className="outline" onPress={() => dispatch({ type: "OFFRAMP_CLOSE" })}><span>{t("r5.child.offRampPick")}</span></SafeButton>
        {!adult && !preview ? <SafeButton id="offSave" className="outline" onPress={() => { saveForGrownup(); dispatch({ type: "OFFRAMP_CLOSE" }); }}>
          <IconBookmark /><span>{t("r5.child.saveGrownup")}</span></SafeButton> : null}
        <SafeButton id="offBreak" className="outline" onPress={() => dispatch({ type: "BREAK" })}><CupIcon /><span>{t("r5.child.break")}</span></SafeButton>
      </div> : null}

      <div className="row desk-foot">
        <SafeButton id="back" className="tint" hidden={state.index === 0} onPress={() => dispatch({ type: "BACK" })}><BackIcon /><span>{t("child.back")}</span></SafeButton>
        <SafeButton id="clue" className="outline" keepFocus hidden={!clueButtonShown(state) || captured}
          onPress={() => dispatch({ type: "CLUE" })}><BulbIcon />
          <span id="clueLabel">{t(rung ? "child.nextClue" : "child.needClue", { n: Math.min(rung + 1, 3) })}</span></SafeButton>
        {!adult && !preview ? <SafeButton id="grownup" className={`outline${flagged ? " flagged" : ""}`} onPress={saveForGrownup}>
          <IconBookmark /><span>{t(flagged ? "r5.child.savedGrownup" : "r5.child.saveGrownup")}</span></SafeButton> : null}
        {preview && !last ? <SafeButton id="previewNext" className="outline" onPress={() => dispatch({ type: "NEXT" })}>
          <span>{t("child.nextQ")}</span></SafeButton> : null}
        <SafeButton id="breakButton" className={`outline${state.nudge ? " nudge" : ""}`} onPress={() => dispatch({ type: "BREAK" })}>
          <CupIcon /><span id="breakLabel">{t(adult ? "child.breakAdult" : "r5.child.break")}</span></SafeButton>
      </div>

      <div className="overlay" id="break" role="dialog" aria-modal="true" aria-labelledby="breakTitle" hidden={!state.onBreak}>
        <img src="/static/assets/art/calm.svg" alt="" />
        <h1 id="breakTitle">{t("child.breakTitle")}</h1>
        <p>{t("child.breathe")}</p>
        {state.breakSafety ? <p id="breakGrownup">{t("child.breakGrownup")}</p> : null}
        <p className="muted">{t("child.breakKept")}</p>
        <p><SafeButton ref={resumeButton} id="resume" className="primary mic" onPress={() => dispatch({ type: "RESUME" })}>
          {t("child.ready")}</SafeButton></p>
      </div>
    </div>
  );
}
