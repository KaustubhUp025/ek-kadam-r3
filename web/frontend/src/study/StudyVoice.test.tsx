// 16+ voice commands on the link screen: what runs by itself, what waits for a tap, what is left alone.
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Shell } from "../App";
import { ShellProvider } from "../shell/ShellContext";
import { COMMAND_PAUSE_MS } from "./useVoiceCommands";

const box = (c: HTMLElement) => c.querySelector<HTMLTextAreaElement>("#linkWords")!;
const button = (c: HTMLElement, name: string) => [...c.querySelectorAll("button")].find((b) => b.textContent === name)!;
const rungs = (c: HTMLElement) => c.querySelectorAll(".clue-list > *").length;

describe("voice commands (16+)", () => {
  beforeEach(() => { localStorage.clear(); vi.useFakeTimers(); window.history.replaceState(null, "", "/study?sheet=rbi-repo&view=work"); });
  afterEach(() => { cleanup(); vi.useRealTimers(); });
  const open = async () => {
    const { container: c } = render(<ShellProvider page="study"><Shell page="study" /></ShellProvider>);
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    const say = async (value: string) => {
      fireEvent.change(box(c), { target: { value } });
      await act(async () => { await vi.advanceTimersByTimeAsync(COMMAND_PAUSE_MS); });
    };
    return { c, say };
  };

  it("a dictated 'give me a clue' opens one clue and leaves the answer words as they were", async () => {
    const { c, say } = await open();
    await say("Lenders pay");
    const before = rungs(c);
    await say("Lenders pay give me a clue");
    expect(rungs(c)).toBe(before + 1);
    expect(box(c).value).toBe("Lenders pay");
    expect(c.querySelector(".voice-heard")!.textContent).toContain("give me a clue");
    fireEvent.click(button(c, "Put these words in my answer"));
    expect(box(c).value).toBe("Lenders pay give me a clue");
  });

  it("save partial waits for a tap", async () => {
    const { c, say } = await open();
    await say("Lenders pay");
    const prompt = c.querySelector("#linkPrompt")!.textContent;
    await say("Lenders pay save partial");
    expect(c.querySelector("#linkPrompt")!.textContent).toBe(prompt);
    await act(async () => { fireEvent.click(button(c, "Yes, save it as partial")); await vi.advanceTimersByTimeAsync(50); });
    expect(c.querySelector("#linkPrompt")!.textContent).not.toBe(prompt);
  });

  it("next link does not move on before the answer is checked", async () => {
    const { c, say } = await open();
    const prompt = c.querySelector("#linkPrompt")!.textContent;
    await say("next link");
    expect(c.querySelector("#linkPrompt")!.textContent).toBe(prompt);
    expect(c.querySelector(".voice-heard")!.textContent).toContain("Check your answer first");
    expect(button(c, "Yes, go to the next link")).toBeUndefined();
  });
});
