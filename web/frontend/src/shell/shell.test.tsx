import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Shell } from "../App";
import { ShellProvider, readComfort } from "./ShellContext";

const mount = (page: "parent" | "child") => render(<ShellProvider page={page}><Shell page={page} /></ShellProvider>);
const setSettings = (s: object) => localStorage.setItem("ek.settings", JSON.stringify(s));

beforeEach(() => { localStorage.clear(); document.documentElement.removeAttribute("data-theme"); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("comfort storage (shared with r3/ui)", () => {
  it("defaults: paper, pictures on, shield on, patience 4, toggles off", () => {
    expect(readComfort()).toEqual({ mute: false, slower: false, still: false, theme: "paper", pictures: true, tapShield: true, patience: 4 });
  });
  it("reads ek.mute / ek.slower / ek.still and the ek.settings fields", () => {
    localStorage.setItem("ek.slower", "true");
    localStorage.setItem("ek.still", "true");
    setSettings({ theme: "slate", pictures: false, tapShield: false, patience: 7 });
    expect(readComfort()).toMatchObject({ slower: true, still: true, theme: "slate", pictures: false, tapShield: false, patience: 7 });
  });
});

describe("app bar", () => {
  it("parent page: brand, .lang toggle, one-tap Settings, #status and #onlineState, no comfort button", () => {
    const { container } = mount("parent");
    expect(container.querySelector(".lang [aria-pressed=true]")?.textContent).toBe("English");
    expect(container.querySelector("#status[role=status]")).not.toBeNull();
    expect(container.querySelector("#onlineState[role=status]")).not.toBeNull();
    expect(screen.queryByText("Sound and comfort")).toBeNull();
    const sheet = container.querySelector("#settings")!;
    expect(sheet.hasAttribute("hidden")).toBe(true);
    fireEvent.click(container.querySelector("#openSettings")!);
    expect(sheet.hasAttribute("hidden")).toBe(false);
    expect(sheet.getAttribute("role")).toBe("dialog");
    expect(container.querySelector("#openSettings")!.getAttribute("aria-expanded")).toBe("true");
  });

  it("child page leaves #status to the page body (one #status only)", () => {
    const { container } = mount("child");
    expect(container.querySelectorAll("#status")).toHaveLength(1);
    expect(container.querySelector(".appbar #status")).toBeNull();
  });

  it("under-16 child: a tap does not open setup; holding 2 s does, and says Keep holding meanwhile", () => {
    vi.useFakeTimers();
    const { container } = mount("child");
    const button = container.querySelector("#openSettings")!;
    const sheet = container.querySelector("#settings")!;
    fireEvent.click(button);
    expect(sheet.hasAttribute("hidden")).toBe(true);
    fireEvent.pointerDown(button, { button: 0 });
    expect(button.textContent).toBe("Keep holding…");
    act(() => { vi.advanceTimersByTime(1500); });
    fireEvent.pointerUp(button);
    act(() => { vi.advanceTimersByTime(1000); });
    expect(sheet.hasAttribute("hidden")).toBe(true);
    fireEvent.pointerDown(button, { button: 0 });
    act(() => { vi.advanceTimersByTime(2000); });
    expect(sheet.hasAttribute("hidden")).toBe(false);
  });

  it("under-16 child: holding Enter for 2 s opens setup too", () => {
    vi.useFakeTimers();
    const { container } = mount("child");
    const button = container.querySelector("#openSettings")!;
    fireEvent.keyDown(button, { key: "Enter" });
    act(() => { vi.advanceTimersByTime(2000); });
    expect(container.querySelector("#settings")!.hasAttribute("hidden")).toBe(false);
  });

  it("16+ confirmed learner: one tap opens Homework setup", () => {
    setSettings({ speaker: "older", confirmed: true });
    const { container } = mount("child");
    const button = container.querySelector("#openSettings")!;
    expect(button.textContent).toBe("Homework setup");
    fireEvent.click(button);
    expect(container.querySelector("#settings")!.hasAttribute("hidden")).toBe(false);
  });

  it("language toggle switches the shell to Hindi and stores it in ek.settings", () => {
    const { container } = mount("parent");
    fireEvent.click(container.querySelector(".lang [lang=hi]")!);
    expect(JSON.parse(localStorage.getItem("ek.settings")!).lang).toBe("hi");
    expect(document.documentElement.lang).toBe("hi");
    expect(container.querySelector(".lang [aria-pressed=true]")!.textContent).toBe("हिन्दी");
    expect(container.querySelector("#openSettings")!.textContent).toBe("सेटिंग्स");
  });
});

describe("Hindi comfort words (Neon S1.5 review)", () => {
  it("no double negative: the state word never repeats the label's own 'off'", () => {
    setSettings({ lang: "hi" });
    mount("child");
    fireEvent.click(screen.getByRole("button", { name: "आवाज़ और आराम" }));
    for (const row of screen.getAllByRole("button").filter((b) => b.classList.contains("toggle"))) {
      const label = row.querySelector(".toggle-label")!.textContent!;
      const state = row.querySelector(".toggle-state")!.textContent!;
      expect(label.includes("बंद") && state === "बंद").toBe(false);
    }
  });
});

describe("Sound and comfort drawer (/child)", () => {
  it("4 controls, each with its state as a word; changes are stored and applied", () => {
    mount("child");
    fireEvent.click(screen.getByRole("button", { name: "Sound and comfort" }));
    const slower = screen.getByRole("button", { name: /Slower speech/ });
    expect(slower.getAttribute("aria-pressed")).toBe("false");
    expect(slower.textContent).toContain("1×");
    fireEvent.click(slower);
    expect(slower.textContent).toContain("0.85×");
    expect(localStorage.getItem("ek.slower")).toBe("true");

    const screenToggle = screen.getByRole("button", { name: /Screen/ });
    expect(screenToggle.textContent).toContain("Paper");
    fireEvent.click(screenToggle);
    expect(screenToggle.textContent).toContain("Slate");
    expect(document.documentElement.dataset.theme).toBe("slate");
    expect(JSON.parse(localStorage.getItem("ek.settings")!).theme).toBe("slate");

    const still = screen.getByRole("button", { name: /Motion/ });
    expect(still.textContent).toContain("Normal");
    expect(still.hasAttribute("data-changed")).toBe(false);
    fireEvent.click(still);
    expect(still.textContent).toContain("Still");
    expect(still.hasAttribute("data-changed")).toBe(true);
    expect(document.documentElement.dataset.motion).toBe("off");

    const mute = screen.getByRole("button", { name: /App voice/ });
    expect(mute.textContent).toContain("On");
    fireEvent.click(mute);
    expect(mute.textContent).toContain("Muted");
    expect(localStorage.getItem("ek.mute")).toBe("true");
  });
});

describe("settings sheet, sensory section", () => {
  it("pictures, pause 3-8 s whole seconds (#patience), tap shield", () => {
    setSettings({ patience: 5 });
    const { container } = mount("parent");
    const patience = container.querySelector<HTMLInputElement>("#patience")!;
    expect(patience.value).toBe("5");
    expect([patience.min, patience.max, patience.step]).toEqual(["3", "8", "1"]);
    fireEvent.change(patience, { target: { value: "8" } });
    expect(JSON.parse(localStorage.getItem("ek.settings")!).patience).toBe(8);
    expect(container.querySelector("#patienceLabel")!.textContent).toContain("8 seconds");

    fireEvent.click(container.querySelector("#openSettings")!);
    const shield = screen.getByRole("button", { name: /Tap shield/ });
    expect(shield.getAttribute("aria-pressed")).toBe("true");
    expect(shield.hasAttribute("data-changed")).toBe(false);   // on is the default: no accent border
    fireEvent.click(shield);
    expect(shield.hasAttribute("data-changed")).toBe(true);
    expect(JSON.parse(localStorage.getItem("ek.settings")!).tapShield).toBe(false);
    const pictures = screen.getByRole("button", { name: /Picture choices/ });
    fireEvent.click(pictures);
    expect(JSON.parse(localStorage.getItem("ek.settings")!).pictures).toBe(false);
  });

  it("keeps the r3/ui settings it does not own", () => {
    setSettings({ speaker: "older", confirmed: true, code: "abc", lang: "en" });
    const { container } = mount("parent");
    fireEvent.change(container.querySelector("#patience")!, { target: { value: "6" } });
    expect(JSON.parse(localStorage.getItem("ek.settings")!)).toMatchObject({ speaker: "older", confirmed: true, code: "abc", patience: 6 });
  });

  it("Escape closes the sheet", () => {
    const { container } = mount("parent");
    fireEvent.click(container.querySelector("#openSettings")!);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(container.querySelector("#settings")!.hasAttribute("hidden")).toBe(true);
  });
});

describe("way back from /child (inside the setup panel)", () => {
  const hrefs = (c: HTMLElement) => [...c.querySelectorAll("#settings a")].map((a) => [a.getAttribute("href"), a.textContent]);

  it("under 16: the held Setup panel links to parent setup and home; nothing links out before the hold", () => {
    vi.useFakeTimers();
    const { container } = mount("child");
    expect(container.querySelector(".appbar a")).toBeNull();
    fireEvent.pointerDown(container.querySelector("#openSettings")!, { button: 0 });
    act(() => { vi.advanceTimersByTime(2000); });
    expect(container.querySelector("#settings")!.hasAttribute("hidden")).toBe(false);
    expect(hrefs(container)).toEqual([["/prep", "Parent setup"], ["/", "Go to home"]]);
  });

  it("16+ learner: one tap, and the setup link says Homework setup", () => {
    setSettings({ speaker: "older", confirmed: true });
    const { container } = mount("child");
    fireEvent.click(container.querySelector("#openSettings")!);
    expect(hrefs(container)).toEqual([["/prep", "Homework setup"], ["/", "Go to home"]]);
  });

  it("uses the stored language", () => {
    setSettings({ lang: "hi" });
    const { container } = mount("child");
    expect(hrefs(container)).toEqual([["/prep", "पैरेंट सेटअप"], ["/", "होम पर जाएँ"]]);
  });

  it("other pages get no such links", () => {
    const { container } = mount("parent");
    expect(container.querySelector("#settingsNav")).toBeNull();
  });
});

describe("AI access code in Settings", () => {
  const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
  beforeEach(() => { Element.prototype.scrollTo = () => {}; });   // jsdom has none; the sheet scrolls to its top when opened
  it("shows when the server wants a code, and saves what is typed only when Check code is pressed", async () => {
    const fetchMock = vi.fn(async (u: string) => new Response(String(u).includes("samples") ? "[]" : JSON.stringify({ ai: "locked", needs_code: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const { container } = mount("parent");
    fireEvent.click(container.querySelector("#openSettings")!);
    await flush(); await flush();
    const box = container.querySelector<HTMLInputElement>("#settingsCode")!;
    expect(box, "the code box is in the Settings sheet").toBeTruthy();
    fireEvent.change(box, { target: { value: "s3cret" } });
    expect(JSON.parse(localStorage.getItem("ek.settings") || "{}").code ?? "").toBe("");   // not on every keystroke
    fireEvent.blur(box);
    await flush();
    expect(JSON.parse(localStorage.getItem("ek.settings") || "{}").code ?? "").toBe("");   // leaving the box saves nothing
    fireEvent.click(container.querySelector("#settingsCodeCheck")!);
    await flush();
    expect(JSON.parse(localStorage.getItem("ek.settings") || "{}").code).toBe("s3cret");
    vi.unstubAllGlobals();
  });
  const reply = (body: object) => vi.stubGlobal("fetch", vi.fn(async (u: string) => new Response(String(u).includes("samples") ? "[]" : JSON.stringify(body), { status: 200 })));
  it("a wrong code says so; a right one says accepted and the box stays", async () => {
    reply({ ai: "locked", needs_code: true });
    const { container } = mount("parent");
    fireEvent.click(container.querySelector("#openSettings")!);
    await flush(); await flush();
    fireEvent.change(container.querySelector("#settingsCode")!, { target: { value: "  wrong-code \n" } });
    fireEvent.click(container.querySelector("#settingsCodeCheck")!);
    await flush(); await flush();
    const state = () => container.querySelector("#settingsCodeState")!.textContent;
    expect(state()).toBe("This code was not accepted. Check it and try again.");
    expect(JSON.parse(localStorage.getItem("ek.settings")!).code).toBe("wrong-code");   // trimmed
    reply({ ai: "ready", needs_code: false });
    fireEvent.click(container.querySelector("#settingsCodeCheck")!);
    await flush(); await flush();
    expect(state()).toBe("Code accepted. AI is ready.");
    expect(JSON.parse(localStorage.getItem("ek.settings")!).codeRejected).toBe(false);
    vi.unstubAllGlobals();
  });
  it("is not shown when no code is needed", async () => {
    vi.stubGlobal("fetch", vi.fn(async (u: string) => new Response(String(u).includes("samples") ? "[]" : JSON.stringify({ ai: "ready", needs_code: false }), { status: 200 })));
    const { container } = mount("parent");
    fireEvent.click(container.querySelector("#openSettings")!);
    await flush(); await flush();
    expect(container.querySelector("#settingsCode")).toBeNull();
    vi.unstubAllGlobals();
  });
});
