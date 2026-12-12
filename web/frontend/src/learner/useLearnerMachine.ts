// React wrapper for learnerReducer. It runs the storage effects itself (ek.session,
// ek.sessionMeta) in the shapes turn.js writes, schedules the timed events, and hands every
// other effect (speak, listen, post a check, navigate, focus) to `onEffect`.
//
// The state lives in a ref and the reducer runs synchronously inside dispatch, so the effects
// of every event are run exactly once and in order, even when React batches renders.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  initialLearnerState,
  learnerReducer,
  phaseOf,
  type Effect,
  type LearnerConfig,
  type LearnerEvent,
  type LearnerPhase,
  type LearnerState,
  type QuestionInfo,
} from "./machine";
import {
  markFirst,
  readSession,
  readSessionMeta,
  reminderDelay,
  setReminded,
  writeSession,
  type KeyValueStorage,
} from "./sessionStore";

export interface UseLearnerMachineOptions {
  questions: QuestionInfo[];
  config: LearnerConfig;
  /** settings.breakAfter in minutes; 0 or missing means no reminder (turn.js:549). */
  breakAfter?: number;
  /** Defaults to window.localStorage. Pass null to keep nothing. */
  storage?: KeyValueStorage | null;
  now?: () => number;
  /** Runs every effect the hook does not run itself. */
  /** `index` is the question the machine is on AFTER this event: React has not re-rendered yet, so the page cannot read it from its own state. */
  onEffect?: (effect: Effect, dispatch: (event: LearnerEvent) => void, index: number) => void;
  /** ek.settings belongs to src/lib/storage.ts; the page passes its saver here. */
  saveSettings?: (patch: { wispr: true }) => void;
}

export interface LearnerMachine {
  state: LearnerState;
  phase: LearnerPhase;
  dispatch: (event: LearnerEvent) => void;
}

export function useLearnerMachine(options: UseLearnerMachineOptions): LearnerMachine {
  const opts = useRef(options);
  opts.current = options;
  const stateRef = useRef<LearnerState>(initialLearnerState(options.config));
  const [, setVersion] = useState(0);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());

  const storageArg = () => opts.current.storage;   // undefined means localStorage
  const now = () => (opts.current.now ?? Date.now)();

  const dispatchRef = useRef<(event: LearnerEvent) => void>(() => {});

  const later = useCallback((ms: number, event: LearnerEvent) => {
    const timer = setTimeout(() => {
      timers.current.delete(timer);
      dispatchRef.current(event);
    }, ms);
    timers.current.add(timer);
  }, []);

  const dispatch = useCallback((event: LearnerEvent) => {
    const before = stateRef.current;
    const next = learnerReducer(before, event);
    if (next === before) return;
    stateRef.current = next;
    for (const effect of next.effects) {
      switch (effect.type) {
        case "saveSession": writeSession(next.log, storageArg()); break;
        case "markFirst": markFirst(effect.name, storageArg(), now); break;
        case "setReminded": setReminded(storageArg(), now); break;
        case "later": later(effect.ms, effect.event); break;
        case "saveSettings": opts.current.saveSettings?.(effect.patch); break;
        default: opts.current.onEffect?.(effect, dispatchRef.current, next.index);
      }
    }
    setVersion((v) => v + 1);
  }, [later]);
  dispatchRef.current = dispatch;

  // Load (or reload when the deck changes): begin() in turn.js:563-591.
  const deckKey = options.questions.map((q) => `${q.approved ? 1 : 0}${q.question}`).join("\n");
  useEffect(() => {
    const o = opts.current;
    dispatch({ type: "LOAD", questions: o.questions, saved: readSession(storageArg()), config: o.config });
    if (stateRef.current.blocked) return;
    // remindBreak (turn.js:548-561): once per session, scheduled from the session's start.
    const meta = readSessionMeta(storageArg(), now);
    const wait = reminderDelay(o.breakAfter ?? 0, meta, now());
    if (wait !== null) later(wait, { type: "BREAK_REMINDER_DUE" });
  }, [deckKey, dispatch, later]);

  const { thirdParty, wispr, patience, slower, consented, browserVoice } = options.config;
  useEffect(() => {
    dispatch({ type: "SET_CONFIG", patch: { thirdParty, wispr, patience, slower, consented, browserVoice } });
  }, [dispatch, thirdParty, wispr, patience, slower, consented, browserVoice]);

  useEffect(() => {
    const live = timers.current;
    return () => { live.forEach(clearTimeout); live.clear(); };
  }, []);

  const state = stateRef.current;
  const phase = useMemo(() => phaseOf(state), [state]);
  return { state, phase, dispatch };
}
