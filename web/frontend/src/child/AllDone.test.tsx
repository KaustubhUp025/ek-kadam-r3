// A4 "Listen to my work" (r5 live voice): question, then the learner's own words, per question, in order.
// A waiting line carries no index, so it is never sent to the live voice.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import evsDeck from "../../../samples/class4_evs.json";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ShellProvider } from "../shell/ShellContext";
import type { Card } from "../lib/storage";
import { AllDone, type ListenPart } from "./AllDone";

afterEach(() => { cleanup(); localStorage.clear(); });

describe("AllDone: Listen to my work", () => {
  it("hands over the question and own words of each question, in order", () => {
    localStorage.setItem("ek.settings", JSON.stringify({ tapShield: false }));
    const deck = (evsDeck as unknown as { cards: Card[] }).cards.slice(0, 2);
    const onListen = vi.fn<(parts: ListenPart[]) => void>();
    render(<ShellProvider page="child"><AllDone deck={deck} answers={["leaves make food", ""]} adult={false} onListen={onListen} /></ShellProvider>);
    fireEvent.click(screen.getByRole("button", { name: /listen/i }));
    const parts = onListen.mock.calls[0][0];
    expect(parts.map((p) => [p.index, p.own ?? false])).toEqual([[0, false], [0, true], [1, false], [undefined, false]]);
    expect(parts[0].text).toContain(deck[0].question_literal);
    expect(parts[1].text).toBe("leaves make food");
  });
});
