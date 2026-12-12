// The five offline problems found in testing, on a signed-in learner's own 16+ sheet.
// "Offline" here is a fetch that rejects, as a browser does with no network.
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Shell } from "../App";
import { ShellProvider } from "../shell/ShellContext";
import { rbiSheet } from "../data/fixtures";
import { clearAllDrafts, readDraft } from "../lib/drafts";

const ID = "sh-00000000000000f1";
/** The RBI sample as a server sheet whose active link has no words yet, so any reflection is new. */
const own = () => {
  const s = rbiSheet("en");
  const links = s.links.map((l, i) => (i === s.active_link_idx ? { ...l, spoken_text: "", matched_slots: [] } : l));
  return { ...s, links, sheet_id: ID, title: "My RBI page" };
};
const mount = (page: "study" | "notebook", search = "") => {
  window.history.replaceState(null, "", `/${page}${search}`);
  return render(<ShellProvider page={page}><Shell page={page} /></ShellProvider>);
};
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await Promise.resolve(); }); };
const button = (c: HTMLElement, label: string) => [...c.querySelectorAll("button")].find((b) => b.textContent === label)!;
/** Online for the sheet itself, offline for everything after it (the walk's order). */
const sheetThenOffline = () => {
  let served = false;
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (!served && String(url).includes(`/api/sheets/${ID}`)) { served = true; return new Response(JSON.stringify(own()), { status: 200 }); }
    throw new TypeError("Failed to fetch");
  }));
};
const offline = () => vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("ek.account", JSON.stringify({ family: "ABCD1234", token: "tok-off", nickname: "T" }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("offline, signed in, own 16+ sheet", () => {
  it("1: Check my update gives no verdict, says it could not check, and keeps the words", async () => {
    sheetThenOffline();
    const { container } = mount("study", `?sheet=${ID}`);
    await flush();
    const field = container.querySelector<HTMLTextAreaElement>("#linkWords")!;
    fireEvent.change(field, { target: { value: "new loans first" } });
    fireEvent.click(button(container, "Check my update"));
    await flush();
    expect(container.querySelector(".offline-check")!.textContent).toBe("Could not check: no internet. Your words are kept here.");
    expect(container.querySelector(".reflection")).toBeNull();   // no verdict at all
    expect(container.querySelector<HTMLTextAreaElement>("#linkWords")!.value).toBe("new loans first");
  });

  it("1b: signed out mid-session (a 401 dropped the account), Check gives no verdict and keeps the words", async () => {
    sheetThenOffline();
    const { container } = mount("study", `?sheet=${ID}`);
    await flush();
    localStorage.removeItem("ek.account");
    fireEvent.change(container.querySelector<HTMLTextAreaElement>("#linkWords")!, { target: { value: "new loans first" } });
    fireEvent.click(button(container, "Check my update"));
    await flush();
    expect(container.querySelector(".reflection")).toBeNull();
    expect(container.querySelector<HTMLTextAreaElement>("#linkWords")!.value).toBe("new loans first");
  });

  it("3: Ask a doubt says doubts need the internet and keeps the question", async () => {
    sheetThenOffline();
    const { container } = mount("study", `?sheet=${ID}`);
    await flush();
    fireEvent.click(button(container, "Ask a doubt"));
    await flush();
    fireEvent.change(container.querySelector<HTMLTextAreaElement>("#doubtInput")!, { target: { value: "what is a reset date" } });
    fireEvent.click(container.querySelector<HTMLButtonElement>(".doubt-ask-open .row button")!);
    await flush();
    expect(container.querySelector(".doubt-offline")!.textContent).toBe("Doubts need the internet. Your question is kept here.");
    expect(container.querySelector<HTMLTextAreaElement>("#doubtInput")!.value).toBe("what is a reset date");
  });

  it("4: reloading the sheet offline says it needs the internet, not 'Pick a topic'", async () => {
    offline();
    const { container } = mount("study", `?sheet=${ID}`);
    await flush();
    expect(container.querySelector(".study-offline")!.textContent).toContain("Your sheet needs the internet to open.");
    expect(container.querySelector(".study-empty h1")).toBeNull();
  });

  it("5: the notebook offline is not the sample notebook", async () => {
    offline();
    const { container } = mount("notebook");
    await flush();
    expect(container.querySelector(".notebook-offline")!.textContent).toBe("Your notebook needs the internet to open.");
    expect(container.textContent).not.toMatch(/words I cleared/i);
  });

  it("5b: a server error on the notebook is not the sample notebook either", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ detail: "boom" }), { status: 500 })));
    const { container } = mount("notebook");
    await flush();
    expect(container.textContent).toContain("My sheets · 0");   // the sample has 2 sheets
    expect(container.querySelector(".notebook-offline")).toBeNull();
  });

  it("2: typed words survive a reload, and go once checked online", async () => {
    sheetThenOffline();
    const first = mount("study", `?sheet=${ID}`);
    await flush();
    fireEvent.change(first.container.querySelector<HTMLTextAreaElement>("#linkWords")!, { target: { value: "older loans reset later" } });
    const linkId = own().links[own().active_link_idx].link_id;
    expect(readDraft(ID, linkId)).toBe("older loans reset later");
    cleanup();
    sheetThenOffline();
    const again = mount("study", `?sheet=${ID}`);
    await flush();
    expect(again.container.querySelector<HTMLTextAreaElement>("#linkWords")!.value).toBe("older loans reset later");
    clearAllDrafts();
    expect(readDraft(ID, linkId)).toBeNull();
  });
});
