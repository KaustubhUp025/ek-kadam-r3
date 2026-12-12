import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Effect, LearnerConfig, QuestionInfo } from "./machine";
import { markFirst, readSessionMeta, type KeyValueStorage } from "./sessionStore";
import { useLearnerMachine } from "./useLearnerMachine";

class MemoryStorage implements KeyValueStorage {
  data = new Map<string, string>();
  getItem(k: string) { return this.data.get(k) ?? null; }
  setItem(k: string, v: string) { this.data.set(k, v); }
  removeItem(k: string) { this.data.delete(k); }
}

const QUESTIONS: QuestionInfo[] = [
  { question: "Why do plants need sunlight?", subject: "EVS", pictures: true, narrowChoices: false, approved: true },
  { question: "How can we save water?", subject: "EVS", pictures: false, narrowChoices: false, approved: true },
];
const CONFIG: LearnerConfig = { thirdParty: false, wispr: false, patience: 4, slower: false, consented: true, browserVoice: false };
const START = Date.parse("2026-12-09T10:00:00Z");

describe("useLearnerMachine: storage shared with r3/ui", () => {
  let storage: MemoryStorage;
  beforeEach(() => {
    storage = new MemoryStorage();
    vi.useFakeTimers();
    vi.setSystemTime(START);
  });
  afterEach(() => vi.useRealTimers());

  it("reads ek.session as turn.js wrote it and writes it back in the same shape", () => {
    // Exactly the entry shape seeded by tests/e2e/i18n_agent.mjs.
    const seeded = [{ question: QUESTIONS[0].question, subject: "EVS", answer: "plants need sunlight to make food",
      how: "voice", heard: "", cleaned: "", heardBy: "", diff: [], pauses: 1, echoes: 0, redirects: 0, helps: 0, rung: 0,
      fillers: 0, selfCorrections: 0, prompted: false }];
    storage.setItem("ek.session", JSON.stringify(seeded));
    const { result } = renderHook(() => useLearnerMachine({ questions: QUESTIONS, config: CONFIG, storage }));
    expect(result.current.state.index).toBe(1);
    act(() => result.current.dispatch({ type: "CLUE" }));
    const saved = JSON.parse(storage.getItem("ek.session")!);
    expect(saved[0]).toEqual(seeded[0]);
    expect(saved[1]).toEqual({ question: QUESTIONS[1].question, subject: "EVS", answer: "", how: "", heard: "", cleaned: "",
      heardBy: "", diff: [], pauses: 0, echoes: 0, redirects: 0, helps: 1, rung: 1, fillers: 0, selfCorrections: 0, gapsMs: [] });
  });

  it("creates ek.sessionMeta like account.js and marks the first break once", () => {
    const { result } = renderHook(() => useLearnerMachine({ questions: QUESTIONS, config: CONFIG, storage }));
    const meta = JSON.parse(storage.getItem("ek.sessionMeta")!);
    expect(Object.keys(meta).sort()).toEqual(["firstBreakMs", "firstDriftMs", "id", "startedAt"]);
    expect(meta.startedAt).toBe(new Date(START).toISOString());
    vi.setSystemTime(START + 90_000);
    act(() => result.current.dispatch({ type: "BREAK" }));
    act(() => result.current.dispatch({ type: "RESUME" }));
    vi.setSystemTime(START + 200_000);
    act(() => result.current.dispatch({ type: "BREAK" }));
    expect(JSON.parse(storage.getItem("ek.sessionMeta")!)).toMatchObject({ id: meta.id, firstBreakMs: 90_000, firstDriftMs: null });
  });

  it("hands non-storage effects to onEffect, and runs timed events itself", () => {
    const seen: Effect[] = [];
    const { result } = renderHook(() => useLearnerMachine({ questions: QUESTIONS, config: CONFIG, storage,
      onEffect: (e) => seen.push(e) }));
    expect(seen).toContainEqual({ type: "speak", what: { kind: "question" }, reply: false, turnId: 0 });
    act(() => result.current.dispatch({ type: "BREAK_REMINDER_DUE" }));
    expect(result.current.state.nudge).toBe(true);
    expect(JSON.parse(storage.getItem("ek.sessionMeta")!).reminded).toBe(true);
  });

  it("tells onEffect the question the machine is on NOW: after Next the speak effect is for question 2", () => {
    const seen: { effect: Effect; index: number }[] = [];
    const { result } = renderHook(() => useLearnerMachine({ questions: QUESTIONS, config: CONFIG, storage,
      onEffect: (effect, _dispatch, index) => seen.push({ effect, index }) }));
    expect(seen.find((s) => s.effect.type === "speak")?.index).toBe(0);
    seen.length = 0;
    act(() => result.current.dispatch({ type: "NEXT" }));
    expect(seen.find((s) => s.effect.type === "speak")?.index).toBe(1);
  });

  it("schedules the break reminder from the session start (turn.js:548-561)", () => {
    const { result } = renderHook(() => useLearnerMachine({ questions: QUESTIONS, config: CONFIG, storage, breakAfter: 10 }));
    act(() => { vi.advanceTimersByTime(10 * 60_000 - 1); });
    expect(result.current.state.nudge).toBe(false);
    act(() => { vi.advanceTimersByTime(1); });
    expect(result.current.state.nudge).toBe(true);
    expect(result.current.state.notice).toEqual({ key: "child.breakOffer" });
  });

  it("does not schedule a reminder that was already given", () => {
    readSessionMeta(storage);
    storage.setItem("ek.sessionMeta", JSON.stringify({ ...JSON.parse(storage.getItem("ek.sessionMeta")!), reminded: true }));
    const { result } = renderHook(() => useLearnerMachine({ questions: QUESTIONS, config: CONFIG, storage, breakAfter: 1 }));
    act(() => { vi.advanceTimersByTime(5 * 60_000); });
    expect(result.current.state.nudge).toBe(false);
  });

  it("markFirst keeps the first value (account.js:32-37)", () => {
    readSessionMeta(storage, () => START);
    markFirst("firstDriftMs", storage, () => START + 5000);
    markFirst("firstDriftMs", storage, () => START + 9000);
    expect(readSessionMeta(storage).firstDriftMs).toBe(5000);
  });
});
