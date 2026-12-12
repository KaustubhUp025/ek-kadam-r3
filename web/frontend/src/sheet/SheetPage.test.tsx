// A5 summary sheet: the learner's own words, a plain tally (no scores), how each answer came, and the
// questions saved for the grown-up. Print, WhatsApp copy and Delete + Undo keep the r4 ids.
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Shell } from "../App";
import { ShellProvider } from "../shell/ShellContext";

const row = (question: string, answer: string, rung = 0) => ({ question, answer, how: "typed", rung, helps: rung, pauses: 0, echoes: 0,
  redirects: 0, fillers: 0, selfCorrections: 0 });
const mount = () => render(<ShellProvider page="sheet"><Shell page="sheet" /></ShellProvider>);
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("A5 /sheet", () => {
  it("tally, per-question support in words, and the grown-up's flagged row", async () => {
    localStorage.setItem("ek.session", JSON.stringify([row("Why do green plants need sunlight?", "To make food"),
      row("Name one thing we can do to save water at home.", "Use a bucket", 1), row("Which animal gives us milk?", "")]));
    localStorage.setItem("ek.grownupFlags", JSON.stringify([2]));
    const { container } = mount();
    await flush();
    expect(container.querySelector(".a5-tally")!.textContent).toBe("2 questions answered · 1 on their own, 1 with a clue");
    expect([...container.querySelectorAll(".a5-row .a5-meta > span:first-child")].map((s) => s.textContent))
      .toEqual(["On their own", "Clue 1 helped (Look here)", "Waiting"]);
    expect(container.querySelector(".a5-flags .a5-flag-q")!.textContent).toBe("Question 3 · Flagged to talk about together");
    expect(container.textContent).not.toMatch(/\d\s*%|\d+\s*\/\s*\d+/);   // no percent, no "2/3" score
  });

  it("Delete this session, then Undo within 10 seconds, brings it back", async () => {
    localStorage.setItem("ek.session", JSON.stringify([row("Which animal gives us milk?", "Cow")]));
    const { container } = mount();
    await flush();
    fireEvent.click(container.querySelector("#clear")!);
    await flush();
    expect(localStorage.getItem("ek.session")).toBeNull();
    fireEvent.click(container.querySelector("#undoDelete")!);
    await flush();
    expect(JSON.parse(localStorage.getItem("ek.session")!)[0].answer).toBe("Cow");
    expect(container.querySelector(".a5-row .said-a")!.textContent).toBe("“Cow”");
  });
});
