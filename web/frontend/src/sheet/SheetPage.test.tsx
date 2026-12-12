// A5 summary sheet: the learner's own words, a plain tally (no scores), how each answer came, and the
// questions saved for the grown-up. Print, WhatsApp copy and Delete + Undo keep the r4 ids.
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Shell } from "../App";
import { ShellProvider } from "../shell/ShellContext";
import { idea } from "./SheetPage";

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

describe("idea chips (rules only)", () => {
  const card = (required: string[][], question_literal = "Why?") =>
    ({ question_literal, concept_rubric: { required } }) as unknown as Parameters<typeof idea>[0];
  it("counts whole answer words: all groups, some, or none", () => {
    const two = card([["food", "खाना"], ["sunlight"]]);
    expect(idea(two, "It makes food with sunlight.")).toBe("reached");
    expect(idea(two, "खाना बनाता है")).toBe("partial");
    expect(idea(two, "To stay warm")).toBe("different");
    expect(idea(card([["sun"]]), "sunlight")).toBe("different");
  });
  it("never counts the question said back, and never calls a retelling a different idea", () => {
    const q = "Meera put a seed in a pot of soil and gave it water. Tell what Meera did.";
    const seed = card([["seed", "soil", "water", "sunlight"]], q);
    expect(idea(seed, q)).toBeNull();
    expect(idea(seed, "She put seeds in soil")).toBeNull();
    expect(idea(seed, "It needed sunlight")).toBe("reached");
    expect(idea(seed, "She bought a flower")).toBe("different");
    expect(idea(card([["seed"]], q), "a seed")).toBeNull();
  });
  it("says nothing without answer words or without an answer", () => {
    expect(idea(card([]), "anything")).toBeNull();
    expect(idea(card([["food"]]), "  ")).toBeNull();
    expect(idea(undefined, "food")).toBeNull();
  });
});
