import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COMMAND_PAUSE_MS, useVoiceCommands } from "./useVoiceCommands";
import { commandIn, insertedText, matchCommand } from "./voiceCommands";

describe("matchCommand", () => {
  it("takes the phrases as Wispr writes them, English, Hinglish and Hindi", () => {
    expect(matchCommand("Give me a clue.")).toEqual({ kind: "clue" });
    expect(matchCommand("  Hint do ")).toEqual({ kind: "clue" });
    expect(matchCommand("Please read that again")).toEqual({ kind: "read" });
    expect(matchCommand("फिर से पढ़िए।")).toEqual({ kind: "read" });
    expect(matchCommand("Save partial!")).toEqual({ kind: "partial" });
    expect(matchCommand("Next link")).toEqual({ kind: "next" });
    expect(matchCommand("Ask a doubt about the repo rate.")).toEqual({ kind: "doubt", question: "the repo rate" });
    expect(matchCommand("I have a doubt")).toEqual({ kind: "doubt", question: "" });
  });

  it("leaves anything that could be an answer alone", () => {
    for (const said of ["clue", "next", "read", "The next step is that lenders pay more", "give me a clue about why rates rise",
      "banks save partial amounts", "hint", "I have a doubt that rates fall", ""]) expect(matchCommand(said), said).toBeNull();
  });
});

describe("insertedText and commandIn", () => {
  it("finds the block one dictation added, wherever it went", () => {
    expect(insertedText("lenders pay ", "lenders pay give me a clue")).toBe("give me a clue");
    expect(insertedText("", "Next link.")).toBe("Next link.");
    expect(insertedText("abc", "ab")).toBe("");
  });

  it("does not take letters typed one at a time; a dictation that skipped the space still counts", () => {
    expect(commandIn("give me a clu", "give me a clue")).toBeNull();
    expect(commandIn("lenders pay", "lenders payGive me a clue.")?.command).toEqual({ kind: "clue" });
    expect(commandIn("lenders pay more.", "lenders pay more. Give me a clue.")?.command).toEqual({ kind: "clue" });
  });
});

describe("useVoiceCommands", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const setup = (enabled = true) => {
    const run = vi.fn();
    const hook = renderHook(() => useVoiceCommands(enabled, run));
    const type = (before: string, after: string) => act(() => hook.result.current.onChange(before, after));
    const wait = (ms = COMMAND_PAUSE_MS) => act(() => { vi.advanceTimersByTime(ms); });
    return { run, hook, type, wait };
  };

  it("runs once after the pause, keeping the words that were there before", () => {
    const { run, type, wait, hook } = setup();
    type("lenders pay", "lenders pay give me a clue");
    wait(COMMAND_PAUSE_MS - 1);
    expect(run).not.toHaveBeenCalled();
    wait(1);
    expect(run).toHaveBeenCalledOnce();
    expect(run.mock.calls[0][0].before).toBe("lenders pay");
    expect(hook.result.current.heard?.words).toBe("give me a clue");
  });

  it("a full stop added afterwards keeps the command; any other typing drops it", () => {
    const { run, type, wait } = setup();
    type("", "next link");
    type("next link", "next link.");
    wait();
    expect(run).toHaveBeenCalledOnce();
    type("", "give me a clue");
    type("give me a clue", "give me a clue about");
    wait();
    expect(run).toHaveBeenCalledOnce();
  });

  it("does nothing when switched off", () => {
    const { run, type, wait } = setup(false);
    type("", "give me a clue");
    wait();
    expect(run).not.toHaveBeenCalled();
  });
});
