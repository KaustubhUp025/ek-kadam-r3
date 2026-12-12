// Parity tests: each sequence replays what web/static/js/turn.js does for the same inputs.
// Line numbers in test names point to turn.js.

import { describe, expect, it } from "vitest";
import {
  clueButtonShown,
  clueRung,
  currentEntry,
  freshEntry,
  initialLearnerState,
  learnerReducer,
  phaseOf,
  type Effect,
  type LearnerConfig,
  type LearnerEvent,
  type LearnerState,
  type QuestionInfo,
  type SessionEntry,
  type TurnResponse,
} from "./machine";

const QUESTIONS: QuestionInfo[] = [
  { question: "Why do plants need sunlight?", subject: "EVS", pictures: true, narrowChoices: true, approved: true },
  { question: "How can we save water?", subject: "EVS", pictures: false, narrowChoices: false, approved: true },
];

const UNDER16: LearnerConfig = {
  thirdParty: false, wispr: false, patience: 4, slower: false, consented: true, browserVoice: true,
};
const OLDER_WISPR: LearnerConfig = { ...UNDER16, thirdParty: true, wispr: true };

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value as Record<string, unknown>)) deepFreeze(v);
  }
  return value;
}

/** Replay events; every input state is frozen to prove the reducer never mutates it. */
function replay(state: LearnerState, ...events: LearnerEvent[]): { state: LearnerState; effects: Effect[] } {
  const effects: Effect[] = [];
  let s = state;
  for (const e of events) {
    s = learnerReducer(deepFreeze(s), e);
    effects.push(...s.effects);
  }
  return { state: s, effects };
}

const load = (config: LearnerConfig = UNDER16, saved: unknown = [], questions = QUESTIONS) =>
  replay(initialLearnerState(), { type: "LOAD", questions, saved, config }).state;

const types = (effects: Effect[]) => effects.map((e) => e.type);
const lastCheck = (effects: Effect[]) => [...effects].reverse().find((e) => e.type === "check") as
  Extract<Effect, { type: "check" }> | undefined;

function verdict(s: LearnerState, result: Partial<TurnResponse> & Pick<TurnResponse, "state">, final = true,
  reason: "pause" | "paste" | "done" = "pause", seq = s.checkSeq, turnId = s.turnId): LearnerEvent {
  return { type: "CHECK_RESULT", seq, turnId, final, reason,
    result: { source: "rules", action: null, heard: "", heard_by: "none", cleaned: "", answer: "", diff: [],
      fillers_heard: 0, self_corrections: 0, prompted: false, ...result } };
}

/** Start a turn and get a check in flight, like a pause after speech. */
function listeningWithCheck(config: LearnerConfig = UNDER16) {
  return replay(load(config), { type: "START_TURN", aiReady: true },
    { type: "SILENCE", silentMs: 0, heardSpeech: true },
    { type: "SILENCE", silentMs: 5000, heardSpeech: true }).state;
}

describe("learnerMachine: load (begin, turn.js:563-591)", () => {
  it("starts at the first question with a fresh entry shaped like freshEntry (turn.js:42-46)", () => {
    const { state, effects } = replay(initialLearnerState(), { type: "LOAD", questions: QUESTIONS, saved: [], config: UNDER16 });
    expect(state.index).toBe(0);
    expect(Object.keys(currentEntry(state)!).sort()).toEqual(["answer", "cleaned", "diff", "echoes", "fillers", "gapsMs",
      "heard", "heardBy", "helps", "how", "pauses", "question", "redirects", "rung", "selfCorrections", "subject"]);
    expect(currentEntry(state)).toEqual(freshEntry(QUESTIONS[0]));
    expect(phaseOf(state)).toBe("idle");
    expect(state.choices).toBe("all");   // pictures shown from the start (turn.js:140)
    expect(effects).toContainEqual({ type: "speak", what: { kind: "question" }, reply: false, turnId: 0 });
  });

  it("resumes at the first unanswered question and drops entries for other questions (turn.js:566-568)", () => {
    const answered: SessionEntry = { ...freshEntry(QUESTIONS[0]), answer: "to make food", how: "voice" };
    const stale = { ...freshEntry({ question: "Old question", subject: "EVS" }), answer: "x" };
    const s = load(UNDER16, [answered, stale]);
    expect(s.index).toBe(1);
    expect(s.log[0]).toEqual(answered);
    expect(s.log[1]).toEqual(freshEntry(QUESTIONS[1]));
  });

  it("with every question answered, opens the last one on its captured answer", () => {
    const saved = QUESTIONS.map((q) => ({ ...freshEntry(q), answer: "done" }));
    const s = load(UNDER16, saved);
    expect(s.index).toBe(1);
    expect(phaseOf(s)).toBe("captured");
  });

  it("sends the learner back to setup when a card is not approved (turn.js:570-573)", () => {
    const { state, effects } = replay(initialLearnerState(), { type: "LOAD", saved: [], config: UNDER16,
      questions: [{ ...QUESTIONS[0], approved: false }] });
    expect(phaseOf(state)).toBe("blocked");
    expect(effects).toEqual([{ type: "navigate", to: "/" }]);
    expect(learnerReducer(state, { type: "CLUE" })).toBe(state);
  });

  it("under-16 mode never keeps Wispr on (turn.js:26)", () => {
    expect(load({ ...UNDER16, wispr: true }).config.wispr).toBe(false);
  });
});

describe("learnerMachine: clue ladder (giveClue, turn.js:389-398)", () => {
  it("escalates 1 -> 2 -> 3 and caps at 3, while every request counts as a help", () => {
    let s = load();
    const rungs: number[] = [];
    const spoken: Effect[] = [];
    for (let i = 0; i < 4; i += 1) {
      const r = replay(s, { type: "CLUE" });
      s = r.state;
      rungs.push(clueRung(s));
      spoken.push(...r.effects.filter((e) => e.type === "speak"));
      expect(types(r.effects)).toContain("saveSession");
    }
    expect(rungs).toEqual([1, 2, 3, 3]);
    expect(currentEntry(s)!.helps).toBe(4);
    // G4: the 4th ask never replays clue 3; it opens the still bar of choices instead.
    expect(s.offRamp).toBe(true);
    expect(s.notice).toEqual({ key: "r5.child.offRamp" });
    expect(spoken.map((e) => e.type === "speak" && e.what)).toEqual([
      { kind: "hint", rung: 1 }, { kind: "hint", rung: 2 }, { kind: "hint", rung: 3 }, { kind: "key", key: "r5.child.offRamp" }]);
    expect(spoken.every((e) => e.type === "speak" && e.reply)).toBe(true);
  });

  it("resumes a saved entry with no diff (an older or account-seeded session) without crashing", () => {
    const saved = [{ question: QUESTIONS[0].question, answer: "", how: "", rung: 2, helps: 2 }];
    const s = replay(load(UNDER16, saved), { type: "CLUE" }).state;
    expect(clueRung(s)).toBe(3);
    expect(currentEntry(s)!.diff).toEqual([]);
  });

  it("hides the clue button at rung 3 and after an answer (turn.js:115)", () => {
    const s = replay(load(), { type: "CLUE" }, { type: "CLUE" }).state;
    expect(clueButtonShown(s)).toBe(true);
    expect(clueButtonShown(replay(s, { type: "CLUE" }).state)).toBe(false);
    expect(clueButtonShown(replay(s, { type: "TAP", label: "leaf" }).state)).toBe(false);
  });

  it("narrows the pictures at rung 3 when the card has narrow choices (turn.js:121)", () => {
    const s = replay(load(), { type: "CLUE" }, { type: "CLUE" }, { type: "CLUE" }).state;
    expect(s.choices).toBe("narrow");
    expect(replay(s, { type: "PICTURES" }).state.choices).toBe("narrow");   // turn.js:503
  });

  it("a voiced HELP_REQUEST gives the same next clue (turn.js:337-338)", () => {
    const s0 = listeningWithCheck();
    const { state, effects } = replay(s0, verdict(s0, { state: "HELP_REQUEST" }));
    expect(clueRung(state)).toBe(1);
    expect(currentEntry(state)!.helps).toBe(1);
    expect(types(effects)).toEqual(expect.arrayContaining(["resetListener", "clearPaste", "speak", "saveSession"]));
    expect(state.checking).toBe(false);
  });

  it("the rung survives Next and Back, and render keeps the narrow choices (turn.js:77, 140)", () => {
    const s = replay(load(), { type: "CLUE" }, { type: "CLUE" }, { type: "CLUE" }, { type: "NEXT" }, { type: "BACK" }).state;
    expect(clueRung(s)).toBe(3);
    expect(s.choices).toBe("narrow");
  });
});

describe("learnerMachine: listening, pauses and checks (onPause, turn.js:256-286; check, 288-316)", () => {
  it("starts a turn: listener on, status line, browser speech only without the AI (turn.js:237-238)", () => {
    const { state, effects } = replay(load(), { type: "START_TURN", aiReady: false });
    expect(phaseOf(state)).toBe("listening");
    expect(state.notice).toEqual({ key: "child.yourTurn" });
    expect(effects).toContainEqual({ type: "startListener", useBrowserSpeech: true, turnId: 1 });
    expect(effects[0]).toEqual({ type: "stopVoice" });
  });

  it("without consent nothing listens: pictures and typing instead (turn.js:228-235)", () => {
    const s = replay(load({ ...UNDER16, consented: false }), { type: "START_TURN", aiReady: true }).state;
    expect(s.listening).toBe(false);
    expect(s.notice).toEqual({ key: "child.tapOrType" });
    expect(s.choices).toBe("all");
  });

  it("counts one interim check per pause and records thinking gaps >= 700 ms", () => {
    let r = replay(load(), { type: "START_TURN", aiReady: true },
      { type: "SILENCE", silentMs: 0, heardSpeech: true },
      { type: "SILENCE", silentMs: 600, heardSpeech: true },
      { type: "SILENCE", silentMs: 0, heardSpeech: true },     // 600 ms: too short to keep
      { type: "SILENCE", silentMs: 800, heardSpeech: true },
      { type: "SILENCE", silentMs: 0, heardSpeech: true });    // 800 ms: kept (below the 0.9 s probe)
    expect(currentEntry(r.state)!.gapsMs).toEqual([800]);
    r = replay(r.state, { type: "SILENCE", silentMs: 1500, heardSpeech: true });
    expect(currentEntry(r.state)!.pauses).toBe(1);
    expect(lastCheck(r.effects)).toMatchObject({ final: false, reason: "pause", grace: false, seq: 1 });
    expect(phaseOf(r.state)).toBe("checking");
    // Still the same pause, and a check is in flight: nothing more is sent.
    r = replay(r.state, { type: "SILENCE", silentMs: 1800, heardSpeech: true });
    expect(lastCheck(r.effects)).toBeUndefined();
    // The reply comes back; the same pause still does not get a second interim check.
    r = replay(r.state, verdict(r.state, { state: "THINKING" }, false));
    r = replay(r.state, { type: "SILENCE", silentMs: 2000, heardSpeech: true });
    expect(lastCheck(r.effects)).toBeUndefined();
    expect(phaseOf(r.state)).toBe("paused");   // the calm waiting line (turn.js:270)
    expect(currentEntry(r.state)!.pauses).toBe(1);
    // At the patience (4 s) the final check goes, and the quiet clock restarts.
    r = replay(r.state, { type: "SILENCE", silentMs: 4000, heardSpeech: true });
    expect(types(r.effects)).toEqual(["restartQuiet", "check"]);
    expect(lastCheck(r.effects)).toMatchObject({ final: true, reason: "pause", seq: 2 });
  });

  it("Slower adds 2 s of patience (turn.js:271)", () => {
    const s = replay(load({ ...UNDER16, slower: true }), { type: "START_TURN", aiReady: true }).state;
    const r = replay(s, { type: "SILENCE", silentMs: 0, heardSpeech: true },
      { type: "SILENCE", silentMs: 1500, heardSpeech: true }, verdict({ ...s, checkSeq: 1, turnId: 1 }, { state: "THINKING" }, false),
      { type: "SILENCE", silentMs: 5000, heardSpeech: true });
    expect(r.effects.filter((e) => e.type === "check")).toHaveLength(1);
    const r2 = replay(r.state, { type: "SILENCE", silentMs: 6000, heardSpeech: true });
    expect(lastCheck(r2.effects)).toMatchObject({ final: true });
  });

  it("silence before any speech sends nothing (turn.js:272)", () => {
    const r = replay(load(), { type: "START_TURN", aiReady: true }, { type: "SILENCE", silentMs: 9000, heardSpeech: false });
    expect(lastCheck(r.effects)).toBeUndefined();
    expect(phaseOf(r.state)).toBe("paused");
  });

  it("an under-16 learner who is typing submits only with I'm done (turn.js:273)", () => {
    const r = replay(load(), { type: "START_TURN", aiReady: true }, { type: "DICTATION", hasText: true },
      { type: "SILENCE", silentMs: 9000, heardSpeech: true });
    expect(lastCheck(r.effects)).toBeUndefined();
  });

  it("with Wispr, a pause never submits by itself (turn.js:275-276, 281)", () => {
    const r = replay(load(OLDER_WISPR), { type: "START_TURN", aiReady: true },
      { type: "SILENCE", silentMs: 2000, heardSpeech: true }, { type: "SILENCE", silentMs: 9000, heardSpeech: true });
    expect(lastCheck(r.effects)).toBeUndefined();
    expect(r.state.notice).toEqual({ key: "child.finished", wispr: true });
    expect(currentEntry(r.state)!.pauses).toBe(0);
  });

  it("drops a reply from an old turn or an older check (turn.js:305-306)", () => {
    const s = listeningWithCheck();
    const oldTurn = replay(s, { type: "BREAK" }).state;
    const afterBreak = replay(oldTurn, verdict(s, { state: "ECHOLALIA", source: "parent_phrase" }));
    expect(currentEntry(afterBreak.state)!.echoes).toBe(0);
    const newer = replay(s, { type: "DONE" }).state;   // "I'm done" replaces the pause check
    expect(newer.checkSeq).toBe(2);
    const stale = replay(newer, verdict(newer, { state: "OFF_TOPIC_DRIFT" }, true, "pause", 1));
    expect(currentEntry(stale.state)!.redirects).toBe(0);
    expect(stale.state.checking).toBe(true);   // the newer check is still out (turn.js:314)
  });

  it("a failed check says why, unless it is stale (turn.js:310-311)", () => {
    const s = listeningWithCheck();
    const busy = replay(s, { type: "CHECK_FAILED", seq: s.checkSeq, turnId: s.turnId, reason: "pause", tooMany: true }).state;
    expect(busy.notice).toEqual({ key: "child.tooMany" });
    expect(busy.checking).toBe(false);
    const lost = replay(s, { type: "CHECK_FAILED", seq: s.checkSeq, turnId: s.turnId, reason: "pause", tooMany: false }).state;
    expect(lost.notice).toEqual({ key: "child.notSent" });
  });
});

describe("learnerMachine: echoes and redirects (apply, turn.js:339-360)", () => {
  it("counts an echo, frees the segment and brings the pictures back after 2 s", () => {
    const s = listeningWithCheck();
    const { state, effects } = replay(s, verdict(s, { state: "ECHOLALIA", source: "question_repeat", action: "choices" }));
    expect(currentEntry(state)!.echoes).toBe(1);
    expect(state.notice).toEqual({ key: "child.echoPictures" });
    expect(effects).toContainEqual({ type: "later", ms: 2000, event: { type: "SHOW_CHOICES", turnId: state.turnId } });
    expect(effects).toContainEqual({ type: "speak", what: { kind: "key", key: "child.echoPictures" }, reply: true, turnId: state.turnId });
    expect(state.lastVerdict).toBe("ECHOLALIA");
  });

  it("a refusal is not counted as an echo, and uses the refusal line", () => {
    const s = listeningWithCheck();
    const r = replay(s, verdict(s, { state: "ECHOLALIA", source: "refusal", action: "choices" })).state;
    expect(currentEntry(r)!.echoes).toBe(0);
    expect(r.notice).toEqual({ key: "child.refusedPictures" });
  });

  it("without pictures the echo line says so (turn.js:346-349)", () => {
    const s0 = replay(load(), { type: "NEXT" }, { type: "START_TURN", aiReady: true },
      { type: "SILENCE", silentMs: 0, heardSpeech: true }, { type: "SILENCE", silentMs: 5000, heardSpeech: true }).state;
    const r = replay(s0, verdict(s0, { state: "ECHOLALIA", source: "parent_phrase", action: "choices" })).state;
    expect(r.notice).toEqual({ key: "child.echo" });
  });

  it("an echo phrase with action break opens the break (turn.js:343)", () => {
    const s = listeningWithCheck();
    const { state, effects } = replay(s, verdict(s, { state: "ECHOLALIA", source: "parent_phrase", action: "break" }));
    expect(phaseOf(state)).toBe("break");
    expect(currentEntry(state)!.echoes).toBe(1);
    expect(effects).toContainEqual({ type: "markFirst", name: "firstBreakMs" });
    expect(types(effects)).toContain("stopListener");
  });

  it("calm: one quiet line, the break made easy to see, nothing spoken or opened by itself (B-A5)", () => {
    const s = listeningWithCheck();
    const { state, effects } = replay(s, verdict(s, { state: "ECHOLALIA", source: "refusal", action: "calm" }));
    expect(phaseOf(state)).not.toBe("break");
    expect(state.nudge).toBe(true);
    expect(state.notice).toEqual({ key: "child.calm" });
    expect(types(effects)).toContain("stopVoice");
    expect(types(effects)).not.toContain("speak");
    expect(effects.some((e) => e.type === "later")).toBe(false);            // no pictures to pick, no question put back
    expect(currentEntry(state)!.redirects).toBe(0);
    expect(currentEntry(state)!.echoes).toBe(0);
  });

  it("counts a redirect, marks the first drift and offers Keep (turn.js:352-360)", () => {
    const s = listeningWithCheck();
    const { state, effects } = replay(s, verdict(s, { state: "OFF_TOPIC_DRIFT", answer: "i like cricket", heard: "i like cricket" }));
    expect(currentEntry(state)!.redirects).toBe(1);
    expect(state.anchor && state.keep).toBe(true);
    expect(effects).toContainEqual({ type: "markFirst", name: "firstDriftMs" });
    expect(effects).toContainEqual({ type: "speak", reply: true, turnId: state.turnId,
      what: { kind: "key", key: "child.comeBack", params: { q: QUESTIONS[0].question } } });
    // Keep: the learner's own words are saved as they are (turn.js:501).
    const kept = replay(state, { type: "KEEP" }).state;
    expect(currentEntry(kept)).toMatchObject({ answer: "i like cricket", how: "voice", redirects: 1 });
    expect(phaseOf(kept)).toBe("captured");
  });

  it("redirects accumulate across a question", () => {
    let s = listeningWithCheck();
    s = replay(s, verdict(s, { state: "OFF_TOPIC_DRIFT" })).state;
    s = replay(s, { type: "SILENCE", silentMs: 0, heardSpeech: true }, { type: "SILENCE", silentMs: 5000, heardSpeech: true }).state;
    s = replay(s, verdict(s, { state: "OFF_TOPIC_DRIFT" })).state;
    expect(currentEntry(s)!.redirects).toBe(2);
  });
});

describe("learnerMachine: other verdicts (apply, turn.js:361-384)", () => {
  it("undo clears the words and the earlier answer", () => {
    const s = listeningWithCheck();
    const { state, effects } = replay({ ...s, previousAnswer: "old" }, verdict(s, { state: "THINKING", source: "undo" }));
    expect(state.previousAnswer).toBe("");
    expect(types(effects)).toContain("clearDictation");
    expect(state.notice).toEqual({ key: "child.cleared" });
  });

  it("moving to another question never carries the typed words with it", () => {
    for (const move of ["NEXT", "BACK"] as const) {
      const from = move === "NEXT" ? load() : replay(load(), { type: "NEXT" }).state;
      const typed = replay(from, { type: "DICTATION", hasText: true }).state;
      const { state, effects } = replay(typed, { type: move });
      expect(state.index, move).not.toBe(typed.index);
      expect(state.typed, move).toBe(false);
      expect(types(effects), move).toEqual(expect.arrayContaining(["clearDictation", "clearPaste"]));
    }
  });

  it("repeat reads the question again, not as a reply", () => {
    const s = listeningWithCheck();
    const { effects } = replay(s, verdict(s, { state: "THINKING", source: "repeat" }));
    expect(effects).toContainEqual({ type: "speak", what: { kind: "question" }, reply: false, turnId: s.turnId });
  });

  it("dangling gives one grace window to the next check", () => {
    const s = listeningWithCheck();
    let r = replay(s, verdict(s, { state: "THINKING", source: "dangling" }));
    expect(r.state.notice).toEqual({ key: "child.keepTalking" });
    r = replay(r.state, { type: "SILENCE", silentMs: 0, heardSpeech: true }, { type: "SILENCE", silentMs: 5000, heardSpeech: true });
    expect(lastCheck(r.effects)).toMatchObject({ grace: true });
  });

  it("ack, stumble and an empty I'm done each get their line", () => {
    const s = listeningWithCheck();
    expect(replay(s, verdict(s, { state: "THINKING", source: "ack" })).state.notice).toEqual({ key: "child.ownWords" });
    expect(replay(s, verdict(s, { state: "THINKING", source: "stumble" })).state.notice).toEqual({ key: "child.keepTalking" });
    expect(replay(s, verdict(s, { state: "THINKING" }, true, "done")).state.notice).toEqual({ key: "child.noWords" });
  });

  it("an interim ANSWER_REACHED does not capture (turn.js:375)", () => {
    const s = listeningWithCheck();
    const r = replay(s, verdict(s, { state: "ANSWER_REACHED", answer: "to make food" }, false)).state;
    expect(currentEntry(r)!.answer).toBe("");
    expect(r.listening).toBe(true);
    expect(phaseOf(r)).toBe("paused");   // the waiting line computed before the check stays (turn.js:270)
  });
});

describe("learnerMachine: capture and the saved shape (capture, turn.js:403-423)", () => {
  it("saves exactly the turn.js fields, and never the server's rubric hits", () => {
    const s = listeningWithCheck();
    const { state, effects } = replay(s, verdict(s, {
      state: "ANSWER_REACHED", source: "rubric", answer: "plants make food with sunlight", heard: "plants make food with sun light",
      heard_by: "whisper", cleaned: "plants make food with sunlight", prompted: true, fillers_heard: 2, self_corrections: 1,
      diff: [{ op: "replace", heard: "sun light", cleaned: "sunlight", chosen: "sunlight" }],
      hits: ["SECRET-RUBRIC-PHRASE"],
    }));
    expect(currentEntry(state)).toEqual({
      ...freshEntry(QUESTIONS[0]), answer: "plants make food with sunlight", how: "voice",
      heard: "plants make food with sun light", cleaned: "plants make food with sunlight", heardBy: "whisper",
      diff: [{ op: "replace", heard: "sun light", cleaned: "sunlight", chosen: "sunlight" }], prompted: true,
      fillers: 2, selfCorrections: 1,
    });
    expect(JSON.stringify(state)).not.toContain("SECRET-RUBRIC-PHRASE");
    expect(phaseOf(state)).toBe("captured");
    expect(types(effects)).toEqual(expect.arrayContaining(["stopListener", "saveSession", "saveOnline"]));
    // S-A: "captured", never "correct"; 300 ms after the microphone closes (Mute is applied by the page).
    expect(effects).toContainEqual({ type: "speak", what: { kind: "key", key: "child.capturedSpoken" }, reply: true,
      turnId: state.turnId, delayMs: 300 });
  });

  it("the keys match the session shape used by tests/e2e/i18n_agent.mjs (plus gapsMs)", () => {
    const e2eKeys = ["question", "subject", "answer", "how", "heard", "cleaned", "heardBy", "diff", "pauses", "echoes",
      "redirects", "helps", "rung", "fillers", "selfCorrections", "prompted"];
    const s = listeningWithCheck();
    const r = replay(s, verdict(s, { state: "ANSWER_REACHED", answer: "x" })).state;
    expect(Object.keys(currentEntry(r)!).sort()).toEqual([...e2eKeys, "gapsMs"].sort());
  });

  it("nothing heard and no Wispr counts as typed (turn.js:401)", () => {
    const s = listeningWithCheck();
    const r = replay(s, verdict(s, { state: "ANSWER_REACHED", answer: "typed words", heard: "" })).state;
    expect(currentEntry(r)!.how).toBe("typed");
  });

  it("a tap answers with the picture label and no result fields (turn.js:96)", () => {
    const r = replay(load(), { type: "TAP", label: "leaf" }).state;
    expect(currentEntry(r)).toEqual({ ...freshEntry(QUESTIONS[0]), answer: "leaf", how: "tap" });
  });

  it("Say more joins the earlier answer to the new words (turn.js:405, 508)", () => {
    let s = replay(load(), { type: "TAP", label: "leaf" }, { type: "MORE", aiReady: true },
      { type: "SILENCE", silentMs: 0, heardSpeech: true }, { type: "SILENCE", silentMs: 5000, heardSpeech: true }).state;
    expect(phaseOf(s)).toBe("checking");
    s = replay(s, verdict(s, { state: "ANSWER_REACHED", answer: "needs sunlight", heard: "needs sunlight", fillers_heard: 1 })).state;
    expect(currentEntry(s)).toMatchObject({ answer: "leaf needs sunlight", how: "voice", fillers: 1 });
  });

  it("Try again clears the answer and reads the question (turn.js:502)", () => {
    const { state, effects } = replay(load(), { type: "TAP", label: "leaf" }, { type: "AGAIN" });
    expect(currentEntry(state)!.answer).toBe("");
    expect(phaseOf(state)).toBe("idle");
    expect(effects.filter((e) => e.type === "speak").pop()).toEqual({ type: "speak", what: { kind: "question" }, reply: false, turnId: state.turnId });
  });
});

describe("learnerMachine: I'm done and paste (turn.js:33-40, 447-465)", () => {
  it("an under-16 paste is refused and never checked", () => {
    const r = replay(load(), { type: "START_TURN", aiReady: true }, { type: "PASTE" });
    expect(r.state.notice).toEqual({ key: "child.wisprOff" });
    expect(lastCheck(r.effects)).toBeUndefined();
  });

  it("a 16+ paste turns Wispr on for good and checks at once", () => {
    const r = replay(load({ ...UNDER16, thirdParty: true }), { type: "START_TURN", aiReady: true }, { type: "PASTE" });
    expect(r.state.config.wispr).toBe(true);
    expect(r.effects).toContainEqual({ type: "saveSettings", patch: { wispr: true } });
    expect(lastCheck(r.effects)).toMatchObject({ final: true, reason: "paste" });
  });

  it("with Wispr and nothing pasted, I'm done asks once more, then offers send-without after 4 s", () => {
    const r = replay(load(OLDER_WISPR), { type: "START_TURN", aiReady: true }, { type: "DONE" });
    expect(r.state.notice).toEqual({ key: "child.onceMore", wispr: true });
    expect(r.effects).toContainEqual({ type: "later", ms: 4000, event: { type: "SHOW_WITHOUT", turnId: r.state.turnId } });
    const shown = replay(r.state, { type: "SHOW_WITHOUT", turnId: r.state.turnId }).state;
    expect(shown.without).toBe(true);
    const sent = replay(shown, { type: "WITHOUT" });
    expect(sent.state.without).toBe(false);
    expect(lastCheck(sent.effects)).toMatchObject({ final: true, reason: "done", grace: true });
  });

  it("sends only one I'm done per turn while it is in flight", () => {
    const r = replay(load(), { type: "START_TURN", aiReady: true }, { type: "DONE" }, { type: "DONE" });
    expect(r.effects.filter((e) => e.type === "check")).toHaveLength(1);
    const back = replay(r.state, verdict(r.state, { state: "THINKING" }, true, "done"));
    expect(back.state.sendingFor).toBe(-1);
    expect(replay(back.state, { type: "DONE" }).effects.filter((e) => e.type === "check")).toHaveLength(1);
  });

  it("I'm done does nothing with no microphone and no typed words", () => {
    const s = load();
    expect(learnerReducer(s, { type: "DONE" })).toBe(s);
  });
});

describe("learnerMachine: break, resume and reminders (turn.js:437-445, 511, 548-561)", () => {
  it("a break ends the turn; resume re-renders and focuses Start", () => {
    const s = listeningWithCheck();
    const b = replay(s, { type: "BREAK" });
    expect(phaseOf(b.state)).toBe("break");
    expect(b.state.listening).toBe(false);
    expect(b.state.turnId).toBe(s.turnId + 1);
    expect(types(b.effects)).toEqual(["stopListener", "clearPaste", "markFirst", "focus", "speak"]);
    expect(b.state.checking).toBe(true);   // the old check is still out, as in turn.js, but not shown
    const back = replay(b.state, { type: "RESUME" });
    expect(phaseOf(back.state)).toBe("idle");
    expect(back.effects).toContainEqual({ type: "speak", what: { kind: "question" }, reply: false, turnId: back.state.turnId });
    expect(back.effects.at(-1)).toEqual({ type: "focus", target: "start" });
  });

  it("resuming on an answered card keeps the answer (turn.js:148)", () => {
    const s = replay(load(), { type: "TAP", label: "leaf" }, { type: "BREAK" }, { type: "RESUME" }).state;
    expect(phaseOf(s)).toBe("captured");
  });

  it("a due reminder waits while the learner answers, then nudges once", () => {
    const s = replay(load(), { type: "START_TURN", aiReady: true }).state;
    const wait = replay(s, { type: "BREAK_REMINDER_DUE" });
    expect(wait.effects).toEqual([{ type: "later", ms: 5000, event: { type: "BREAK_REMINDER_DUE" } }]);
    const idle = replay(load(), { type: "BREAK_REMINDER_DUE" });
    expect(idle.state.nudge).toBe(true);
    expect(idle.state.notice).toEqual({ key: "child.breakOffer" });
    expect(types(idle.effects)).toEqual(["setReminded", "speak"]);
    // Taking the break clears the nudge (turn.js:441).
    expect(replay(idle.state, { type: "BREAK" }).state.nudge).toBe(false);
  });

  it("a reminder during a break is dropped (turn.js:554)", () => {
    const s = replay(load(), { type: "BREAK" }).state;
    expect(learnerReducer(s, { type: "BREAK_REMINDER_DUE" })).toBe(s);
  });
});

describe("learnerMachine: moving between questions (go, turn.js:425-435)", () => {
  it("Back at the first question stays there; Next past the last goes to the sheet", () => {
    expect(replay(load(), { type: "BACK" }).state.index).toBe(0);
    const r = replay(load(), { type: "NEXT" }, { type: "NEXT" });
    expect(phaseOf(r.state)).toBe("finished");
    expect(r.effects.at(-1)).toEqual({ type: "navigate", to: "/sheet" });
  });

  it("Next creates the next entry and drops the earlier answer being built", () => {
    const s = replay(load(), { type: "TAP", label: "leaf" }, { type: "MORE", aiReady: true }, { type: "NEXT" }).state;
    expect(s.previousAnswer).toBe("");
    expect(s.log).toHaveLength(2);
    expect(s.choices).toBe("none");   // the second card has no pictures
  });
});

describe("learnerMachine: turn ending (S-A, 10 Dec: early close on a finished answer)", () => {
  const reached = { state: "ANSWER_REACHED" as const, source: "rubric", answer: "plants make food with sunlight",
    heard: "plants make food with sunlight", clause_complete: true };

  /** Speech, then a pause long enough for the 0.9 s probe; the probe's check is in flight. */
  function probed(config: LearnerConfig = UNDER16) {
    const r = replay(load(config), { type: "START_TURN", aiReady: true },
      { type: "SILENCE", silentMs: 0, heardSpeech: true }, { type: "SILENCE", silentMs: 900, heardSpeech: true });
    expect(lastCheck(r.effects)).toMatchObject({ final: false, reason: "pause" });
    expect(currentEntry(r.state)!.pauses).toBe(0);   // the pause count still waits for 1.5 s
    return r.state;
  }

  it("the probe goes at 0.9 s of silence; the pause is counted at 1.5 s", () => {
    const s = probed();
    const r = replay(s, verdict(s, { state: "THINKING" }, false), { type: "SILENCE", silentMs: 1500, heardSpeech: true });
    expect(currentEntry(r.state)!.pauses).toBe(1);
    expect(lastCheck(r.effects)).toBeUndefined();
  });

  it("review T1: an early probe's echo reply waits for 1.5 s of silence before it is acted on", () => {
    const s = probed();
    const echo = { state: "ECHOLALIA" as const, source: "question_repeat", action: "choices" };
    let r = replay(s, verdict(s, echo, false));
    expect(currentEntry(r.state)!.echoes).toBe(0);           // 0.9 s: nothing said to the learner yet
    expect(r.state.notice).not.toEqual({ key: "child.echoPictures" });
    expect(types(r.effects)).not.toContain("speak");
    r = replay(r.state, { type: "SILENCE", silentMs: 1500, heardSpeech: true });
    expect(currentEntry(r.state)!.echoes).toBe(1);           // 1.5 s, as turn.js: now it is
    expect(r.state.notice).toEqual({ key: "child.echoPictures" });
    expect(lastCheck(r.effects)).toBeUndefined();            // no second request
  });

  it("review T1: speech that resumes drops a held probe reply", () => {
    const s = probed();
    const r = replay(s, verdict(s, { state: "OFF_TOPIC_DRIFT" }, false),
      { type: "SILENCE", silentMs: 0, heardSpeech: true }, { type: "SILENCE", silentMs: 1400, heardSpeech: true });
    expect(r.state.heldProbe).toBeNull();
    expect(r.state.anchor).toBe(false);
    expect(currentEntry(r.state)!.redirects ?? 0).toBe(0);
  });

  it("a finished answer closes at 1.8 s of silence, without a second request", () => {
    const s = probed();
    let r = replay(s, verdict(s, reached, false), { type: "SILENCE", silentMs: 1700, heardSpeech: true });
    expect(phaseOf(r.state)).not.toBe("captured");
    r = replay(r.state, { type: "SILENCE", silentMs: 1800, heardSpeech: true });
    expect(phaseOf(r.state)).toBe("captured");
    expect(currentEntry(r.state)!.answer).toBe("plants make food with sunlight");
    expect(currentEntry(r.state)!.how).toBe("voice");
    expect(lastCheck(r.effects)).toBeUndefined();
    expect(types(r.effects)).toEqual(expect.arrayContaining(["stopListener", "saveSession", "saveOnline", "speak"]));
  });

  it("measures from the end of speech: a slow reply closes at once (remaining = max(0, target - elapsed))", () => {
    const s = replay(probed(), { type: "SILENCE", silentMs: 2400, heardSpeech: true }).state;
    expect(phaseOf(s)).toBe("checking");
    const r = replay(s, verdict(s, reached, false));
    expect(phaseOf(r.state)).toBe("captured");
  });

  it("Slower moves the early close to 2.5 s", () => {
    const s = probed({ ...UNDER16, slower: true });
    let r = replay(s, verdict(s, reached, false), { type: "SILENCE", silentMs: 2400, heardSpeech: true });
    expect(phaseOf(r.state)).not.toBe("captured");
    r = replay(r.state, { type: "SILENCE", silentMs: 2500, heardSpeech: true });
    expect(phaseOf(r.state)).toBe("captured");
  });

  it("speech that resumes cancels the early close; the turn stays open", () => {
    const s = probed();
    const r = replay(s, verdict(s, reached, false), { type: "SILENCE", silentMs: 1200, heardSpeech: true },
      { type: "SILENCE", silentMs: 0, heardSpeech: true }, { type: "SILENCE", silentMs: 300, heardSpeech: true });
    expect(r.state.earlyClose).toBeNull();
    const later = replay(r.state, { type: "SILENCE", silentMs: 800, heardSpeech: true });
    expect(phaseOf(later.state)).not.toBe("captured");
  });

  it("a probe answered after speech resumed never arms the close (a stale pause)", () => {
    const s = replay(probed(), { type: "SILENCE", silentMs: 0, heardSpeech: true }).state;
    const r = replay(s, verdict(s, reached, false), { type: "SILENCE", silentMs: 2000, heardSpeech: true });
    expect(phaseOf(r.state)).not.toBe("captured");
  });

  it("an unfinished clause keeps the full patience (mid-sentence pause, Hindi before the verb)", () => {
    const s = probed();
    let r = replay(s, verdict(s, { ...reached, clause_complete: false }, false),
      { type: "SILENCE", silentMs: 3000, heardSpeech: true });
    expect(phaseOf(r.state)).not.toBe("captured");
    r = replay(r.state, { type: "SILENCE", silentMs: 4000, heardSpeech: true });
    expect(lastCheck(r.effects)).toMatchObject({ final: true, reason: "pause" });
  });

  it("an older server without clause_complete never closes early", () => {
    const s = probed();
    const { clause_complete: _, ...old } = reached;
    const r = replay(s, verdict(s, old, false), { type: "SILENCE", silentMs: 3000, heardSpeech: true });
    expect(phaseOf(r.state)).not.toBe("captured");
  });

  it("THINKING with a complete clause is not an answer: no early close", () => {
    const s = probed();
    const r = replay(s, verdict(s, { state: "THINKING", clause_complete: true }, false),
      { type: "SILENCE", silentMs: 3000, heardSpeech: true });
    expect(phaseOf(r.state)).not.toBe("captured");
  });

  it("never with Wispr (no probe at all) and never while an under-16 learner types", () => {
    const w = replay(load(OLDER_WISPR), { type: "START_TURN", aiReady: true },
      { type: "SILENCE", silentMs: 0, heardSpeech: true }, { type: "SILENCE", silentMs: 2000, heardSpeech: true });
    expect(lastCheck(w.effects)).toBeUndefined();
    const s = replay(probed(), { type: "DICTATION", hasText: true }).state;
    const r = replay(s, verdict(s, reached, false), { type: "SILENCE", silentMs: 3000, heardSpeech: true });
    expect(phaseOf(r.state)).not.toBe("captured");
  });

  it("option 5: a Hindi answer phrase closes later, at 2.4 s", () => {
    const s = probed();
    const phrase = { ...reached, clause_complete: false, clause_phrase: true };
    let r = replay(s, verdict(s, phrase, false), { type: "SILENCE", silentMs: 2300, heardSpeech: true });
    expect(phaseOf(r.state)).not.toBe("captured");
    r = replay(r.state, { type: "SILENCE", silentMs: 2400, heardSpeech: true });
    expect(phaseOf(r.state)).toBe("captured");
    expect(lastCheck(r.effects)).toBeUndefined();   // no second request
  });

  it("option 5: Slower moves the phrase close to 3.0 s", () => {
    const s = probed({ ...UNDER16, slower: true });
    const phrase = { ...reached, clause_complete: false, clause_phrase: true };
    let r = replay(s, verdict(s, phrase, false), { type: "SILENCE", silentMs: 2900, heardSpeech: true });
    expect(phaseOf(r.state)).not.toBe("captured");
    r = replay(r.state, { type: "SILENCE", silentMs: 3000, heardSpeech: true });
    expect(phaseOf(r.state)).toBe("captured");
  });

  it("option 5: a phrase that is not an answer never closes; speech cancels an armed phrase", () => {
    const s = probed();
    const r = replay(s, verdict(s, { state: "THINKING", clause_phrase: true }, false),
      { type: "SILENCE", silentMs: 3000, heardSpeech: true });
    expect(phaseOf(r.state)).not.toBe("captured");
    const armed = replay(s, verdict(s, { ...reached, clause_complete: false, clause_phrase: true }, false),
      { type: "SILENCE", silentMs: 0, heardSpeech: true }, { type: "SILENCE", silentMs: 2400, heardSpeech: true });
    expect(phaseOf(armed.state)).not.toBe("captured");
  });

  it("Next or a break while armed drops the early close", () => {
    const s = probed();
    const armed = replay(s, verdict(s, reached, false)).state;
    expect(armed.earlyClose).not.toBeNull();
    expect(replay(armed, { type: "BREAK" }).state.earlyClose).toBeNull();
    expect(replay(armed, { type: "NEXT" }).state.earlyClose).toBeNull();
  });
});

describe("focus after an answer is captured", () => {
  it("asks for focus on Next question, so a keyboard learner is not dropped onto the page", () => {
    const s = load();
    const { effects } = replay(s, { type: "TAP", label: "To make food" });
    expect(effects).toContainEqual({ type: "focus", target: "next" });
  });
});
