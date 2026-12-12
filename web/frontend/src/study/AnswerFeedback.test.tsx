// The next step after "Check my update" (bug #3: "I don't know" used to get only "One part missing").
import manifest from "../../../static/audio/manifest.json?raw";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Shell } from "../App";
import { setLang } from "../i18n";
import { feedbackLines } from "./AnswerFeedback";
import { ShellProvider } from "../shell/ShellContext";
import { checkLinkLocally } from "../data/answers";
import { rbiSheet, kinematicsSheet } from "../data/fixtures";

const played: string[] = [];
vi.mock("../hooks/useSpeech", async (real) => ({ ...(await real<typeof import("../hooks/useSpeech")>()),
  useSpeech: () => ({ play: async (text: string, options?: object) => { played.push(text); expect((options as { ref?: unknown }).ref).toBeUndefined(); return "browser"; }, stop: () => {}, pause: () => {}, resume: () => {} }) }));

const flush = () => act(async () => { await Promise.resolve(); });
beforeEach(() => { localStorage.clear(); played.length = 0; });
afterEach(cleanup);

const open = async (words: string) => {
  window.history.replaceState(null, "", "/study?sheet=rbi-repo");
  const { container: c } = render(<ShellProvider page="study"><Shell page="study" /></ShellProvider>);
  fireEvent.change(c.querySelector("#linkWords")!, { target: { value: words } });
  fireEvent.click(button(c, "Check my update"));
  await flush(); await flush();
  return c;
};
const button = (c: HTMLElement, name: string) => [...c.querySelectorAll("button")].find((b) => b.textContent === name)!;
const box = (c: HTMLElement) => c.querySelector<HTMLTextAreaElement>("#linkWords")!;
const lines = (c: HTMLElement) => [...c.querySelectorAll(".fb > p")].map((p) => p.textContent);

describe("16+ answer feedback", () => {
  it("I don't know: a hint, a starter to complete, the idea on request, and no autoplay", async () => {
    const c = await open("I don't know");
    expect(lines(c)).toEqual(["No problem. You do not need to guess.", "Hint: Which loans get the new rate first?", "Start like this: ___ loans change first."]);
    expect(played).toEqual([]);
    expect(c.querySelector<HTMLInputElement>(".fb-auto input")!.checked).toBe(false);
    fireEvent.click(button(c, "Show the idea"));
    expect(c.querySelector(".idea-card")).toBeTruthy();
    fireEvent.click(button(c, "Complete the starter"));
    expect(box(c).value).toContain("___ loans change first.");
  });

  it("partial names what was covered; Listen reads exactly the card", async () => {
    const c = await open("New loans change first.");
    expect(lines(c)).toEqual(["You covered: new loans first. One part is missing.", "Hint: When does the rate on an older loan change?"]);
    fireEvent.click(button(c, "Listen"));
    expect(played).toEqual([lines(c).join(" ")]);
    fireEvent.keyDown(document.body, { key: "r" });
    fireEvent.keyDown(box(c), { key: "r" });
    expect(played).toHaveLength(2);
    fireEvent.click(button(c, "Add the missing part"));
    expect(box(c).value).toBe("New loans change first.");
  });

  it("saving the step for later never files \"I don't know\" as the learner's words", async () => {
    const c = await open("I don't know");
    fireEvent.click(button(c, "Save partial and move on"));
    await flush();
    expect(document.body.textContent).not.toContain("I don't know");
    expect(localStorage.getItem("ek.settings") ?? "").not.toContain("I don't know");
  });

  it("another topic: clear and try again", async () => {
    const c = await open("the monsoon brings rain to my village every single year");
    expect(lines(c)[0]).toBe("This is about something else. This link is about: Borrower EMIs.");
    fireEvent.click(button(c, "Clear and try again"));
    expect(box(c).value).toBe("");
    expect(c.querySelector(".fb")).toBeNull();
  });

  it("a question gets the quick fact and a way back to the answer", async () => {
    const c = await open("what is an EMI?");
    expect(lines(c)[0]).toBe("Quick fact: An EMI is the fixed amount paid on a loan every month.");
    fireEvent.click(button(c, "Back to my answer"));
    expect(box(c).value).toBe("New loans get the higher rate straight away.");
  });

  it("complete waits for Next link; read-aloud is used only once switched on", async () => {
    const c = await open("New loans change first. Older loans change on the reset date.");
    expect(c.querySelector("#linkPrompt")!.textContent).toBe(rbiSheet("en").links[2].prompt);
    expect(button(c, "Check my update").disabled).toBe(true);
    fireEvent.click(c.querySelector(".fb-auto input")!);
    expect(JSON.parse(localStorage.getItem("ek.settings")!).readReplies).toBe(true);
    fireEvent.click(button(c, "Next link"));
    await flush();
    expect(c.querySelector("#linkPrompt")!.textContent).toBe(rbiSheet("en").links[3].prompt);
  });

  it("every sample link a learner can answer has a key, so I don't know never finishes one", () => {
    for (const lang of ["en", "hi"] as const) {
      const open = [...rbiSheet(lang).links.slice(2), ...kinematicsSheet(lang).links.slice(1)];
      for (const link of open) {
        const got = checkLinkLocally(link, lang === "hi" ? "पता नहीं" : "I don't know");
        expect(got.intent, `${lang} ${link.label}`).toBe("DONT_KNOW");
        expect(got.hint && got.starter, `${lang} ${link.label}`).toBeTruthy();
      }
    }
  });
});

describe("Smart check (18+, own sheet)", () => {
  const own = { ...rbiSheet("en"), sheet_id: "sh-000000000000ab01", learner_18_plus: true };
  const openOwn = async (match: object) => {
    localStorage.setItem("ek.account", JSON.stringify({ family: "ABCD1234", token: "tok-smart", nickname: "T" }));
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => new Response(JSON.stringify(
      String(url).includes("/attempt") ? { ...own, match } : own), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    window.history.replaceState(null, "", `/study?sheet=${own.sheet_id}`);
    const { container: c } = render(<ShellProvider page="study"><Shell page="study" /></ShellProvider>);
    await flush(); await flush(); await flush();
    const sent = async () => {
      fireEvent.change(box(c), { target: { value: "lenders pay" } });
      fireEvent.click(button(c, "Check my update"));
      await flush(); await flush();
      const calls = fetchMock.mock.calls.filter(([u]) => String(u).includes("/attempt"));
      return JSON.parse(String(calls[calls.length - 1][1]!.body));
    };
    return { c, sent };
  };
  const match = { result: "NEED_CLUE", matched: [], missing_count: 2, missing_prompt: "", matched_quote: "", intent: "DONT_KNOW", source: "ai", matched_labels: [], hint: "Look again.", starter: "", fact: "" };

  it("asks once at the start, sends smart only after yes, and the pill switches it off", async () => {
    const { c, sent } = await openOwn(match);
    expect(c.querySelector(".smart-ask")!.textContent).toContain("sent to Google's AI");
    expect(c.querySelector(".smart-pill")).toBeNull();
    expect((await sent()).smart).toBe(false);
    fireEvent.click(button(c, "Use Google AI"));
    expect(c.querySelector(".smart-ask")).toBeNull();
    expect((await sent()).smart).toBe(true);
    expect(c.querySelector(".smart-pill")!.textContent).toBe("Smart check: Google AI");
    fireEvent.click(c.querySelector(".smart-pill")!.closest("button")!);
    expect((await sent()).smart).toBe(false);
    expect(c.querySelector(".smart-pill")!.textContent).toBe("Basic check: no AI");
  });

  // The keyword rules often decide without any model (a complete answer, "I don't know"): the pill names the
  // learner's setting, and never tells them something fell back.
  it("keeps the learner's setting on the pill when the rules decided the answer", async () => {
    localStorage.setItem("ek.settings", JSON.stringify({ smartCheck: true }));
    const { c, sent } = await openOwn({ ...match, source: "rules" });
    await sent();
    expect(c.querySelector(".smart-pill")!.textContent).toBe("Smart check: Google AI");
  });
});

describe("recorded clips for the sample cards", () => {
  it("has a clip for every card the samples show", () => {
    const clips = JSON.parse(manifest).parent as Record<string, string>;
    for (const lang of ["en", "hi"] as const) for (const sheet of [rbiSheet(lang), kinematicsSheet(lang)]) {
      setLang(lang);
      for (const link of sheet.links) {
        const slots = link.expected_slots;
        const answers = ["idk", "what is this?", "zz zz zz zz zz zz zz zz", ...slots.map((s) => s.keywords[0]),
          slots.map((s) => s.keywords[0]).join(" and ")];
        for (const words of answers.filter(Boolean)) {   // the screen never checks an empty box
          const said = feedbackLines(checkLinkLocally(link, words), link.label).join(" ");
          expect(clips[said], said).toBeTruthy();
        }
      }
    }
    setLang("en");
  });
});
