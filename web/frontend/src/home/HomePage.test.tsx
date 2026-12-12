// A1 / A1r: the returning card appears only when there is something to resume, and (Neon, 11 Dec)
// its button follows the deck: questions left to approve open /prep; a fully approved deck continues on /child.
import { cleanup, render } from "@testing-library/react";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rbiSheet } from "../data/fixtures";
import evsDeck from "../../../samples/class4_evs.json";
import { Shell } from "../App";
import { ShellProvider } from "../shell/ShellContext";
import type { Card } from "../lib/storage";

const evs = (evsDeck as unknown as { cards: Card[] }).cards;
const mount = () => render(<ShellProvider page="home"><Shell page="home" /></ShellProvider>);
beforeEach(() => localStorage.clear());
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("A1 home", () => {
  it("first visit: the hero, three samples, no resume card, no notebook button", () => {
    const { container } = mount();
    expect(container.querySelector("#homeTitle")!.textContent).toMatch(/small steps/);
    expect(container.querySelectorAll(".sample-card")).toHaveLength(3);
    expect(container.querySelector("#resumeAction")).toBeNull();
    expect(container.querySelector(".bar-notebook")).toBeNull();
    expect(container.querySelector('a[href="/prep?sample=class4-evs"]')).not.toBeNull();
  });

  it("A1r with questions left to approve: 'Review questions — N left to approve' opens /prep", () => {
    localStorage.setItem("ek.deck", JSON.stringify(evs.map((c, i) => ({ ...c, parent_approved: i === 0 }))));
    const { container } = mount();
    const a = container.querySelector<HTMLAnchorElement>("#resumeAction")!;
    expect(a.textContent).toBe("Review questions — 2 left to approve");
    expect(a.getAttribute("href")).toBe("/prep");
    expect(container.querySelector(".resume-card .tag")!.textContent).toBe("In progress · Now");
  });

  it("A1r with a locked (fully approved) deck: 'Continue' opens /child", () => {
    localStorage.setItem("ek.deck", JSON.stringify(evs.map((c) => ({ ...c, parent_approved: true }))));
    const { container } = mount();
    const a = container.querySelector<HTMLAnchorElement>("#resumeAction")!;
    expect(a.textContent).toBe("Continue");
    expect(a.getAttribute("href")).toBe("/child");
  });

  it("A1r signed in with no deck: the in-progress 16+ sheet comes from the server (B4)", async () => {
    const own = { ...rbiSheet("en"), sheet_id: "sh-00000000000000b4", title: "My RBI page", status: "in_progress" };
    localStorage.setItem("ek.account", JSON.stringify({ family: "ABCD1234", token: "tok-b4", nickname: "T" }));
    const fetchMock = vi.fn(async (url: string) => new Response(JSON.stringify(String(url).includes("/api/notebook")
      ? { resume_sheet: own, sheets: [own], revisit_links: [], glossary_words: [] } : {}), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const { container } = mount();
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes("/api/notebook"))).toBe(true);
    const a = container.querySelector<HTMLAnchorElement>("#resumeAction")!;
    expect(a.getAttribute("href")).toBe("/study?sheet=sh-00000000000000b4");
  });
});

describe("A1r a 16+ learner with an old question deck on this device", () => {
  it("resumes their own 16+ sheet, not the under-16 deck", async () => {
    const own = { ...rbiSheet("en"), sheet_id: "sh-00000000000000b9", title: "My chemistry page", status: "in_progress" };
    localStorage.setItem("ek.account", JSON.stringify({ family: "ABCD1234", token: "tok-b9", nickname: "T" }));
    localStorage.setItem("ek.settings", JSON.stringify({ speaker: "older", ageBand: "18", confirmed: true }));
    localStorage.setItem("ek.deck", JSON.stringify(evs.map((c) => ({ ...c, parent_approved: false }))));
    vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(String(url).includes("/api/notebook")
      ? { resume_sheet: own, sheets: [own], revisit_links: [], glossary_words: [] } : {}), { status: 200 })));
    const { container } = mount();
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(container.querySelector<HTMLAnchorElement>("#resumeAction")!.getAttribute("href")).toBe("/study?sheet=sh-00000000000000b9");
  });
});

describe("signed-in dashboard", () => {
  it("shows the family's own dashboard, not the marketing hero, and the signed-out Home keeps the hero", async () => {
    localStorage.clear();
    const signedOut = render(<ShellProvider page="home"><Shell page="home" /></ShellProvider>);
    expect(signedOut.container.querySelector("#dashboard")).toBeNull();
    expect(signedOut.container.querySelector("#homeTitle")).not.toBeNull();
    signedOut.unmount();
    localStorage.setItem("ek.account", JSON.stringify({ family: "ABCD1234", token: "tok-dash", nickname: "T" }));
    vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(String(url).includes("/api/sessions")
      ? { family: "ABCD1234", kind: "parent", expires: "", nickname: "Chiku", profile: {}, changes: [],
          sessions: [{ startedAt: "2026-12-11T10:00:00Z", lang: "en", meta: {}, notes: {}, entries: [{ question: "old", answer: "x", rung: 0, helps: 0 }] },
            { startedAt: "2026-12-12T10:00:00Z", lang: "en", meta: {}, notes: {},
              entries: [{ question: "q1", answer: "a", rung: 0, helps: 0 }, { question: "q2", answer: "b", rung: 1, helps: 1 }, { question: "q3", answer: "" }] }] }
      : { sheets: [], revisit: [], glossary: [], resume_sheet: null }), { status: 200 })));
    const { container } = render(<ShellProvider page="home"><Shell page="home" /></ShellProvider>);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(container.querySelector("#homeTitle")).toBeNull();
    expect(container.querySelector("#dashTitle")!.textContent).toBe("Welcome back, Chiku");
    expect(container.querySelector("#dashboard")!.textContent).toContain("2 of 3 answered, 1 on their own.");
    for (const id of ["dashStart", "dashProgress", "dashNotebook", "dashSheet"]) expect(container.querySelector(`#${id}`), id).not.toBeNull();
    vi.unstubAllGlobals();
  });
});
