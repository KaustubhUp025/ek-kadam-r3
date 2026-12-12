import { describe, expect, it } from "vitest";
import { asksTwoThings } from "./CardEditor";

describe("a question that asks for two things", () => {
  it("is noticed", () => {
    for (const q of ["Name two ways to save water.", "Give any three examples of metals.", "What happened to the bus, and why?"]) {
      expect(asksTwoThings(q), q).toBe(true);
    }
  });
  it("leaves single questions alone", () => {
    for (const q of ["Name one thing we can do to save water at home.", "Why do two plants grow?", "A basket has 4 rows of 6 mangoes. How many mangoes are there?",
      "Why did the bus come late?"]) expect(asksTwoThings(q), q).toBe(false);
  });
});
