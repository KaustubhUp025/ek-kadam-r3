import { describe, expect, it } from "vitest";
import { STAGE_IDS, replyLine, verdictFor } from "./copy";
import type { ExplainResult, TurnResult } from "../lib/api";
import type { Card } from "../lib/storage";

const card = { question_literal: "Q?", tap_choices: [{ label: "A" }], scaffolding_ladder: { rung_1_highlights: [], rung_2_similar_example: "Like this.", rung_3_narrow_choices: [] } } as unknown as Card;
const found = (o: Partial<ExplainResult>) => ({ state: "THINKING", source: "rules", action: null, fired: "otherwise", ...o }) as ExplainResult;

describe("judge copy (judge.js parity)", () => {
  it("lists the rules in the engine's order", () => {
    expect(STAGE_IDS).toEqual(["words", "help", "phrase", "echo", "idea", "model", "drift", "otherwise"]);
  });
  it("writes the verdict under the deciding rule, never an answer", () => {
    expect(verdictFor(found({ state: "HELP_REQUEST", fired: "help" }))).toBe("Help: one smaller step, never the answer.");
    expect(verdictFor(found({ state: "ECHOLALIA", source: "refusal", action: "break" }))).toBe("Wants to stop: open the break screen.");
    expect(verdictFor(found({ state: "ECHOLALIA", source: "parent_phrase", action: "break", fired: "phrase" }))).toBe("Known phrase: open the break screen.");
  });
  it("climbs the hint ladder: clue 1 points at the coloured words, later clues give the example", () => {
    const help = { state: "HELP_REQUEST", source: "rules", action: null } as TurnResult;
    expect(replyLine(card, help, 1)).toBe("I will not say the answer. Look at the coloured words.");
    expect(replyLine(card, help, 2)).toBe("Like this.");
    expect(replyLine(card, { state: "THINKING", source: "rules" } as TurnResult, 0)).toBeNull();
  });
});
