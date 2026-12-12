// The learner turn, as a pure reducer. It mirrors the UI state transitions of
// web/static/js/turn.js (r3/ui) one for one; line numbers in comments point there.
//
// Rules this file keeps:
// - Grading stays on the server. A verdict arrives as a CHECK_RESULT event carrying the
//   /api/turn response (web/app/main.py, the turn route).
// - The machine NEVER holds the answer key: it is given only the question text, the subject
//   and three yes/no facts about each card. The server's `hits` (rubric phrases found in the
//   learner's words) are dropped on the way in. `answer` in a turn result is the learner's own
//   merged words, never the expected answer.
// - Side effects (speak, listen, post a check, save) are returned as data in `effects`; the
//   hook (useLearnerMachine) or the page runs them.

import {
  CONFIRM_DELAY_MS,
  ECHO_CHOICES_MS,
  INTERIM_PAUSE_MS,
  MAX_GAPS,
  MIN_GAP_MS,
  REMINDER_RETRY_MS,
  WAITING_SHOWN_MS,
  PROBE_PAUSE_MS,
  WITHOUT_SHOWN_MS,
  earlyCloseMs,
  patienceMs,
} from "./timing";

// ---------- Stored shapes (ek.session), shared with r3/ui ----------

export type HowAnswered = "" | "voice" | "typed" | "tap";

/** One merger diff row (web/app/merger.py). */
export interface DiffPart {
  op: string;
  heard: string;
  cleaned: string;
  chosen?: string;
}

/** One question's notes, exactly as turn.js:42-46 and capture() (turn.js:403-414) write them. */
export interface SessionEntry {
  question: string;
  subject: string;
  answer: string;
  how: HowAnswered;
  heard: string;
  cleaned: string;
  heardBy: string;
  diff: DiffPart[];
  pauses: number;
  echoes: number;
  redirects: number;
  helps: number;
  rung: number;
  fillers: number;
  selfCorrections: number;
  /** Thinking gaps inside an answer, ms (turn.js:259). Older saved sessions may lack it. */
  gapsMs?: number[];
  /** Set only when an answer is captured from a server result (turn.js:411). */
  prompted?: boolean;
}

/** ek.session: an array indexed like the deck. Missing entries are null (JSON of turn.js holes). */
export type SessionLog = (SessionEntry | null)[];

// ---------- Inputs ----------

/** What the machine may know about a card. Never the rubric, never expected phrases. */
export interface QuestionInfo {
  /** card.question_literal */
  question: string;
  subject: string;
  /** card.tap_choices.length > 0 */
  pictures: boolean;
  /** card.scaffolding_ladder.rung_3_narrow_choices.length > 0 */
  narrowChoices: boolean;
  /** card.parent_approved === true */
  approved: boolean;
}

export interface LearnerConfig {
  /** state.js thirdPartyVoiceAllowed: speaker "older" and confirmed (the 16+ register). */
  thirdParty: boolean;
  /** settings.wispr; always false when !thirdParty (turn.js:26). */
  wispr: boolean;
  /** settings.patience, seconds. */
  patience: number;
  /** The "Slower" toggle (adds 2 s of patience, turn.js:271). */
  slower: boolean;
  /** Boolean(settings.consentAt) (turn.js:15). */
  consented: boolean;
  /** hasBrowserSpeech() && (thirdParty || childBrowserSpeechAllowed) (turn.js:28). */
  browserVoice: boolean;
}

export type VerdictState = "THINKING" | "ECHOLALIA" | "OFF_TOPIC_DRIFT" | "HELP_REQUEST" | "ANSWER_REACHED";

/** The /api/turn response (web/app/main.py turn route + engine.classify). */
export interface TurnResponse {
  state: VerdictState;
  source: string;
  action?: string | null;
  prompted?: boolean;
  safety?: boolean;
  hits?: unknown;
  heard?: string;
  heard_by?: string;
  cleaned?: string;
  answer?: string;
  diff?: DiffPart[];
  fillers_heard?: number;
  self_corrections?: number;
  /** Turn ending (S-A): the clause is finished, so an answer may close early. Older servers omit it. */
  clause_complete?: boolean;
  /** Option 5: a verbless Hindi answer phrase; it closes early, but later. Older servers omit it. */
  clause_phrase?: boolean;
}

/** A turn result as the machine keeps it: `hits` removed. */
export interface TurnResult {
  state: VerdictState;
  source: string;
  action: string | null;
  prompted: boolean;
  heard: string;
  heardBy: string;
  cleaned: string;
  /** The learner's own merged words (merger text). Not the answer key. */
  answer: string;
  diff: DiffPart[];
  fillersHeard: number;
  selfCorrections: number;
  clauseComplete: boolean;
  clausePhrase: boolean;
  /** Under 16, self-harm words: the break screen adds "tell a grown-up you trust". */
  safety?: boolean;
}

export type CheckReason = "pause" | "paste" | "done";

// ---------- Outputs ----------

/** A status line. `wispr: true` means render it through wisprHow(key) (turn.js:237, 276, 459). */
export interface Notice {
  key: string;
  params?: Record<string, string | number>;
  wispr?: boolean;
}

/** What to speak. Card text is resolved by the page, so the machine never carries it. */
export type SpeakWhat =
  | { kind: "question" }
  | { kind: "hint"; rung: number }
  | { kind: "key"; key: string; params?: Record<string, string | number> };

export type ChoicesShown = "none" | "all" | "narrow";

export type Effect =
  /** reply: wait SETTLE_MS (or delayMs) first and drop it if turnId moved on (turn.js:62-66). */
  | { type: "speak"; what: SpeakWhat; reply: boolean; turnId: number; delayMs?: number }
  | { type: "stopVoice" }
  | { type: "startListener"; useBrowserSpeech: boolean; turnId: number }
  | { type: "stopListener" }
  /** listener.reset(): forget the words so far, keep the mic open (freshSegment, turn.js:324). */
  | { type: "resetListener" }
  /** listener.quietSince = now (turn.js:278). */
  | { type: "restartQuiet" }
  | { type: "clearPaste" }
  | { type: "clearDictation" }
  | { type: "focusDictation" }
  /** POST /api/turn, then dispatch CHECK_RESULT / CHECK_FAILED echoing seq, turnId, final, reason. */
  | { type: "check"; final: boolean; reason: CheckReason; grace: boolean; seq: number; turnId: number }
  | { type: "saveSession" }
  | { type: "saveOnline" }
  | { type: "saveSettings"; patch: { wispr: true } }
  | { type: "markFirst"; name: "firstBreakMs" | "firstDriftMs" }
  | { type: "setReminded" }
  /** Dispatch `event` after `ms`. */
  | { type: "later"; ms: number; event: LearnerEvent }
  | { type: "navigate"; to: "/" | "/sheet" }
  | { type: "focus"; target: "resume" | "start" | "next" };

export type LearnerEvent =
  | { type: "LOAD"; questions: QuestionInfo[]; saved: unknown; config: LearnerConfig }
  | { type: "SET_CONFIG"; patch: Partial<LearnerConfig> }
  /** startTurn (turn.js:210). The page refreshes AI status first (turn.js:226). */
  | { type: "START_TURN"; aiReady: boolean }
  /** "Say more" on a captured answer (turn.js:508). */
  | { type: "MORE"; aiReady: boolean }
  /** listener.start() returned false (turn.js:239-245). */
  | { type: "MIC_FAILED"; turnId: number }
  /** listener onError (vad.js:23, 106). */
  | { type: "LISTENER_ERROR"; code: "mic" | "speech" }
  /** onPause(silent, heardSpeech) from the VAD, about 10x a second (turn.js:256). */
  | { type: "SILENCE"; silentMs: number; heardSpeech: boolean }
  /** The dictation box changed; hasText is value.trim() !== "". */
  | { type: "DICTATION"; hasText: boolean }
  | { type: "PASTE" }
  | { type: "DONE" }
  | { type: "WITHOUT" }
  | { type: "SHOW_WITHOUT"; turnId: number }
  | { type: "CHECK_RESULT"; seq: number; turnId: number; final: boolean; reason: CheckReason; result: TurnResponse }
  | { type: "CHECK_FAILED"; seq: number; turnId: number; reason: CheckReason; tooMany: boolean }
  | { type: "CLUE" }
  | { type: "OFFRAMP_CLOSE" }
  | { type: "TAP"; label: string }
  | { type: "KEEP" }
  | { type: "AGAIN" }
  | { type: "PICTURES" }
  | { type: "SHOW_CHOICES"; turnId: number }
  | { type: "READ" }
  | { type: "NEXT" }
  | { type: "BACK" }
  | { type: "BREAK" }
  | { type: "RESUME" }
  | { type: "BREAK_REMINDER_DUE" };

export interface LearnerState {
  questions: QuestionInfo[];
  index: number;
  log: SessionLog;
  config: LearnerConfig;

  // Turn bookkeeping (turn.js:7-22, 160, 252-254, 447)
  turnId: number;
  /** A Listener exists (turn.js `listener`). */
  listening: boolean;
  checking: boolean;
  /** The turn the newest check belongs to; a check from an ended turn is not shown as "checking". */
  checkTurnId: number;
  checkSeq: number;
  checkedThisPause: boolean;
  /** The 1.5 s pause count was taken for this pause (the probe itself goes at 0.9 s). */
  countedThisPause: boolean;
  /** Bumped each time speech resumes: a probe from an earlier pause never arms an early close. */
  pauseSeq: number;
  /** The pause the newest check was sent in. */
  checkPauseSeq: number;
  /** Turn ending: an interim ANSWER_REACHED with a complete clause, kept until the silence
   *  reaches earlyCloseMs. Cleared when speech resumes. */
  earlyClose: TurnResult | null;
  /** Review T1: a probe reply (sent at 0.9 s) that cannot close early is acted on only once the
   *  silence reaches INTERIM_PAUSE_MS, as turn.js does, so a short thinking pause never brings a
   *  drift, echo or help prompt. Dropped when speech resumes. */
  heldProbe: TurnResult | null;
  graceUsed: boolean;
  previousAnswer: string;
  sendingFor: number;
  gapNow: number;
  spokeYet: boolean;
  lastResult: TurnResult | null;
  lastVerdict: VerdictState | null;
  /** dictation.value.trim() !== "" */
  typed: boolean;

  // What the screen shows
  captured: boolean;
  waiting: boolean;
  anchor: boolean;
  keep: boolean;
  without: boolean;
  choices: ChoicesShown;
  heard: string;
  notice: Notice | null;
  micUnavailable: boolean;
  onBreak: boolean;
  /** G4: help was asked again after clue 3. Shows a calm, still bar of choices; nothing moves on its own. */
  offRamp: boolean;
  /** The open break came from self-harm words (under 16). Not saved anywhere. */
  breakSafety?: boolean;
  nudge: boolean;
  finished: boolean;
  blocked: boolean;

  /** Effects produced by the last event only. */
  effects: Effect[];
}

export type LearnerPhase = "blocked" | "finished" | "break" | "captured" | "checking" | "paused" | "listening" | "idle";

export const defaultConfig: LearnerConfig = {
  thirdParty: false, wispr: false, patience: 4, slower: false, consented: false, browserVoice: false,
};

export function initialLearnerState(config: LearnerConfig = defaultConfig): LearnerState {
  return {
    questions: [], index: 0, log: [], config: { ...config, wispr: config.thirdParty && config.wispr },
    turnId: 0, listening: false, checking: false, checkTurnId: -1, checkSeq: 0, checkedThisPause: false,
    countedThisPause: false, pauseSeq: 0, checkPauseSeq: 0, earlyClose: null, heldProbe: null, graceUsed: false,
    previousAnswer: "", sendingFor: -1, gapNow: 0, spokeYet: false, lastResult: null, lastVerdict: null,
    typed: false, captured: false, waiting: false, anchor: false, keep: false, without: false, choices: "none",
    heard: "", notice: null, micUnavailable: false, onBreak: false, offRamp: false, nudge: false, finished: false, blocked: false,
    effects: [],
  };
}

// ---------- Selectors ----------

export function phaseOf(s: LearnerState): LearnerPhase {
  if (s.blocked) return "blocked";
  if (s.finished) return "finished";
  if (s.onBreak) return "break";
  if (s.captured) return "captured";
  if (s.checking && s.checkTurnId === s.turnId) return "checking";
  if (s.waiting) return "paused";
  if (s.listening) return "listening";
  return "idle";
}

export const currentEntry = (s: LearnerState): SessionEntry | null => s.log[s.index] ?? null;
/** 0 = no clue yet, 1-3 = clue rung (turn.js:105). */
export const clueRung = (s: LearnerState): number => currentEntry(s)?.rung ?? 0;
/** "Need a clue" shows below rung 3 and only before an answer (turn.js:115). */
export const clueButtonShown = (s: LearnerState): boolean => clueRung(s) < 3 && !currentEntry(s)?.answer;
/** The 16+ register (turn.js:575-582). */
export const isAdultRegister = (s: LearnerState): boolean => s.config.thirdParty;

// ---------- Helpers ----------

export function freshEntry(q: Pick<QuestionInfo, "question" | "subject">): SessionEntry {
  return { question: q.question, subject: q.subject, answer: "", how: "", heard: "", cleaned: "", heardBy: "",
    diff: [], pauses: 0, echoes: 0, redirects: 0, helps: 0, rung: 0, fillers: 0, selfCorrections: 0, gapsMs: [] };
}

const isEntry = (e: unknown): e is SessionEntry =>
  typeof e === "object" && e !== null && typeof (e as { question?: unknown }).question === "string";

/** Keep only entries that still belong to the same question (turn.js:566). */
export function alignLog(saved: unknown, questions: QuestionInfo[]): SessionLog {
  if (!Array.isArray(saved)) return [];
  return saved.map((e: unknown, i) => (isEntry(e) && e.question === questions[i]?.question ? e : null));
}

/** Pick the fields we keep from an /api/turn response; drops `hits`. */
export function toTurnResult(r: TurnResponse): TurnResult {
  return {
    state: r.state, source: r.source ?? "", action: r.action ?? null, prompted: Boolean(r.prompted),
    heard: r.heard ?? "", heardBy: r.heard_by ?? "", cleaned: r.cleaned ?? "", answer: r.answer ?? "",
    diff: Array.isArray(r.diff) ? r.diff.map((d) => ({ ...d })) : [],
    fillersHeard: Number(r.fillers_heard) || 0, selfCorrections: Number(r.self_corrections) || 0,
    clauseComplete: r.clause_complete === true,
    clausePhrase: r.clause_phrase === true && r.clause_complete !== true,
    safety: r.safety === true,
  };
}

const note = (key: string, params?: Record<string, string | number>, wispr?: boolean): Notice =>
  ({ key, ...(params ? { params } : {}), ...(wispr ? { wispr } : {}) });

// All helpers below work on a draft that learnerReducer has already copied.
type Draft = LearnerState;

const question = (s: Draft): QuestionInfo => s.questions[s.index];

/** entry() (turn.js:49), copy-on-write. */
function entryOf(s: Draft): SessionEntry {
  const old = s.log[s.index];
  const copy: SessionEntry = old ? { ...old, diff: Array.isArray(old.diff) ? [...old.diff] : [], gapsMs: old.gapsMs ? [...old.gapsMs] : old.gapsMs }
    : freshEntry(question(s));
  while (s.log.length < s.index) s.log.push(null);
  s.log[s.index] = copy;
  return copy;
}

const fx = (s: Draft, ...effects: Effect[]) => { s.effects.push(...effects); };
const save = (s: Draft) => fx(s, { type: "saveSession" });

function choicesFor(s: Draft, kind: "all" | "narrow"): ChoicesShown {
  // showChoices filters card.tap_choices, so with no pictures nothing shows (turn.js:92-99).
  return question(s).pictures ? kind : "none";
}

/** showChoices(rung_3_narrow_choices): an empty list means all (turn.js:93). */
const narrowOrAll = (s: Draft): ChoicesShown => choicesFor(s, question(s).narrowChoices ? "narrow" : "all");

function speak(s: Draft, what: SpeakWhat, reply = false, delayMs?: number) {
  fx(s, { type: "speak", what, reply, turnId: s.turnId, ...(delayMs === undefined ? {} : { delayMs }) });
}

/** endListening (turn.js:171-178). */
function endListening(s: Draft) {
  s.waiting = false;
  s.earlyClose = null;
  s.heldProbe = null;
  s.turnId += 1;
  if (s.listening) fx(s, { type: "stopListener" });
  s.listening = false;
  s.without = false;
}

/** freshSegment (turn.js:324-329). */
function freshSegment(s: Draft) {
  s.graceUsed = false;
  s.earlyClose = null;
  s.heldProbe = null;
  if (s.listening) fx(s, { type: "resetListener" });
  fx(s, { type: "clearPaste" });
}

/** showHint's effect on the choices (turn.js:121). */
function showHint(s: Draft) {
  if (clueRung(s) >= 3 && question(s).narrowChoices) s.choices = narrowOrAll(s);
}

/** render (turn.js:124-150). */
function render(s: Draft) {
  s.captured = false;
  s.anchor = false;
  s.keep = false;
  s.choices = "none";
  showHint(s);
  if (question(s).pictures && clueRung(s) < 3) s.choices = "all";
  fx(s, { type: "clearPaste" });
  s.heard = "";
  s.notice = null;
  if (currentEntry(s)?.answer) s.captured = true;
  else speak(s, { kind: "question" });
}

/** check (turn.js:288-302); the reply comes back as CHECK_RESULT. */
function check(s: Draft, final: boolean, reason: CheckReason) {
  if (s.checking && reason !== "paste" && reason !== "done") return;
  s.checking = true;
  s.checkTurnId = s.turnId;
  s.checkSeq += 1;
  s.checkPauseSeq = s.pauseSeq;
  fx(s, { type: "check", final, reason, grace: reason === "done" || s.graceUsed, seq: s.checkSeq, turnId: s.turnId });
}

/** sendDone (turn.js:449-454): one "I'm done" in flight per turn. */
function sendDone(s: Draft) {
  if (s.sendingFor === s.turnId) return;
  s.sendingFor = s.turnId;
  check(s, true, "done");
}

/** howAnswered (turn.js:401). */
const howAnswered = (s: Draft, r: TurnResult | null): HowAnswered => (!r?.heard && !s.config.wispr ? "typed" : "voice");

/** capture (turn.js:403-423). */
function capture(s: Draft, answer: string | undefined, how: HowAnswered, result: TurnResult | null) {
  const full = [s.previousAnswer, answer].filter(Boolean).join(" ").trim();
  if (!full) return;
  s.previousAnswer = "";
  const e = entryOf(s);
  e.answer = full;
  e.how = how;
  if (result) {
    e.heard = result.heard;
    e.cleaned = result.cleaned;
    e.heardBy = result.heardBy;
    e.diff = result.diff.map((d) => ({ ...d }));
    e.prompted = result.prompted;
    e.fillers += result.fillersHeard;
    e.selfCorrections += result.selfCorrections;
  }
  endListening(s);
  fx(s, { type: "clearPaste" });
  save(s);
  fx(s, { type: "saveOnline" });
  s.captured = true;
  s.anchor = false;
  // The button the learner just pressed is gone: keyboard and switch users land on "Next question", not on the page.
  fx(s, { type: "focus", target: "next" });
  // "Captured", never "correct" (S-A): a calm line soon after the microphone closes; Mute wins.
  speak(s, { kind: "key", key: "child.capturedSpoken" }, true, CONFIRM_DELAY_MS);
  s.notice = null;
}

/** giveClue (turn.js:389-398). Caps at rung 3; every request still counts as a help. */
function giveClue(s: Draft) {
  const e = entryOf(s);
  e.helps += 1;
  if (e.rung >= 3) {
    // G4: clue 3 is the last clue. Asking again never replays it: the child is offered choices and picks.
    s.offRamp = true;
    s.notice = note("r5.child.offRamp");
    speak(s, { kind: "key", key: "r5.child.offRamp" }, true);
    save(s);
    return;
  }
  e.rung = Math.min(3, e.rung + 1);
  showHint(s);
  s.notice = note("child.clue");
  freshSegment(s);
  speak(s, { kind: "hint", rung: e.rung }, true);
  save(s);
}

/** openBreak (turn.js:437-445). */
function openBreak(s: Draft) {
  endListening(s);
  fx(s, { type: "clearPaste" });
  s.onBreak = true;
  s.nudge = false;
  fx(s, { type: "markFirst", name: "firstBreakMs" }, { type: "focus", target: "resume" });
  speak(s, { kind: "key", key: "child.breakSpoken" }, true);
}

/** startTurn (turn.js:210-248), after the AI status refresh. */
function startTurn(s: Draft, aiReady: boolean) {
  fx(s, { type: "stopVoice" });
  endListening(s);
  fx(s, { type: "clearPaste" });
  s.captured = false;
  s.offRamp = false;
  s.keep = false;
  s.heard = "";
  s.lastResult = null;
  s.graceUsed = false;
  s.checkedThisPause = false;
  s.countedThisPause = false;
  s.earlyClose = null;
  s.heldProbe = null;
  s.gapNow = 0;
  s.spokeYet = false;
  s.micUnavailable = false;
  const c = s.config;
  if (!c.consented || (!aiReady && !c.browserVoice && !c.wispr)) {
    // Nothing could use the audio, so the microphone stays off.
    s.choices = choicesFor(s, "all");
    s.notice = note("child.tapOrType");
    return;
  }
  s.notice = c.wispr ? note("child.yourTurnWispr", undefined, true) : note("child.yourTurn");
  s.listening = true;
  fx(s, { type: "startListener", useBrowserSpeech: !aiReady && c.browserVoice, turnId: s.turnId });
  if (c.thirdParty) fx(s, { type: "focusDictation" });
}

/** onPause (turn.js:256-286). */
function onPause(s: Draft, silent: number, heardSpeech: boolean) {
  if (silent === 0) {
    if (s.spokeYet && s.gapNow >= MIN_GAP_MS) {
      const e = entryOf(s);
      const gaps = (e.gapsMs ??= []);
      if (gaps.length < MAX_GAPS) gaps.push(Math.round(s.gapNow));
    }
    s.gapNow = 0;
    s.spokeYet = true;
    s.waiting = false;
    s.checkedThisPause = false;
    s.countedThisPause = false;
    s.pauseSeq += 1;
    s.earlyClose = null;   // they are still talking: cancel the early close
    s.heldProbe = null;    // and forget a held probe reply: the next pause probes again
    return;
  }
  s.gapNow = silent;
  s.waiting = s.listening && silent >= WAITING_SHOWN_MS && !s.checking;
  const patience = patienceMs(s.config.patience, s.config.slower);
  if (!heardSpeech) return;
  if (!s.config.thirdParty && s.typed) return;   // typing: only "I'm done" submits
  if (s.earlyClose && silent >= earlyCloseMs(s.config.slower, s.earlyClose.clausePhrase)) {
    closeEarly(s);
    return;
  }
  if (s.heldProbe && silent >= INTERIM_PAUSE_MS) {
    const held = s.heldProbe;
    s.heldProbe = null;
    apply(s, held, false, "pause");
  }
  if (silent >= patience) {
    if (s.config.wispr && !s.typed) {
      s.notice = note("child.finished", undefined, true);   // never submit by itself
    } else if (!s.checking) {
      fx(s, { type: "restartQuiet" });
      check(s, true, "pause");
    }
  } else if (!s.config.wispr) {
    if (silent >= INTERIM_PAUSE_MS && !s.countedThisPause) {
      s.countedThisPause = true;
      entryOf(s).pauses += 1;
    }
    if (silent >= PROBE_PAUSE_MS && !s.checkedThisPause && !s.checking) {
      s.checkedThisPause = true;
      check(s, false, "pause");
    }
  }
}

/** Turn ending (S-A): may this interim result close the turn early? Never under Wispr (a pause
 *  never submits there), never while an under-16 learner types (only "I'm done" submits). */
function earlyCloseAllowed(s: Draft, result: TurnResult, final: boolean, reason: CheckReason): boolean {
  return !final && reason === "pause" && result.state === "ANSWER_REACHED"
    && (result.clauseComplete || result.clausePhrase)
    && s.listening && !s.config.wispr && (s.config.thirdParty || !s.typed)
    && s.checkPauseSeq === s.pauseSeq;   // no speech since the probe was sent
}

/** Capture from the armed interim result: same words, same verdict a final check would give. */
function closeEarly(s: Draft) {
  const result = s.earlyClose;
  s.earlyClose = null;
  if (!result) return;
  capture(s, result.answer, howAnswered(s, result), result);   // capture saves
}

/** apply (turn.js:331-386). */
function apply(s: Draft, result: TurnResult, final: boolean, reason: CheckReason) {
  entryOf(s);
  if (earlyCloseAllowed(s, result, final, reason)) {
    s.lastResult = result;
    s.lastVerdict = result.state;
    if (result.heard) s.heard = result.heard;
    s.anchor = false;   // an earlier drift note and Keep button do not stay up while it closes
    s.keep = false;
    s.earlyClose = result;
    // remaining = max(0, target - elapsed): a slow reply closes at once, never adds its latency.
    if (s.gapNow >= earlyCloseMs(s.config.slower, result.clausePhrase)) closeEarly(s);
    return;
  }
  if (!final && reason === "pause" && s.listening && s.gapNow < INTERIM_PAUSE_MS
      && s.checkPauseSeq === s.pauseSeq) {
    s.heldProbe = result;   // too early to act on: onPause applies it at INTERIM_PAUSE_MS
    return;
  }
  s.lastResult = result;
  s.lastVerdict = result.state;
  if (result.heard) s.heard = result.heard;
  s.anchor = false;
  s.keep = false;
  if (result.state === "HELP_REQUEST") {
    giveClue(s);
  } else if (result.state === "ECHOLALIA") {
    const refused = result.source === "refusal";
    if (!refused) entryOf(s).echoes += 1;
    freshSegment(s);
    if (result.action === "break") {
      openBreak(s);
      s.breakSafety = result.safety === true;
      save(s);   // deviation: turn.js:343 returns before save(); see the slice report
      return;
    }
    if (result.action === "calm") {
      // B-A5: one quiet line and the break button made easy to see. The break is the child's to open (Neon, 12 Dec):
      // no pictures to pick, no question put back, no voice speaking over a child who may be overloaded.
      s.nudge = true;
      s.notice = note("child.calm");
      fx(s, { type: "stopVoice" });
      return;
    }
    fx(s, { type: "later", ms: ECHO_CHOICES_MS, event: { type: "SHOW_CHOICES", turnId: s.turnId } });
    const pictures = question(s).pictures;
    const key = refused ? (pictures ? "child.refusedPictures" : "child.refused")
      : (pictures ? "child.echoPictures" : "child.echo");
    s.notice = note(key);
    speak(s, { kind: "key", key }, true);
  } else if (result.state === "OFF_TOPIC_DRIFT") {
    entryOf(s).redirects += 1;
    fx(s, { type: "markFirst", name: "firstDriftMs" });
    s.anchor = true;   // shown, never spoken while recording
    s.keep = true;
    s.notice = null;
    freshSegment(s);
    speak(s, { kind: "key", key: "child.comeBack", params: { q: question(s).question } }, true);
  } else if (result.source === "undo") {
    s.previousAnswer = "";
    fx(s, { type: "clearDictation" });
    s.typed = false;
    s.heard = "";
    freshSegment(s);
    s.notice = note("child.cleared");
    speak(s, { kind: "key", key: "child.clearedSpoken" }, true);
  } else if (result.source === "repeat") {
    freshSegment(s);
    s.notice = null;
    speak(s, { kind: "question" });   // asked to hear it again: not a hint, not an answer
  } else if (result.source === "dangling") {
    s.graceUsed = true;
    s.notice = note("child.keepTalking");
  } else if (result.state === "ANSWER_REACHED" && final) {
    capture(s, result.answer, howAnswered(s, result), result);
  } else if (result.state === "THINKING" && result.source === "ack") {
    freshSegment(s);
    s.notice = note("child.ownWords");
  } else if (result.state === "THINKING" && result.source === "stumble") {
    s.notice = note("child.keepTalking");
  } else if (result.state === "THINKING" && reason === "done") {
    s.notice = note("child.noWords");
  }
  save(s);
}

/** go (turn.js:425-435). */
function go(s: Draft, step: number) {
  s.previousAnswer = "";
  s.offRamp = false;
  s.nudge = false;
  endListening(s);
  if (s.index + step >= s.questions.length) {
    s.finished = true;
    fx(s, { type: "navigate", to: "/sheet" });
    return;
  }
  s.index = Math.max(0, s.index + step);
  // One box serves every question, so words typed for the last one must not be saved against this one.
  s.typed = false;
  fx(s, { type: "clearDictation" });
  fx(s, { type: "clearPaste" });
  entryOf(s);
  render(s);
}

// ---------- The reducer ----------

export function learnerReducer(state: LearnerState, event: LearnerEvent): LearnerState {
  const s: Draft = { ...state, log: state.log.slice(), config: { ...state.config }, effects: [] };
  const ready = s.questions.length > 0 && !s.blocked && !s.finished;

  switch (event.type) {
    case "LOAD": {   // begin (turn.js:563-591)
      const fresh = initialLearnerState(event.config);
      Object.assign(s, fresh);
      s.questions = event.questions.map((q) => ({ ...q }));
      s.log = alignLog(event.saved, s.questions);
      const unfinished = s.questions.findIndex((_, i) => !s.log[i]?.answer);
      s.index = Math.max(0, unfinished < 0 ? s.questions.length - 1 : unfinished);
      if (!s.questions.length || s.questions.some((q) => !q.approved)) {
        s.blocked = true;
        fx(s, { type: "navigate", to: "/" });
        return s;
      }
      entryOf(s);
      render(s);
      return s;
    }
    case "SET_CONFIG": {
      Object.assign(s.config, event.patch);
      if (!s.config.thirdParty) s.config.wispr = false;   // turn.js:26
      return s;
    }
    default:
      break;
  }
  if (!ready) return state;

  switch (event.type) {
    case "START_TURN":
      startTurn(s, event.aiReady);
      return s;
    case "MORE":
      s.previousAnswer = currentEntry(s)?.answer ?? "";
      startTurn(s, event.aiReady);
      return s;
    case "MIC_FAILED":
      if (event.turnId !== s.turnId) return state;
      endListening(s);
      s.micUnavailable = true;
      return s;
    case "LISTENER_ERROR":
      s.notice = note(event.code === "mic" ? "child.noMic" : "child.speechFailed");
      return s;
    case "SILENCE":
      if (!s.listening) return state;
      onPause(s, event.silentMs, event.heardSpeech);
      return s;
    case "DICTATION":
      s.typed = event.hasText;
      return s;
    case "PASTE":   // turn.js:33-40
      if (!s.config.thirdParty) {
        fx(s, { type: "clearPaste" });
        s.notice = note("child.wisprOff");
        return s;
      }
      if (!s.listening) return state;
      if (!s.config.wispr) {
        s.config.wispr = true;
        fx(s, { type: "saveSettings", patch: { wispr: true } });
      }
      check(s, true, "paste");
      return s;
    case "DONE":   // turn.js:456-465
      if (!s.listening && !s.typed) return state;
      if (s.config.wispr && !s.typed) {
        s.notice = note("child.onceMore", undefined, true);
        fx(s, { type: "later", ms: WITHOUT_SHOWN_MS, event: { type: "SHOW_WITHOUT", turnId: s.turnId } });
        return s;
      }
      sendDone(s);
      return s;
    case "WITHOUT":   // turn.js:494
      s.without = false;
      sendDone(s);
      return s;
    case "SHOW_WITHOUT":
      if (event.turnId !== s.turnId) return state;
      s.without = true;
      return s;
    case "CHECK_RESULT": {
      const current = event.seq === s.checkSeq;
      if (event.turnId === s.turnId && current) apply(s, toTurnResult(event.result), event.final, event.reason);
      if (current) s.checking = false;                                              // turn.js:314
      if (event.reason === "done" && s.sendingFor === event.turnId) s.sendingFor = -1;   // turn.js:453
      return s;
    }
    case "CHECK_FAILED": {
      const current = event.seq === s.checkSeq;
      if (event.turnId === s.turnId && current) s.notice = note(event.tooMany ? "child.tooMany" : "child.notSent");
      if (current) s.checking = false;
      if (event.reason === "done" && s.sendingFor === event.turnId) s.sendingFor = -1;
      return s;
    }
    case "CLUE":
      giveClue(s);
      return s;
    case "OFFRAMP_CLOSE":
      s.offRamp = false;
      return s;
    case "TAP":
      capture(s, event.label, "tap", null);
      return s;
    case "KEEP":   // turn.js:501
      capture(s, s.lastResult?.answer, howAnswered(s, s.lastResult), s.lastResult);
      return s;
    case "AGAIN":   // turn.js:502
      entryOf(s).answer = "";
      s.previousAnswer = "";
      save(s);
      render(s);
      return s;
    case "PICTURES":   // turn.js:503-504
      s.choices = clueRung(s) >= 3 ? narrowOrAll(s) : choicesFor(s, "all");
      return s;
    case "SHOW_CHOICES":   // turn.js:345
      if (event.turnId !== s.turnId) return state;
      s.choices = choicesFor(s, "all");
      return s;
    case "READ":
      speak(s, { kind: "question" });
      return s;
    case "NEXT":
      go(s, 1);
      return s;
    case "BACK":
      go(s, -1);
      return s;
    case "BREAK":
      openBreak(s);
      return s;
    case "RESUME":   // turn.js:511
      s.onBreak = false;
      s.breakSafety = false;
      render(s);
      fx(s, { type: "focus", target: "start" });
      return s;
    case "BREAK_REMINDER_DUE":   // nudge (turn.js:553-560)
      if (s.onBreak) return state;
      if (s.listening) {
        fx(s, { type: "later", ms: REMINDER_RETRY_MS, event: { type: "BREAK_REMINDER_DUE" } });
        return s;
      }
      fx(s, { type: "setReminded" });
      s.nudge = true;
      s.notice = note("child.breakOffer");
      speak(s, { kind: "key", key: "child.breakOffer" }, true);
      return s;
    default:
      return state;
  }
}
