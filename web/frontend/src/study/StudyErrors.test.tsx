// What a signed-in learner sees on /study when the server answers with an error (not offline: see StudyOffline).
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Shell } from "../App";
import { ShellProvider } from "../shell/ShellContext";
import { rbiSheet } from "../data/fixtures";
import type { Sheet } from "../lib/workbook";

const ID = "sh-00000000000000e1";
const own = (): Sheet => ({ ...rbiSheet("en"), sheet_id: ID, title: "My RBI page" });
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const mount = () => {
  window.history.replaceState(null, "", `/study?sheet=${ID}`);
  return render(<ShellProvider page="study"><Shell page="study" /></ShellProvider>);
};
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await Promise.resolve(); }); };
const button = (c: HTMLElement, label: string) => [...c.querySelectorAll("button")].find((b) => b.textContent === label)!;
/** The sheet loads; `answer` gives the server's reply to everything else. */
const serve = (answer: (url: string) => Response, sheet = own()) => vi.stubGlobal("fetch", vi.fn(async (url: string) =>
  String(url).endsWith(`/api/sheets/${ID}`) ? reply(sheet) : answer(String(url))));

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("ek.account", JSON.stringify({ family: "ABCD1234", token: "tok-err", nickname: "T" }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("a doubt the server could not take", () => {
  const ask = async (status: number) => {
    serve((url) => (url.includes("/doubt") ? reply({ detail: "x" }, status) : reply({})));
    const { container } = mount();
    await flush();
    fireEvent.click(button(container, "Ask a doubt"));
    await flush();
    fireEvent.change(container.querySelector<HTMLTextAreaElement>("#doubtInput")!, { target: { value: "what is a reset date" } });
    fireEvent.click(container.querySelector<HTMLButtonElement>(".doubt-ask-open .row button")!);
    await flush();
    return container;
  };
  it.each([429, 500, 503])("%i: says so and keeps the question", async (status) => {
    const c = await ask(status);
    expect(c.querySelector(".doubt-failed")?.textContent).toBe("This did not save. Your words are still here. Please try again.");
    expect(c.querySelector(".doubt-offline")).toBeNull();
    expect(c.querySelector<HTMLTextAreaElement>("#doubtInput")!.value).toBe("what is a reset date");
  });
  it("409 (a doubt is already open) stays quiet, as before", async () => {
    expect((await ask(409)).querySelector(".doubt-failed, .doubt-offline")).toBeNull();
  });
});

describe("asking another doubt", () => {
  it("closes the open doubt on the server first, so the next one is not refused", async () => {
    const urls: string[] = [];
    serve((url) => {
      urls.push(url);
      return url.endsWith("/doubt") ? reply({ doubt: { doubt_id: "d1", question_text: "what is a reset date", short_answer: "A date.", example: "", saved_to_glossary: false } })
        : reply({});
    });
    const { container } = mount();
    await flush();
    fireEvent.click(button(container, "Ask a doubt"));
    await flush();
    fireEvent.change(container.querySelector<HTMLTextAreaElement>("#doubtInput")!, { target: { value: "what is a reset date" } });
    fireEvent.click(container.querySelector<HTMLButtonElement>(".doubt-ask-open .row button")!);
    await flush(); await flush();
    fireEvent.click(button(container, "Ask another doubt"));
    await flush(); await flush();
    expect(urls.some((u) => u.endsWith("/resume")), "the open doubt was closed on the server").toBe(true);
    expect(container.querySelector("#doubtInput"), "the box for the next doubt is open").toBeTruthy();
  });
});

describe("a link left paused by an open doubt", () => {
  it("offers the way back, which closes the doubt on the server", async () => {
    const urls: string[] = [];
    const base = own();
    const paused: Sheet = { ...base, links: base.links.map((l, i) => (i === base.active_link_idx ? { ...l, paused_by_doubt_id: "d9" } : l)) };
    serve((url) => { urls.push(url); return reply({}); }, paused);
    const { container } = mount();
    await flush(); await flush();
    expect(container.querySelector(".pause-banner")).toBeTruthy();
    fireEvent.click(button(container, "Back to the link"));
    await flush(); await flush();
    expect(urls.some((u) => u.endsWith("/resume"))).toBe(true);
    expect(container.querySelector(".pause-banner")).toBeNull();
  });
});

describe("the learner's own sheet when the server fails", () => {
  const open = async (status: number) => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => (String(url).endsWith(`/api/sheets/${ID}`) ? reply({ detail: "x" }, status) : reply({}))));
    const { container } = mount();
    await flush();
    return container;
  };
  it.each([429, 500, 503])("%i: says the server is not reachable, not 'Pick a topic'", async (status) => {
    const c = await open(status);
    expect(c.querySelector(".study-down [role=status]")?.textContent).toBe("Server not reachable");
    expect(c.querySelector(".study-empty h1")).toBeNull();
  });
  it("404 (no such sheet) still offers a topic", async () => {
    const c = await open(404);
    expect(c.querySelector(".study-empty h1")).not.toBeNull();
    expect(c.querySelector(".study-down")).toBeNull();
  });
});

describe("a step saved partly", () => {
  const withStatus = (active: number, ...status: Sheet["links"][number]["status"][]): Sheet =>
    ({ ...own(), active_link_idx: active, links: own().links.map((l, i) => ({ ...l, status: status[i] })) });
  const words = (c: HTMLElement, sel: string) => [...c.querySelectorAll(sel)].map((e) => e.textContent);
  it("reads Partial beside the one step that is Now, on the strip and in the plan", async () => {
    serve(() => reply({}), withStatus(2, "done", "partial", "now", "next"));
    const { container } = mount();
    await flush();
    expect(words(container, ".spine-state")).toEqual(["Done", "Partial", "Now", "Next"]);
    expect(container.querySelectorAll("[aria-current=step]")).toHaveLength(1);
    cleanup();
    window.history.replaceState(null, "", `/study?sheet=${ID}&view=brief`);
    const plan = render(<ShellProvider page="study"><Shell page="study" /></ShellProvider>).container;
    await flush();
    expect(words(plan, ".plan-name .tag")).toEqual(["Done", "Partial", "Now", "Next"]);
    expect(plan.querySelector(".brief-start")!.textContent).toContain("3");   // Start opens the step that is Now
  });
  it("is Now again once the learner is back on it", async () => {
    serve(() => reply({}), withStatus(1, "done", "partial", "done", "done"));
    const { container } = mount();
    await flush();
    expect(words(container, ".spine-state")).toEqual(["Done", "Now", "Done", "Done"]);
  });
});

describe("the notebook with a partly saved step", () => {
  it("names the step Resume opens, not the earlier partly saved one", async () => {
    const sheet = { ...own(), status: "in_progress" as const, active_link_idx: 2,
      links: own().links.map((l, i) => ({ ...l, status: (["done", "partial", "now", "next"] as const)[i] })) };
    vi.stubGlobal("fetch", vi.fn(async (url: string) => reply(String(url).includes("/api/notebook")
      ? { sheets: [sheet], revisit_links: [], glossary_words: [], resume_sheet: sheet } : {})));
    window.history.replaceState(null, "", "/notebook");
    const { container } = render(<ShellProvider page="notebook"><Shell page="notebook" /></ShellProvider>);
    await flush();
    expect(container.querySelector(".notebook-card .btn-primary")!.textContent).toBe("Resume Link 3");
  });
});

describe("words typed after the sign-in ended", () => {
  it("stay on screen but are not stored for the next person", async () => {
    serve(() => reply({ detail: "signed out" }, 401));
    const { container } = mount();
    await flush();
    const box = () => container.querySelector<HTMLTextAreaElement>("#linkWords")!;
    fireEvent.change(box(), { target: { value: "new loans first" } });
    fireEvent.click(button(container, "Check my update"));
    await flush();
    fireEvent.change(box(), { target: { value: "new loans first, old ones later" } });
    expect(box().value).toBe("new loans first, old ones later");
    expect(Object.keys(localStorage).filter((k) => k.startsWith("ek.draft."))).toEqual([]);
  });
});

describe("the doubt box takes the words without a tap (Wispr Flow types into whatever has focus)", () => {
  const open = async () => {
    serve(() => reply({}));
    const { container } = mount();
    await flush();
    fireEvent.click(button(container, "Ask a doubt"));
    await flush();
    return container;
  };
  it("has the focus as soon as it opens", async () => {
    const c = await open();
    expect(document.activeElement).toBe(c.querySelector("#doubtInput"));
  });
  it("closing it gives the focus back to the answer box", async () => {
    const c = await open();
    fireEvent.click(button(c, "Back to the link"));
    await flush();
    expect(c.querySelector("#doubtInput")).toBeNull();
    expect(document.activeElement).toBe(c.querySelector("#linkWords"));
  });
});

describe("a 16+ sheet that was made but never started", () => {
  it("is started when the learner opens it, so the first answer is not refused", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url);
      calls.push(`${init?.method ?? "GET"} ${u}`);
      return u.endsWith(`/api/sheets/${ID}`) ? reply({ ...own(), status: "prep" }) : reply({});
    }));
    mount();
    await flush();
    expect(calls).toContain(`POST /api/sheets/${ID}/start`);
  });
  it("is left alone when it is already in progress", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url);
      calls.push(`${init?.method ?? "GET"} ${u}`);
      return u.endsWith(`/api/sheets/${ID}`) ? reply({ ...own(), status: "in_progress" }) : reply({});
    }));
    mount();
    await flush();
    expect(calls.some((c) => c.endsWith("/start"))).toBe(false);
  });
});
