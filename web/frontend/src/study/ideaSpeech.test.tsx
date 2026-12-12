// The 16+ idea card's Listen: it reads the idea (and its example only when one is shown) in the "parent" voice,
// the manifest key tools/make_audio.py records the sample ideas under.
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Shell } from "../App";
import { ShellProvider } from "../shell/ShellContext";
import { kinematicsSheet, rbiSheet } from "../data/fixtures";
import { IDEA_VOICE, ideaSpeech } from "./ideaSpeech";

const play = vi.fn(async () => "clip" as const);
vi.mock("../hooks/useSpeech", () => ({ useSpeech: () => ({ play, stop: vi.fn(), pause: vi.fn(), resume: vi.fn() }) }));

afterEach(() => { cleanup(); play.mockClear(); localStorage.clear(); });

describe("16+ idea voice", () => {
  it("joins the example only when it is shown and the link has one", () => {
    const rbi = rbiSheet("en").links[0];
    expect(ideaSpeech(rbi, false)).toBe(rbi.idea_text);
    expect(ideaSpeech(rbi, true)).toBe(`${rbi.idea_text} ${rbi.idea_example}`);
    const noExample = kinematicsSheet("en").links[1];
    expect(ideaSpeech(noExample, true)).toBe(noExample.idea_text);
  });

  it("Listen on a sample idea plays the screen's text in the parent voice", async () => {
    window.history.replaceState(null, "", "/study?sheet=rbi-repo&view=brief");
    const { container } = render(<ShellProvider page="study"><Shell page="study" /></ShellProvider>);
    await act(async () => { await Promise.resolve(); });
    const card = container.querySelector(".idea-card")!;
    const listen = [...card.querySelectorAll("button")].find((b) => b.textContent === "Listen")!;
    fireEvent.click(listen);
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(IDEA_VOICE).toBe("parent");
    const shown = card.querySelector("p.idea-text")!.textContent;
    expect(play).toHaveBeenCalledWith(shown, expect.objectContaining({ who: "parent" }));
  });
});
