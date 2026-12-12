// /child body (S2.1): DOM contract, clue ladder words, registers, and the never-the-answer rule.
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import evsDeck from "../../../samples/class4_evs.json";
import mathsDeck from "../../../samples/class4_maths.json";
import niosDeck from "../../../samples/nios_secondary.json";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Shell } from "../App";
import { ShellProvider } from "../shell/ShellContext";
import type { Card } from "../lib/storage";
import { clueLine, markQuestion, picturesAreTheClue } from "./ChildPage";
import { en } from "../i18n/en";

/** Fixed interface copy (never card-derived), split at its {params}. */
const UI_COPY = Object.values(en).flatMap((v) => String(v).split(/\{\w+\}/)).map((f) => f.trim()).filter((f) => f.length >= 3)
  .sort((a, b) => b.length - a.length);

const samples = [evsDeck, mathsDeck, niosDeck] as unknown as { cards: Card[] }[];
const evs = samples[0].cards;

const mount = () => render(<ShellProvider page="child"><Shell page="child" /></ShellProvider>);
const seed = (deck: Card[], settings: object = {}) => {
  localStorage.setItem("ek.deck", JSON.stringify(deck));
  localStorage.setItem("ek.settings", JSON.stringify({ tapShield: false, ...settings }));
};
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

/** The rubric's phrases (and its description) must never show; the question and the tap labels may. */
function leaks(body: HTMLElement, card: Card): string[] {
  let text = `${body.innerHTML} ${body.textContent ?? ""}`;
  text = text.replace(/<[^>]*>/g, " ");   // markup is checked for attributes below
  const attrs = [...body.querySelectorAll("*")].flatMap((n) => [...n.attributes].filter((a) => a.name !== "class" && a.name !== "id").map((a) => a.value));
  text = `${text} ${attrs.join(" ")}`;
  for (const shown of [card.question_literal, ...card.tap_choices.map((c) => c.label), ...UI_COPY]) text = text.split(shown).join(" ");
  const rubric = card.concept_rubric as { text?: string; required?: string[][] };
  const phrases = [rubric.text ?? "", ...(rubric.required ?? []).flat()].filter((p) => p.trim().length > 2);
  return phrases.filter((p) => new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{M}\\p{N}])`, "iu").test(text));
}

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ai: "off" }), { status: 200 })));
  vi.stubGlobal("speechSynthesis", undefined);
  // jsdom cannot play audio, and a spoken line one test delayed can arrive during the next.
  vi.spyOn(window.HTMLMediaElement.prototype, "play").mockImplementation(async () => {});
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("/child body", () => {
  it("renders the e2e ids once, one #status, and no Start speaking without consent", async () => {
    seed(evs);
    const { container } = mount();
    await flush();
    for (const id of ["question", "start", "engine", "answerText", "again", "captured", "heard", "hint", "clueSteps", "breakButton", "status"]) {
      expect(container.querySelectorAll(`#${id}`), id).toHaveLength(1);
    }
    expect(container.querySelector(".steps")).not.toBeNull();
    expect(container.querySelector("#question")!.textContent).toBe(evs[0].question_literal);
    expect(container.querySelector<HTMLElement>("#start")!.hidden).toBe(true);
    expect(container.querySelector("#engine")!.textContent).toMatch(/grown-up allows it/);
    expect(container.querySelector(".appbar #status")).toBeNull();
  });

  it("the work rail pairs colour with a word: the current step says Now, done steps say Done", async () => {
    seed(evs);
    localStorage.setItem("ek.session", JSON.stringify([null, { question: evs[1].question_literal, answer: "x", how: "tap", rung: 0, helps: 0 }]));
    const { container } = mount();
    await flush();
    const items = container.querySelectorAll("#track li");
    expect(items).toHaveLength(evs.length);
    expect(items[0].className).toBe("now");
    expect(items[0].getAttribute("aria-current")).toBe("step");
    expect(items[0].textContent).toContain("Now");
    expect(items[1].className).toBe("done");
    expect(items[1].textContent).toContain("Done");
    expect(container.querySelector("#stepLabel")!.textContent).toBe(`Step 1 of ${evs.length}`);
  });

  it("clue 1-3: the ladder says Clue n of 3 in words, rung 1 marks the words, and no clue reveals the answer", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    seed(evs);
    const { container } = mount();
    await flush();
    expect(leaks(document.body, evs[0])).toEqual([]);
    const clue = container.querySelector<HTMLButtonElement>("#clue")!;
    for (const rung of [1, 2, 3]) {
      fireEvent.click(clue);
      await flush();
      const steps = container.querySelector("#clueSteps")!;
      expect(steps.hasAttribute("hidden")).toBe(false);
      expect(steps.getAttribute("aria-label")).toMatch(new RegExp(`${rung} of 3`));
      expect(container.querySelector("#clueSteps li.now span")!.textContent).toBe(`Clue ${rung}`);
      expect(container.querySelector("#clueSteps li.now")!.getAttribute("data-now")).toBe("Now");   // a word, not colour alone (drawn by CSS)
      expect(container.querySelector("#clueSteps li.now")!.getAttribute("aria-current")).toBe("step");
      expect(container.querySelectorAll("#clueSteps li.done svg").length).toBe(rung - 1);
      expect(container.querySelector("#hint")!.textContent).toBe(clueLine(evs[0], rung));
      expect(container.querySelector(".clue-callout .tag")!.textContent).toBe(`Clue ${rung} of 3`);
      expect(leaks(document.body, evs[0]), `rung ${rung}`).toEqual([]);
    }
    expect([...container.querySelectorAll("#question mark")].map((m) => m.textContent)).toEqual(["green plants", "need", "sunlight"]);
    expect(clue.hidden).toBe(true);   // no fourth rung
    // Rung 3 narrows the pictures to the parent's short list.
    expect([...container.querySelectorAll("#choices button")].map((b) => b.textContent)).toEqual(evs[0].scaffolding_ladder.rung_3_narrow_choices);
  });

  it("no sample card leaks its rubric on the idle screen", async () => {
    for (const { cards } of samples) {
      for (let i = 0; i < cards.length; i += 1) {
        localStorage.clear();
        seed([cards[i], ...cards.filter((_, j) => j !== i)]);
        const { unmount } = mount();
        await flush();
        expect(leaks(document.body, cards[i]), `${cards[i].card_id}`).toEqual([]);
        unmount();
      }
    }
  });

  it("a tapped picture is saved and shows Next / Again; the break opens and closes", async () => {
    seed(evs);
    const { container } = mount();
    await flush();
    fireEvent.click([...container.querySelectorAll<HTMLButtonElement>("#choices button")][0]);
    await flush();
    expect(container.querySelector<HTMLElement>("#captured")!.hidden).toBe(false);
    expect(container.querySelector("#answerText")!.textContent).toBe("To make food");
    expect(JSON.parse(localStorage.getItem("ek.session")!)[0].how).toBe("tap");
    expect(container.querySelector("#again")!.textContent).toBe("Start this answer again");
    fireEvent.click(container.querySelector("#again")!);   // the first tap only asks
    await flush();
    expect(container.querySelector<HTMLElement>("#captured")!.hidden).toBe(false);
    expect(container.querySelector("#again")!.textContent).toBe("Tap again to clear your words");
    await new Promise((r) => setTimeout(r, 550));   // past the tap shield
    fireEvent.click(container.querySelector("#again")!);
    await flush();
    expect(container.querySelector<HTMLElement>("#captured")!.hidden).toBe(true);
    fireEvent.click(container.querySelector("#breakButton")!);
    await flush();
    expect(container.querySelector<HTMLElement>("#break")!.hidden).toBe(false);
    fireEvent.click(container.querySelector("#resume")!);
    await flush();
    expect(container.querySelector<HTMLElement>("#break")!.hidden).toBe(true);
  });

  it("registers: under 16 says Read to me and refuses a paste; 16+ says Read aloud and All questions", async () => {
    seed(evs);
    let view = mount();
    await flush();
    expect(view.container.querySelector("#read")!.textContent).toBe("Read to me");
    expect(view.container.querySelector("#questionsLabel")!.textContent).toBe("Questions");
    fireEvent.paste(view.container.querySelector("#dictation")!);
    await flush();
    expect(view.container.querySelector("#status")!.textContent).toMatch(/Pasting is off here/);
    view.unmount();
    seed(evs, { speaker: "older", confirmed: true, consentAt: "2026-12-08T10:00:00Z" });
    view = mount();
    await flush();
    expect(view.container.querySelector("#read")!.textContent).toBe("Read aloud");
    expect(view.container.querySelector("#questionsLabel")!.textContent).toBe("All questions");
  });
});

describe("registers and Wispr gating (S2.2)", () => {
  const everything = (root: HTMLElement) => `${root.textContent} ${[...root.querySelectorAll("*")]
    .flatMap((n) => [...n.attributes].map((a) => `${a.name}=${a.value}`)).join(" ")}`;

  it("under 16: no Wispr node, word or attribute anywhere, before and after a paste or a clue", async () => {
    seed(evs);
    const { container } = mount();
    await flush();
    expect(container.querySelector("#without")).toBeNull();
    expect(everything(document.body)).not.toMatch(/wispr/i);
    fireEvent.paste(container.querySelector("#dictation")!);
    fireEvent.click(container.querySelector("#clue")!);
    await flush();
    expect(everything(document.body)).not.toMatch(/wispr/i);
  });

  it("under 16 with pictures: the typing box waits behind Type the answer; 16+ has it open", async () => {
    seed(evs);
    let view = mount();
    await flush();
    const toggle = view.container.querySelector<HTMLButtonElement>("#typeToggle")!;
    expect(view.container.querySelector<HTMLElement>("#typing")!.hidden).toBe(true);
    expect(toggle.hidden).toBe(false);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    await flush();
    expect(view.container.querySelector<HTMLElement>("#typing")!.hidden).toBe(false);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    view.unmount();
    seed(evs, { speaker: "older", confirmed: true, consentAt: "2026-12-08T10:00:00Z" });
    view = mount();
    await flush();
    expect(view.container.querySelector<HTMLElement>("#typing")!.hidden).toBe(false);
    expect(view.container.querySelector("#typeToggle")!.hasAttribute("hidden")).toBe(true);
    expect(view.container.querySelector("#without")).not.toBeNull();
    expect(view.container.querySelector("#choices button")).not.toBeNull();   // tiles stay visible for 16+
  });

  it("every clue says Clue n of 3 and what kind it is, in words; clue 1 names the question's own words (A3b)", async () => {
    seed(evs);
    const { container } = mount();
    await flush();
    const clue = container.querySelector<HTMLButtonElement>("#clue")!;
    fireEvent.click(clue);
    await flush();
    expect(container.querySelector(".clue-callout .clue-head")!.textContent).toBe("Clue 1 of 3Look here");
    expect(container.querySelector("#hint")!.textContent).toBe("Look at these words: green plants · need · sunlight");
    fireEvent.click(clue);
    await flush();
    expect(container.querySelector(".clue-callout .clue-head")!.textContent).toBe("Clue 2 of 3Choose one");
  });

  it("A3: a glossary word opens its meaning; Save for my grown-up is kept for the sheet", async () => {
    seed(evs);
    localStorage.setItem("ek.deckSource", JSON.stringify("class4-evs"));
    const { container } = mount();
    await flush();
    const term = container.querySelector<HTMLButtonElement>("#question .term")!;
    expect(term.textContent).toBe("sunlight");
    fireEvent.click(term);
    await flush();
    expect(container.querySelector("#gloss .gloss-text")!.textContent).toMatch(/light that comes from the sun/);
    fireEvent.click(container.querySelector("#grownup")!);
    await flush();
    expect(JSON.parse(localStorage.getItem("ek.grownupFlags")!)).toEqual([0]);
    expect(container.querySelector("#stepLabel")!.textContent).toMatch(/2/);   // it waits; the learner moves on
  });

  it("A4: past the last question, the learner sees their own words and hands back; A4s: a question can wait", async () => {
    seed(evs);
    const row = (i: number, answer: string) => ({ question: evs[i].question_literal, answer, how: "typed", rung: 0, helps: 0, pauses: 0, echoes: 0, redirects: 0, fillers: 0, selfCorrections: 0 });
    localStorage.setItem("ek.session", JSON.stringify([row(0, "To make food"), row(1, "Use a bucket")]));
    const { container } = mount();
    await flush();
    fireEvent.click(container.querySelector("#grownup")!);
    await flush();
    expect(container.querySelector("#doneTitle")!.textContent).toBe("Saved for your grown-up");
    expect([...container.querySelectorAll(".said-a")].map((p) => p.textContent)).toEqual(["“To make food”", "“Use a bucket”"]);
    expect(container.querySelector(".said-wait .tag")!.textContent).toBe("Waiting");
    expect(container.querySelector(".done-count")!.textContent).toBe("2 done · 1 waiting");
    expect(container.querySelector('a[href="/sheet"]')!.textContent).toBe("Grown-up: Open summary sheet");
    expect(leaks(document.body, evs[2])).toEqual([]);
  });

  it("the break says the answer so far is kept", async () => {
    seed(evs);
    const { container } = mount();
    await flush();
    fireEvent.click(container.querySelector("#breakButton")!);
    await flush();
    expect(container.querySelector("#break")!.textContent).toContain("Your answer so far is kept.");
  });
});

describe("helpers", () => {
  it("the narrowed pictures are the third clue only when the card has no sentence to finish", () => {
    const ladder = { rung_1_highlights: [], rung_2_similar_example: "An example.", rung_3_narrow_choices: ["a", "b"] };
    const bare = { scaffolding_ladder: ladder, tap_choices: [{ label: "a" }, { label: "b" }] } as unknown as Parameters<typeof picturesAreTheClue>[0];
    const stem = { ...bare, scaffolding_ladder: { ...ladder, rung_3_cloze_stem: "It is ___." } } as unknown as typeof bare;
    expect(picturesAreTheClue(bare, 3, true)).toBe(true);
    expect(picturesAreTheClue(bare, 2, true)).toBe(false);
    expect(picturesAreTheClue(bare, 3, false)).toBe(false);   // pictures off: the example stays
    expect(picturesAreTheClue(stem, 3, true)).toBe(false);
    expect(picturesAreTheClue({ ...bare, tap_choices: [] }, 3, true)).toBe(false);   // no pictures to point at
  });
  it("markQuestion marks whole words only", () => {
    expect(markQuestion("Why do green plants need sunlight?", ["need", "sun"]).filter((p) => p.mark).map((p) => p.text)).toEqual(["need"]);
  });
});

describe("signed-in sheet turns (B1)", () => {
  it("a typed answer on a server sheet sends /api/turn with the family token", async () => {
    seed(evs);
    localStorage.setItem("ek.account", JSON.stringify({ family: "ABCD1234", token: "tok-b1-test", nickname: "T" }));
    localStorage.setItem("ek.sheetId", JSON.stringify("sh-0000000000000001"));
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => new Response(JSON.stringify(
      String(url).includes("/api/turn") ? { state: "THINKING", source: "rules", hits: [], action: null } : { ai: "off" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const { container } = mount();
    await flush();
    fireEvent.click(container.querySelector("#typeToggle")!);
    const box = container.querySelector<HTMLTextAreaElement>("#dictation")!;
    box.value = "by smell";
    fireEvent.input(box);
    await flush();
    fireEvent.click(container.querySelector("#done")!);
    await flush(); await flush();
    const turn = fetchMock.mock.calls.find(([u]) => String(u).includes("/api/turn"));
    expect(turn, "a turn was sent").toBeTruthy();
    const headers = (turn![1] as RequestInit).headers as Record<string, string>;
    expect(headers.authorization).toBe("Bearer tok-b1-test");
  });
});

describe("preview (/child?preview): a look at the learner's screen", () => {
  const open = async (deck: Card[] = evs) => {
    seed(deck, { consentAt: "2026-12-12T10:00:00.000Z", breakAfter: 10 });
    localStorage.setItem("ek.mute", "true");   // jsdom cannot play audio
    localStorage.setItem("ek.device", JSON.stringify("dev-preview"));
    localStorage.setItem("ek.account", JSON.stringify({ family: "ABCD1234", token: "tok-preview", nickname: "T" }));
    localStorage.setItem("ek.sheetId", JSON.stringify("sh-0000000000000001"));
    localStorage.setItem("ek.session", JSON.stringify([{ question: deck[0].question_literal, answer: "a real answer" }]));
    const sent = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify({ ai: "ready" }), { status: 200 }));
    vi.stubGlobal("fetch", sent);
    window.history.replaceState(null, "", "/child?preview");
    const before = JSON.stringify({ ...localStorage });
    const { container } = mount();
    await flush();
    const writes = () => sent.mock.calls.filter(([, init]) => (init?.method ?? "GET") !== "GET").map(([url]) => String(url)).filter((u) => !u.includes("/api/speak"));
    return { container, before, writes };
  };
  afterEach(() => window.history.replaceState(null, "", "/"));

  it("every question and clue can be seen, but pressing everything sends and saves nothing", async () => {
    const { container, before, writes } = await open();
    expect(container.querySelector("#previewNote")!.textContent).toContain("Preview only. Answering is off. Nothing is saved.");
    expect(container.querySelector("#stepLabel")!.textContent).toBe(`Step 1 of ${evs.length}`);   // not the real session's place
    for (let i = 0; i < evs.length; i += 1) {
      expect(container.querySelector("#question")!.textContent).toBe(evs[i].question_literal);
      const box = container.querySelector<HTMLTextAreaElement>("#dictation")!;
      expect(box.disabled).toBe(true);
      fireEvent.click(container.querySelector("#clue")!);
      for (const b of container.querySelectorAll(".desk-card button, #grownup, #breakButton")) { if (!b.closest("[hidden]")) fireEvent.click(b); }
      fireEvent.input(box, { target: { value: "typed" } });
      fireEvent.paste(box);
      await flush();
      expect(container.querySelector("#clueSteps")!.hasAttribute("hidden"), `clue on question ${i + 1}: ${container.querySelector("#clue")?.outerHTML}`).toBe(false);
      expect(container.querySelector<HTMLElement>("#captured")!.hidden).toBe(true);
      const next = container.querySelector("#previewNext");
      expect(Boolean(next)).toBe(i < evs.length - 1);   // the last question has no Finish
      if (next) fireEvent.click(next);
      await flush();
    }
    expect(container.querySelector("#doneTitle")).toBeNull();
    expect(writes()).toEqual([]);
    expect(JSON.stringify({ ...localStorage })).toBe(before);
  });

  it("has a way back to setup, with the sheet still there", async () => {
    const { container } = await open();
    const back = container.querySelector<HTMLAnchorElement>("#previewBack")!;
    expect(back.getAttribute("href")).toBe("/prep");
    expect(back.textContent).toBe("Parent setup");
    expect(JSON.parse(localStorage.getItem("ek.deck")!)).toHaveLength(evs.length);
  });

  it("questions still waiting for approval can be looked at", async () => {
    const { container } = await open(evs.map((c) => ({ ...c, parent_approved: false })));
    expect(container.querySelector("#question")!.textContent).toBe(evs[0].question_literal);
  });
});

describe("a normal session", () => {
  it("one picture tap finishes one question, not the session", async () => {
    seed(evs);
    const { container } = mount();
    await flush();
    fireEvent.click(container.querySelector("#choices button")!);
    await flush();
    expect(container.querySelector("#previewNote")).toBeNull();
    expect(container.querySelector("#doneTitle")).toBeNull();
    fireEvent.click(container.querySelector("#next")!);
    await flush();
    expect(container.querySelector("#doneTitle")).toBeNull();
    expect(container.querySelector("#stepLabel")!.textContent).toBe(`Step 2 of ${evs.length}`);
  });
});

describe("under 16 with consent and Chrome's speech service ticked (22 Dec test: the child could only type)", () => {
  it("shows the speak button and says the browser is listening", async () => {
    vi.stubGlobal("webkitSpeechRecognition", class {});
    seed(evs, { speaker: "under16", browserSpeech: true, consentAt: "2026-12-12T10:00:00.000Z" });
    const { container } = mount();
    await flush();
    expect(container.querySelector<HTMLElement>("#start")!.hidden).toBe(false);
    expect(container.querySelector("#engine")!.textContent).toMatch(/browser/i);
  });
  it("still shows the speak button when the AI voice is asleep (waking) and no browser speech is ticked", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ai: "waking" }), { status: 200 })));
    seed(evs, { speaker: "under16", consentAt: "2026-12-12T10:00:00.000Z" });
    const { container } = mount();
    await flush();
    expect(container.querySelector<HTMLElement>("#start")!.hidden).toBe(false);
  });
});
