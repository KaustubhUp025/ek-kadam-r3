import { describe, expect, it } from "vitest";
import { lines, summary, support } from "./SheetPage";
import type { SessionEntry } from "../lib/storage";

const entry = (o: Partial<SessionEntry>): SessionEntry => ({ question: "Q?", subject: "evs", answer: "", how: "", heard: "", cleaned: "",
  heardBy: "", diff: [], pauses: 0, echoes: 0, redirects: 0, helps: 0, rung: 0, fillers: 0, selfCorrections: 0, gapsMs: [], ...o });

describe("session sheet (sheet.js parity)", () => {
  it("writes six words to a ruled line", () => {
    expect(lines("one two three four five six seven")).toEqual(["one two three four five six", "seven"]);
  });
  it("names support in plain words: unfinished, parent help, clue, on their own", () => {
    expect(support(entry({}))).toBe("notFinished");
    expect(support(entry({ answer: "a", prompted: true }))).toBe("prompted");
    expect(support(entry({ answer: "a", rung: 1 }))).toBe("withHint");
    expect(support(entry({ answer: "a" }))).toBe("independent");
  });
  it("puts the teacher notes at the end of the WhatsApp summary", () => {
    const text = summary([entry({ answer: "tap band karna", how: "tap" })], "Did it alone.");
    expect(text.startsWith("Ek Kadam homework\n")).toBe(true);
    expect(text).toContain("1. Q?\n   tap band karna");
    expect(text.endsWith("Notes for the teacher: Did it alone.")).toBe(true);
  });
});
