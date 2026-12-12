// /study (A6, A7) on fixtures: the plan says Done / Now / Next in words, one idea open at a time, and the
// workbench checks the learner's own words without ever putting the answer key on the page.
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Shell } from "../App";
import { ShellProvider } from "../shell/ShellContext";
import { rbiSheet } from "../data/fixtures";

const mount = (search: string) => {
  window.history.replaceState(null, "", `/study${search}`);
  return render(<ShellProvider page="study"><Shell page="study" /></ShellProvider>);
};
const flush = () => act(async () => { await Promise.resolve(); });
beforeEach(() => localStorage.clear());
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("/study", () => {
  it("A6: the plan in words and one idea open at a time", async () => {
    const { container } = mount("?sheet=rbi-repo&view=brief");
    expect([...container.querySelectorAll(".plan-name .tag")].map((e) => e.textContent)).toEqual(["Done", "Done", "Now", "Next"]);
    expect(container.querySelectorAll(".idea-card")).toHaveLength(1);
    fireEvent.click(container.querySelectorAll<HTMLButtonElement>(".idea-closed")[0]);
    await flush();
    expect(container.querySelector(".idea-card .idea-title")!.textContent).toBe("Bank borrowing cost");
  });

  it("A7: one part missing, then both parts in the learner's words finish the link; no answer key on the page", async () => {
    const { container } = mount("?sheet=rbi-repo");
    expect(container.querySelector("#linkPrompt")!.textContent).toMatch(/brand-new loans/);
    expect(container.querySelector(".reflection .refl-head")!.textContent).toBe("One part missing");
    const field = container.querySelector<HTMLTextAreaElement>("#linkWords")!;
    fireEvent.change(field, { target: { value: "New loans get the higher rate first. Older loans change at their reset date." } });
    const check = [...container.querySelectorAll("button")].find((b) => b.textContent === "Check my update")!;
    fireEvent.click(check);
    await flush();
    expect(container.querySelector(".fb .fb-head")!.textContent).toBe("Done. You connected new loans first and old loans on their set date.");
    fireEvent.click([...container.querySelectorAll("button")].find((b) => b.textContent === "Next link")!);
    await flush();
    expect([...container.querySelectorAll(".spine-state")].map((e) => e.textContent)).toEqual(["Done", "Done", "Done", "Now"]);
    const link = rbiSheet("en").links[2];
    const html = document.body.innerHTML;
    for (const p of link.forbidden_answer_phrases) expect(html).not.toContain(p);
    for (const s of link.expected_slots) expect(html).not.toContain(s.label);
  });

  it("an unknown sheet gives a way forward, not a blank page", () => {
    const { container } = mount("?sheet=nope");
    expect(container.querySelector(".study-empty h1")!.textContent).toBe("Pick a topic to study");
  });
});


describe("/study, the learner's own sheet (B2)", () => {
  it("a signed-in learner's own sheet id is read from the server and opens", async () => {
    const own = { ...rbiSheet("en"), sheet_id: "sh-00000000000000b2", title: "My RBI page" };
    localStorage.setItem("ek.account", JSON.stringify({ family: "ABCD1234", token: "tok-b2", nickname: "T" }));
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => new Response(JSON.stringify(
      String(url).includes("/api/sheets/sh-00000000000000b2") ? own : {}), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const { container } = mount("?sheet=sh-00000000000000b2&view=brief");
    await flush(); await flush(); await flush();
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes("/api/sheets/sh-00000000000000b2"))).toBe(true);
    expect(container.querySelector("#studyTitle")!.textContent).toBe("My RBI page");
  });

  it("signed out, an unknown id shows the empty page, not a crash", async () => {
    const { container } = mount("?sheet=sh-00000000000000b3");
    await flush(); await flush();
    expect(container.querySelector(".study-empty")).not.toBeNull();
  });
});

describe("/study keeps a server sheet's steps on the server (test5, section 6)", () => {
  const ID = "sh-00000000000000c5";
  const own = { ...rbiSheet("en"), sheet_id: ID, title: "My RBI page" };
  const active = own.links[own.active_link_idx].link_id;
  const button = (c: HTMLElement, re: RegExp) => [...c.querySelectorAll("button")].find((b) => re.test(b.textContent || ""))!;
  const serve = (attempt: { status: number; body: object }) => {
    localStorage.setItem("ek.account", JSON.stringify({ family: "ABCD1234", token: "tok-c5", nickname: "T" }));
    const calls: { url: string; body: string }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url); calls.push({ url: u, body: String(init?.body ?? "") });
      if (u.includes("/attempt")) return new Response(JSON.stringify(attempt.body), { status: attempt.status });
      return new Response(JSON.stringify(own), { status: 200 });
    }));
    return calls;
  };
  const open = async () => { const r = mount(`?sheet=${ID}`); await flush(); await flush(); await flush(); return r.container; };

  it("Save partial is sent to the server before the link moves on", async () => {
    const calls = serve({ status: 200, body: {} });
    const c = await open();
    fireEvent.change(c.querySelector("#linkWords")!, { target: { value: "money gets dearer" } });
    fireEvent.click(button(c, /Save partial/));
    await flush(); await flush();
    const sent = calls.find((x) => x.url.endsWith(`/api/sheets/${ID}/links/${active}/save-partial`));
    expect(sent, "save-partial was sent").toBeTruthy();
    expect(JSON.parse(sent!.body).text).toBe("money gets dearer");
    expect(c.querySelector(".not-saved")).toBeNull();
  });

  it("opening a clue sends the rung to the server", async () => {
    const calls = serve({ status: 200, body: {} });
    const c = await open();
    fireEvent.click(button(c, /Need a clue/));
    await flush(); await flush();
    const sent = calls.find((x) => x.url.endsWith(`/api/sheets/${ID}/links/${active}/clue`));
    expect(sent, "the clue rung was sent").toBeTruthy();
    expect(JSON.parse(sent!.body).rung).toBe(own.links[own.active_link_idx].max_clue_rung + 1);
  });

  it("a 409 on Check is not shown as success: the words stay, one calm line, the link does not move", async () => {
    serve({ status: 409, body: { detail: "This link is not active." } });
    const c = await open();
    const before = [...c.querySelectorAll(".spine-state")].map((e) => e.textContent);
    const words = "New loans get the higher rate first. Older loans change at their reset date.";
    fireEvent.change(c.querySelector("#linkWords")!, { target: { value: words } });
    fireEvent.click(button(c, /^Check my update$/));
    await flush(); await flush();
    expect(c.querySelector(".not-saved")!.textContent).toBe("This did not save. Your words are still here. Please try again.");
    expect([...c.querySelectorAll(".spine-state")].map((e) => e.textContent)).toEqual(before);
    expect(c.querySelector<HTMLTextAreaElement>("#linkWords")!.value).toBe(words);
  });

  it("offline (the request never reaches the server), Check throws OfflineError: no on-device verdict (OFFLINE_TEST_r5 #1)", async () => {
    localStorage.setItem("ek.account", JSON.stringify({ family: "ABCD1234", token: "tok-c5", nickname: "T" }));
    const { checkLinkAsync, OfflineError } = await import("../data");
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    const link = own.links[own.active_link_idx];
    await expect(checkLinkAsync(ID, link, "New loans get the higher rate first. Older loans change at their reset date."))
      .rejects.toBeInstanceOf(OfflineError);
  });
});

describe("/study: a link saved as partial can still be finished (test5)", () => {
  it("after the last link is done, the learner is taken back to the partial link, and the sheet then finishes", async () => {
    const sheet = rbiSheet("en");
    const button = (c: HTMLElement, re: RegExp) => [...c.querySelectorAll("button")].find((b) => re.test(b.textContent || ""))!;
    const { container: c } = mount("?sheet=rbi-repo");
    const third = sheet.links[2], fourth = sheet.links[3];
    expect(c.querySelector("#linkPrompt")!.textContent).toBe(third.prompt);
    fireEvent.click(button(c, /Save partial/));
    await flush();
    expect(c.querySelector("#linkPrompt")!.textContent).toBe(fourth.prompt);
    // Link 4 has no expected parts, so any words of the learner's finish it.
    const say = (l: typeof fourth) => l.expected_slots.map((s) => s.keywords[0]).join(" and ") || "people spend less slowly";
    fireEvent.change(c.querySelector("#linkWords")!, { target: { value: say(fourth) } });
    fireEvent.click(button(c, /^Check my update$/));
    await flush(); await flush();
    fireEvent.click([...c.querySelectorAll("button")].find((b) => b.textContent === "Next link")!);
    await flush();
    expect(c.querySelector("#linkPrompt")!.textContent, "back on the partial link").toBe(third.prompt);
    fireEvent.change(c.querySelector("#linkWords")!, { target: { value: say(third) } });
    fireEvent.click(button(c, /^Check my update$/));
    await flush(); await flush();
    // B-A6: nothing is left to open, so the card says so and its button goes to the draft (it used to say "Next link").
    expect([...c.querySelectorAll("button")].some((b) => b.textContent === "Next link"), "no next link to open").toBe(false);
    fireEvent.click([...c.querySelectorAll("button")].find((b) => b.textContent === "See your draft")!);
    await flush();
    expect(c.querySelector("h1")!.textContent, "the draft opens").toBe("Your draft");
  });
});

describe("/study: one link's state never leaks into the next (test5)", () => {
  const button = (c: HTMLElement, re: RegExp) => [...c.querySelectorAll("button")].find((b) => re.test(b.textContent || ""))!;
  const words = "New loans get the higher rate first. Older loans change at their reset date.";

  it("Take a break opens the break card, and coming back keeps the words", async () => {
    const { container: c } = mount("?sheet=rbi-repo");
    fireEvent.change(c.querySelector("#linkWords")!, { target: { value: words } });
    fireEvent.click(button(c, /break/i));
    await flush();
    expect(c.querySelector("#breakTitle"), "the break card").toBeTruthy();
    fireEvent.click(c.querySelector<HTMLButtonElement>(".study-break button")!);
    await flush();
    expect(c.querySelector<HTMLTextAreaElement>("#linkWords")!.value).toBe(words);
  });

  it("after a correct check, the next link opens with no words, no feedback and no clues", async () => {
    const { container: c } = mount("?sheet=rbi-repo");
    fireEvent.click(button(c, /Need a clue/));
    fireEvent.change(c.querySelector("#linkWords")!, { target: { value: words } });
    fireEvent.click(button(c, /^Check my update$/));
    await flush(); await flush();
    fireEvent.click([...c.querySelectorAll("button")].find((b) => b.textContent === "Next link")!);
    await flush();
    expect(c.querySelector("#linkPrompt")!.textContent).toBe(rbiSheet("en").links[3].prompt);
    expect(c.querySelector<HTMLTextAreaElement>("#linkWords")!.value).toBe("");
    expect(c.querySelector(".reflection")).toBeNull();
    expect(c.querySelector(".clue-list")).toBeNull();
  });
});

describe("/study: the receipt and the 16-17 Wispr note (B9, B12)", () => {
  const ID = "sh-00000000000000b9";
  const serve = (sheet: object, draft: object) => {
    localStorage.setItem("ek.account", JSON.stringify({ family: "ABCD1234", token: "tok-b9", nickname: "T" }));
    vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(String(url).endsWith("/draft") ? draft : sheet), { status: 200 })));
  };
  const open = async (search: string) => { const r = mount(search); await flush(); await flush(); await flush(); await flush(); return r.container; };

  it("the receipt shows the server's doubts, words and tries as the page opens, and tags a partial link", async () => {
    const sheet = { ...rbiSheet("en"), sheet_id: ID };
    sheet.links = sheet.links.map((l, i) => ({ ...l, status: i === 1 ? "partial" as const : "done" as const }));
    serve(sheet, { sentences: [], verified: true, doubt_count: 2, words_saved: 1, path: sheet.links.map((l, i) => (
      { link_id: l.link_id, label: l.label, status: l.status, clue_used: false, max_clue_rung: 0, tries: i === 0 ? 3 : 1 })) });
    const c = await open(`?sheet=${ID}&view=draft`);
    const items = [...c.querySelectorAll(".receipt-item")].map((e) => e.textContent);
    expect(items).toHaveLength(6);
    expect(items[0]).toContain("3 tries");
    expect(items[1]).toContain("Partial");
    expect(items[2]).not.toMatch(/tr(y|ies)|Partial/);      // one try is not worth a count
    expect(items.slice(4)).toEqual(["Doubts asked: 2", "Words saved: 1"]);
  });

  it("a 16-17 learner sees the 18+ note in place of the Wispr help, and can still type", async () => {
    serve({ ...rbiSheet("en"), sheet_id: ID, learner_18_plus: false }, {});
    const c = await open(`?sheet=${ID}`);
    const box = c.querySelector<HTMLTextAreaElement>("#linkWords")!;
    expect(c.querySelector("#linkWords-help")!.textContent).toBe("Wispr Flow is for learners of 18 and over.");
    expect(box.placeholder).not.toMatch(/Wispr/);
    fireEvent.change(box, { target: { value: "typed words" } });
    expect(box.value).toBe("typed words");
  });

  it("an 18+ learner keeps the Wispr help", async () => {
    serve({ ...rbiSheet("en"), sheet_id: ID, learner_18_plus: true }, {});
    expect((await open(`?sheet=${ID}`)).querySelector("#linkWords-help")!.textContent).toMatch(/Speak naturally/);
  });
});
