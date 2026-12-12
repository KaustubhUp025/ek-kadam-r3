import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { armWispr, cameFromWispr, isAndroid, shortcutName, watchForPaste, wisprHow, type Device } from "./wispr";

const ANDROID: Device = {
  userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  platform: "Linux armv81",
};
const IOS: Device = {
  userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
  platform: "iPhone",
};
const MAC: Device = {
  userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  platform: "MacIntel",
};
const WINDOWS: Device = {
  userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  platform: "Win32",
};

beforeEach(() => localStorage.clear());

describe("wispr: device detection", () => {
  it("only Android counts as Android", () => {
    expect(isAndroid(ANDROID)).toBe(true);
    for (const d of [IOS, MAC, WINDOWS]) expect(isAndroid(d)).toBe(false);
  });

  it("names the shortcut as wispr.js does", () => {
    expect(shortcutName(ANDROID)).toBe("tap the Wispr bubble");
    expect(shortcutName(MAC)).toBe("Fn + Space");
    expect(shortcutName(WINDOWS)).toBe("Ctrl + Win + Space");
    // wispr.js tests navigator.platform for "Mac": an iPhone reports "iPhone", so it gets the PC keys.
    expect(shortcutName(IOS)).toBe("Ctrl + Win + Space");
  });
});

describe("wispr: wisprHow()", () => {
  it("Android uses the ...Android line, with the exact 'tap the Wispr bubble' wording", () => {
    expect(wisprHow("child.yourTurnWispr", {}, ANDROID)).toBe("Your turn. Tap the Wispr bubble, talk, tap it again.");
    expect(wisprHow("child.finished", {}, ANDROID)).toBe("Finished? Tap the Wispr bubble again.");
    expect(wisprHow("child.onceMore", {}, ANDROID)).toBe("Tap the Wispr bubble once more so your words can arrive.");
    expect(wisprHow("parent.speakHow", {}, ANDROID)).toBe("Speak now: tap the Wispr Flow bubble, talk, tap it again.");
    expect(wisprHow("sheet.notesHow", {}, ANDROID)).toBe(
      "A grown-up can speak these with Wispr Flow: tap the box, tap the Wispr bubble, talk, tap it again. Then tap Save notes.");
    expect(wisprHow("parent.dictateHow", {}, ANDROID)).toContain("Tap the Wispr Flow bubble");
  });

  it("macOS fills Fn + Space", () => {
    expect(wisprHow("child.yourTurnWispr", {}, MAC)).toBe("Your turn. Press Fn + Space, talk, press it again.");
  });

  it("Windows fills Ctrl + Win + Space", () => {
    expect(wisprHow("child.yourTurnWispr", {}, WINDOWS)).toBe("Your turn. Press Ctrl + Win + Space, talk, press it again.");
    expect(wisprHow("parent.speakHow", {}, WINDOWS)).toBe(
      "Speak now: press Ctrl + Win + Space (or tap the Wispr bubble on Android), talk, press it again.");
  });

  it("iOS gets the non-Android line, as in wispr.js", () => {
    expect(wisprHow("child.yourTurnWispr", {}, IOS)).toBe("Your turn. Press Ctrl + Win + Space, talk, press it again.");
  });

  it("follows the language in ek.settings", () => {
    localStorage.setItem("ek.settings", JSON.stringify({ lang: "hi" }));
    expect(wisprHow("child.yourTurnWispr", {}, MAC)).toBe("आपकी बारी। Fn + Space दबाइए, बोलिए, फिर से दबाइए।");
    expect(shortcutName(ANDROID)).toBe("Wispr का बबल टैप करें");
  });

  it("reads navigator when no device is given", () => {
    vi.stubGlobal("navigator", { ...navigator, userAgent: ANDROID.userAgent, platform: ANDROID.platform });
    try {
      expect(wisprHow("child.finished")).toBe("Finished? Tap the Wispr bubble again.");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("wispr: paste watch and the one-minute window", () => {
  afterEach(() => vi.useRealTimers());

  const input = (field: HTMLTextAreaElement, value: string, init: InputEventInit) => {
    field.value = value;
    field.dispatchEvent(new InputEvent("input", init));
  };

  it("a pasted block settles for 500 ms, typing does not count", () => {
    vi.useFakeTimers();
    const field = document.createElement("textarea");
    const got: string[] = [];
    watchForPaste(field, (text) => got.push(text));
    input(field, "p", { inputType: "insertText", data: "p" });
    input(field, "pl", { inputType: "insertCompositionText", data: "pl", isComposing: true });
    vi.advanceTimersByTime(600);
    expect(got).toEqual([]);
    input(field, "plants make food", { inputType: "insertFromPaste" });
    vi.advanceTimersByTime(499);
    expect(got).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(got).toEqual(["plants make food"]);
  });

  it("flush() delivers a settling paste at once; clear() empties the field", () => {
    vi.useFakeTimers();
    const field = document.createElement("textarea");
    const got: string[] = [];
    const watch = watchForPaste(field, (text) => got.push(text));
    input(field, "from the bubble", { inputType: "insertReplacementText" });
    watch.flush();
    expect(got).toEqual(["from the bubble"]);
    vi.advanceTimersByTime(1000);
    expect(got).toHaveLength(1);
    watch.clear();
    expect(field.value).toBe("");
  });

  it("text counts as from Wispr only within a minute of arming", () => {
    vi.useFakeTimers();
    const field = document.createElement("textarea");
    expect(cameFromWispr(field)).toBe(false);
    armWispr(field);
    vi.advanceTimersByTime(59_999);
    expect(cameFromWispr(field)).toBe(true);
    vi.advanceTimersByTime(1);
    expect(cameFromWispr(field)).toBe(false);
  });
});
