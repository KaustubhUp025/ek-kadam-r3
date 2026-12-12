// "/prep" A2 parent prep (r5): the stepper says Done / Now / Next in words, the start bar names what is
// still locked, approval follows edits (with Undo), consent and the DPDP age step sit in "Who is learning".
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import evsDeck from "../../../samples/class4_evs.json";
import { Shell } from "../App";
import { ShellProvider } from "../shell/ShellContext";
import type { Card } from "../lib/storage";

const evs = (evsDeck as unknown as { cards: Card[] }).cards;
const mount = () => render(<ShellProvider page="parent"><Shell page="parent" /></ShellProvider>);
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(
    String(url).includes("/api/status") ? { ai: "not_configured" } : String(url).includes("/api/samples") ? [] : { warnings: [] }),
  { status: 200 })));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("/prep A2 parent prep", () => {
  const words = (c: HTMLElement) => [...c.querySelectorAll(".prep-stepper .spine-state")].map((t) => t.textContent);

  it("empty: Add page is Now, the others Next, in words; the add panel is open; Start is locked", async () => {
    const { container } = mount();
    await flush();
    expect(words(container)).toEqual(["Now", "Next", "Next"]);
    expect(container.querySelector<HTMLElement>("#noCards")!.hidden).toBe(false);
    expect(container.querySelector<HTMLElement>("#add")!.hidden).toBe(false);
    expect(container.querySelector(".lock-line")!.textContent).toBe("Add a page to start");
  });

  it("cards: the lock names the question, Approve all unlocks, an edit takes approval away and Undo brings it back", async () => {
    localStorage.setItem("ek.deck", JSON.stringify(evs.map((c, i) => ({ ...c, parent_approved: i !== 1 }))));
    const { container } = mount();
    await flush();
    expect(container.querySelectorAll("#cards .card-item")).toHaveLength(evs.length);
    expect(container.querySelector<HTMLElement>("#add")!.hidden).toBe(true);
    expect(words(container)).toEqual(["Done", "Now", "Next"]);
    expect(container.querySelector(".lock-line")!.textContent).toBe("Approve question 2 to start");
    fireEvent.click(container.querySelector("#startSession")!);
    expect(container.querySelector("#startStatus")!.textContent).not.toBe("");
    fireEvent.click(container.querySelector("#approveAll")!);
    await flush();
    expect(words(container)).toEqual(["Done", "Done", "Now"]);
    expect(container.querySelector(".lock-line")!.textContent).toBe("Every question is approved");
    const field = container.querySelector<HTMLTextAreaElement>("#cards details.edit textarea")!;
    field.value = "Why do plants need sunlight to live?";
    fireEvent.blur(field);
    await flush();
    const card = JSON.parse(localStorage.getItem("ek.deck")!)[0];
    expect(card.question_literal).toBe("Why do plants need sunlight to live?");
    expect(card.parent_approved).toBe(false);
    const badge = container.querySelector("#cards .badge")!;
    expect(badge.textContent).toMatch(/Review to approve/);
    expect(badge.textContent).toMatch(/needs approval/);   // tests/e2e/account_agent 9b reads this
    fireEvent.click([...container.querySelectorAll<HTMLButtonElement>("#cards button")].find((b) => b.textContent === "Undo edit")!);
    await flush();
    const back = JSON.parse(localStorage.getItem("ek.deck")!)[0];
    expect(back.question_literal).toBe(evs[0].question_literal);
    expect(back.parent_approved).toBe(true);
  });

  it("an approved deck: every card says Approved, the clues are worded as the learner meets them", async () => {
    localStorage.setItem("ek.deck", JSON.stringify(evs.map((c) => ({ ...c, parent_approved: true }))));
    const { container } = mount();
    await flush();
    expect(container.querySelectorAll("#cards .card-item.ok .badge.ok")).toHaveLength(evs.length);
    expect(container.querySelector("#cards details.clues .clue-rung .tag")!.textContent).toBe("Clue 1 of 3");
    expect(container.querySelector<HTMLInputElement>("#cards input[type=checkbox].approve-box")!.checked).toBe(true);
  });

  it("16+ needs an age band before Start (DPDP option B)", async () => {
    localStorage.setItem("ek.deck", JSON.stringify(evs.map((c) => ({ ...c, parent_approved: true }))));
    const { container } = mount();
    await flush();
    fireEvent.click(container.querySelector("#older")!);
    fireEvent.click(container.querySelector("#startSession")!);
    expect(container.querySelector("#startStatus")!.textContent).toMatch(/age/);
    fireEvent.click(container.querySelector("#age1617")!);
    expect(JSON.parse(localStorage.getItem("ek.settings")!).ageBand).toBe("1617");
    expect(container.querySelector(".age-note")!.textContent).toMatch(/90 days/);
  });

  it("consent sits in Step 3; the 16+ boxes need Independent mode", async () => {
    const { container } = mount();
    await flush();
    expect(container.querySelector("#child #consent")).not.toBeNull();   // #child is the "Who is learning" section
    expect(container.querySelector<HTMLInputElement>("#confirmed")!.disabled).toBe(true);
    fireEvent.click(container.querySelector("#older")!);
    expect(container.querySelector<HTMLInputElement>("#confirmed")!.disabled).toBe(false);
    expect(JSON.parse(localStorage.getItem("ek.settings")!).speaker).toBe("older");
    expect(container.querySelector("label:has(#older)")!.textContent).toMatch(/Independent mode \(16\+, Wispr Flow\)/);
    expect(container.querySelector(".safety.chosen .tag.chosen")!.textContent).toBe("Chosen");
  });
});

describe("Wispr edits reach the server (B7)", () => {
  it("a question edited with Wispr Flow is sent with via_wispr: true", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    localStorage.setItem("ek.deck", JSON.stringify(evs.map((c) => ({ ...c, parent_approved: false }))));
    localStorage.setItem("ek.account", JSON.stringify({ family: "ABCD1234", token: "tok-b7-test", nickname: "T" }));
    localStorage.setItem("ek.sheetId", JSON.stringify("sh-0000000000000007"));
    const calls: { url: string; body: string }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), body: String(init?.body ?? "") });
      return new Response(JSON.stringify(String(url).includes("/api/status") ? { ai: "not_configured" } : String(url).includes("/api/samples") ? [] : { warnings: [] }), { status: 200 });
    }));
    const { container } = mount();
    await flush();
    const card = container.querySelector<HTMLElement>("#cards .card-item")!;
    fireEvent.click(card.querySelector(".speak-field")!);
    const box = card.querySelector<HTMLTextAreaElement>(".edit-body textarea")!;
    box.value = "Why does a plant need the sun?";
    box.dispatchEvent(new InputEvent("input", { inputType: "insertFromPaste", bubbles: true }));
    await act(async () => { vi.advanceTimersByTime(600); });
    await flush();
    fireEvent.blur(box);
    await flush(); await flush();
    const edit = calls.find((c) => c.url.includes(`/cards/${evs[0].card_id}`) && c.body.includes('"edit"'));
    expect(edit, "the edit was sent").toBeTruthy();
    expect(JSON.parse(edit!.body).via_wispr).toBe(true);
    vi.useRealTimers();
  });

  it("a Wispr edit blurred before the 500 ms paste check still sends via_wispr: true (test5 race)", async () => {
    localStorage.setItem("ek.deck", JSON.stringify(evs.map((c) => ({ ...c, parent_approved: false }))));
    localStorage.setItem("ek.account", JSON.stringify({ family: "ABCD1234", token: "tok-b7-race", nickname: "T" }));
    localStorage.setItem("ek.sheetId", JSON.stringify("sh-0000000000000008"));
    const calls: { url: string; body: string }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), body: String(init?.body ?? "") });
      return new Response(JSON.stringify(String(url).includes("/api/status") ? { ai: "not_configured" } : String(url).includes("/api/samples") ? [] : { warnings: [] }), { status: 200 });
    }));
    const { container } = mount();
    await flush();
    const card = container.querySelector<HTMLElement>("#cards .card-item")!;
    fireEvent.click(card.querySelector(".speak-field")!);
    const box = card.querySelector<HTMLTextAreaElement>(".edit-body textarea")!;
    box.value = "Why does a plant need the sun?";
    box.dispatchEvent(new InputEvent("input", { inputType: "insertFromPaste", bubbles: true }));
    fireEvent.blur(box);   // no wait: a parent who taps away as soon as the words land
    await flush(); await flush();
    const edit = calls.find((c) => c.url.includes(`/cards/${evs[0].card_id}`) && c.body.includes('"edit"'));
    expect(edit, "the edit was sent").toBeTruthy();
    expect(JSON.parse(edit!.body).via_wispr).toBe(true);
  });
});


describe("a question cannot be emptied", () => {
  const open = async () => {
    localStorage.setItem("ek.deck", JSON.stringify(evs.map((c) => ({ ...c, parent_approved: true }))));
    localStorage.setItem("ek.account", JSON.stringify({ family: "ABCD1234", token: "tok-blank", nickname: "T" }));
    localStorage.setItem("ek.sheetId", JSON.stringify("sh-0000000000000009"));
    const edits: string[] = [];
    const before = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).includes("/cards/")) edits.push(String(init?.body ?? ""));
      return before(url, init);
    }));
    const { container } = mount();
    await flush();
    const card = container.querySelector<HTMLElement>("#cards .card-item")!;
    return { card, edits, boxes: card.querySelectorAll<HTMLTextAreaElement>(".edit-body textarea") };
  };
  it.each(["", "   "])("leaving it as %j puts the question back, sends nothing and keeps the approval", async (blank) => {
    const { card, edits, boxes } = await open();
    boxes[0].value = blank;
    fireEvent.blur(boxes[0]);
    await flush(); await flush();
    expect(boxes[0].value).toBe(evs[0].question_literal);
    expect(card.querySelector(".card-q")!.textContent).toBe(evs[0].question_literal);
    expect(card.className).toContain("approved");
    expect(edits).toEqual([]);
  });
  it("a changed question offers new clues, and never makes them unasked", async () => {
    const { card, boxes } = await open();
    expect(card.querySelector(".stale-hints")).toBeNull();
    boxes[0].value = evs[0].question_literal + " Explain.";
    fireEvent.blur(boxes[0]);
    await flush(); await flush();
    expect(card.querySelector(".stale-hints button")).not.toBeNull();
  });
  it("other fields may still be emptied", async () => {
    const { boxes } = await open();
    const example = boxes[2]; // question, answer words, example, then the sentence to finish
    example.value = "";
    fireEvent.blur(example);
    await flush();
    expect((JSON.parse(localStorage.getItem("ek.deck")!) as Card[])[0].scaffolding_ladder.rung_2_similar_example).toBe("");
  });
});

describe("Undo edit keeps the server's approval (B6)", () => {
  it("approve, edit, Undo: undo_edit and then approve are sent, in that order", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    localStorage.setItem("ek.deck", JSON.stringify(evs.map((c) => ({ ...c, parent_approved: true }))));
    localStorage.setItem("ek.account", JSON.stringify({ family: "ABCD1234", token: "tok-b6-test", nickname: "T" }));
    localStorage.setItem("ek.sheetId", JSON.stringify("sh-0000000000000006"));
    const calls: { url: string; body: string }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), body: String(init?.body ?? "") });
      return new Response(JSON.stringify(String(url).includes("/api/status") ? { ai: "not_configured" } : String(url).includes("/api/samples") ? [] : { warnings: [] }), { status: 200 });
    }));
    const { container } = mount();
    await flush();
    const card = () => container.querySelector<HTMLElement>("#cards .card-item")!;
    fireEvent.click(card().querySelector(".speak-field")!);
    const box = card().querySelector<HTMLTextAreaElement>(".edit-body textarea")!;
    box.value = "Why does a plant need the sun?";
    box.dispatchEvent(new InputEvent("input", { bubbles: true }));
    await act(async () => { vi.advanceTimersByTime(600); });
    fireEvent.blur(box);
    await flush(); await flush();
    const undo = [...card().querySelectorAll("button")].find((b) => b.textContent === "Undo edit");
    expect(undo, "the Undo button shows after editing an approved card").toBeTruthy();
    fireEvent.click(undo!);
    await flush(); await flush(); await flush();
    const actions = calls.filter((c) => c.url.includes(`/cards/${evs[0].card_id}`)).map((c) => JSON.parse(c.body).action);
    expect(actions.slice(-2)).toEqual(["undo_edit", "approve"]);
    vi.useRealTimers();
  });
});

describe("16+ page from /prep (B5)", () => {
  it("signed in as 16+, Make cards sends the page to the 16+ compile, starts the sheet and opens /study", async () => {
    localStorage.setItem("ek.account", JSON.stringify({ family: "ABCD1234", token: "tok-b5", nickname: "T" }));
    localStorage.setItem("ek.settings", JSON.stringify({ speaker: "older", ageBand: "18", confirmed: true }));
    const calls: { url: string; method: string; body: string }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), method: init?.method ?? "GET", body: String(init?.body ?? "") });
      const u = String(url);
      const reply = u.includes("/16plus/compile") ? { sheet_id: "sh-00000000000000b5", engine: "rules", links: [] }
        : u.includes("/api/status") ? { ai: "not_configured" } : u.includes("/api/samples") ? [] : {};
      return new Response(JSON.stringify(reply), { status: 200 });
    }));
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign, search: "", href: "http://localhost/prep", pathname: "/prep" });
    const { container } = mount();
    await flush();
    const box = container.querySelector<HTMLTextAreaElement>("#text")!;
    box.value = "The MPC determines the policy repo rate required to achieve the inflation target.";
    fireEvent.click(container.querySelector("#compile")!);
    await flush(); await flush(); await flush();
    const compile = calls.find((c) => c.url.endsWith("/api/sheets/16plus/compile"));
    expect(compile, "the 16+ compile was called").toBeTruthy();
    expect(JSON.parse(compile!.body).text).toMatch(/MPC/);
    expect(calls.some((c) => c.url.endsWith("/api/sheets/sh-00000000000000b5/start") && c.method === "POST")).toBe(true);
    expect(calls.some((c) => c.url.includes("/api/compile/text"))).toBe(false);
    expect(assign).toHaveBeenCalledWith("/study?sheet=sh-00000000000000b5&view=brief");
  });
});

describe("16+ upload from /prep", () => {
  it("signed in as 16+, an uploaded PDF goes to the 16+ file compile, not the under-16 cards", async () => {
    localStorage.setItem("ek.account", JSON.stringify({ family: "ABCD1234", token: "tok-up", nickname: "T" }));
    localStorage.setItem("ek.settings", JSON.stringify({ speaker: "older", ageBand: "18", confirmed: true }));
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const u = String(url);
      calls.push(u);
      const reply = u.includes("/16plus/compile-file") ? { sheet_id: "sh-00000000000000c1", engine: "model", links: [] }
        : u.includes("/api/status") ? { ai: "ready" } : u.includes("/api/samples") ? [] : {};
      return new Response(JSON.stringify(reply), { status: 200 });
    }));
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign, search: "", href: "http://localhost/prep", pathname: "/prep" });
    const { container } = mount();
    await flush();
    const input = container.querySelector<HTMLInputElement>("#file")!;
    Object.defineProperty(input, "files", { value: [new File(["%PDF"], "ch1.pdf", { type: "application/pdf" })] });
    fireEvent.change(input);
    await flush(); await flush(); await flush();
    expect(calls.some((u) => u.endsWith("/api/sheets/16plus/compile-file"))).toBe(true);
    expect(calls.some((u) => u.includes("/api/compile/file"))).toBe(false);
    expect(assign).toHaveBeenCalledWith("/study?sheet=sh-00000000000000c1&view=brief");
  });
});

describe("the 16-17 parent agreement names Google (doubts and voice)", () => {
  const saved = () => JSON.parse(localStorage.getItem("ek.settings") || "{}");
  const tick = (c: HTMLElement) => c.querySelector<HTMLInputElement>("#confirmed")!;
  const seed = (s: object) => localStorage.setItem("ek.settings", JSON.stringify({ speaker: "older", ageBand: "1617", ...s }));
  const sent = () => {
    localStorage.setItem("ek.account", JSON.stringify({ family: "ABCD1234", token: "tok-17", nickname: "T" }));
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), body: init?.body ? JSON.parse(String(init.body)) : {} });
      return new Response(String(url).includes("/samples") ? "[]" : "{}", { status: 200 });
    }));
    return () => calls.filter((c) => c.url.endsWith("/guardian-declaration")).map((c) => [c.body.given, c.body.covers_doubts]);
  };

  it("an older tick shows as unticked, and the text names Google for both", async () => {
    seed({ confirmed: true });
    const { container } = mount();
    await flush();
    expect(tick(container).checked).toBe(false);
    expect(container.querySelector(".age-note")!.textContent).toMatch(/Google's AI/);
    expect(container.querySelector("#voiceNote1617")!.textContent).toMatch(/natural voice/);
  });

  it("ticking sends the agreement, unticking withdraws it", async () => {
    seed({ confirmed: false });
    const declared = sent();
    const { container } = mount();
    await flush();
    fireEvent.click(tick(container));
    expect(saved()).toMatchObject({ confirmed: true, agreed1617: true });
    fireEvent.click(tick(container));
    await flush();
    expect(saved()).toMatchObject({ confirmed: false, agreed1617: false });
    expect(declared()).toEqual([[true, true], [false, false]]);
  });

  it("a tick made for 18+ does not carry over to 16-17", async () => {
    seed({ ageBand: "18", confirmed: true });
    const { container } = mount();
    await flush();
    expect(tick(container).checked).toBe(true);
    fireEvent.click(container.querySelector("#age1617")!);
    expect(tick(container).checked).toBe(false);
  });
});

describe("access code missing", () => {
  const server = (status: object) => vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(
    String(url).includes("/api/status") ? status : String(url).includes("/api/check") ? { warnings: [] } : []), { status: 200 })));

  it("the bar with Start and Preview says so, and where to enter it, for 16+ too", async () => {
    server({ ai: "locked", needs_code: true });
    localStorage.setItem("ek.deck", JSON.stringify(evs));
    localStorage.setItem("ek.settings", JSON.stringify({ speaker: "older", confirmed: true, ageBand: "18" }));
    const { container } = mount();
    await flush(); await flush();
    const note = container.querySelector<HTMLElement>(".prep-bar #codeNote")!;
    expect(note.hidden).toBe(false);
    expect(note.textContent).toBe("To use our speech service, enter the access code in Settings.");
  });

  it("no line when speech is ready", async () => {
    localStorage.setItem("ek.deck", JSON.stringify(evs));
    server({ ai: "ready" });
    const { container } = mount();
    await flush(); await flush();
    expect(container.querySelector<HTMLElement>("#codeNote")!.hidden).toBe(true);
  });
});
