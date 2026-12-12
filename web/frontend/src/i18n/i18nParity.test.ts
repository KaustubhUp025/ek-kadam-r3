import { beforeEach, describe, expect, it } from "vitest";
import { en } from "./en";
import { hi } from "./hi";
import { getLang, serverText, setLang, t, toggleLang } from "./index";

// tests/e2e/i18n_agent.mjs `allowed`: words that may stay in Latin script in Hindi mode.
const ALLOWED = new Set(["ek", "kadam", "wispr", "flow", "ai", "whatsapp", "pdf", "heic", "iphone", "android", "pin",
  "chrome", "google", "settings", "notetaker", "meeting", "detection", "automatically", "detect", "any", "call",
  "ctrl", "win", "space", "fn", "break", "chhota", "bheem", "time", "evs", "q", "x", "english", "nios"]);

describe("i18nParity", () => {
  it("en and hi have exactly the same keys", () => {
    expect(Object.keys(hi).sort()).toEqual(Object.keys(en).sort());
    expect(Object.keys(en).length).toBeGreaterThan(300);
  });

  it("every string is non-empty in both languages", () => {
    for (const [key, text] of Object.entries(en)) expect(text, key).not.toBe("");
    for (const [key, text] of Object.entries(hi)) expect(text, key).not.toBe("");
  });

  it("placeholders match between en and hi", () => {
    const names = (s: string) => [...new Set(s.match(/\{\w+\}/g) || [])].sort();
    for (const key of Object.keys(en) as (keyof typeof en)[]) expect(names(hi[key]), key).toEqual(names(en[key]));
  });

  it("no hi string has Latin-letter UI words outside the e2e allow-list and {placeholders}", () => {
    const leaks: string[] = [];
    for (const [key, text] of Object.entries(hi)) {
      const words = text.replace(/\{\w+\}/g, "").match(/[A-Za-z][A-Za-z']+/g) || [];
      const bad = words.filter((w) => !ALLOWED.has(w.toLowerCase()));
      if (bad.length) leaks.push(`${key}: ${bad.join(", ")}`);
    }
    expect(leaks).toEqual([]);
  });

  it("hi never uses तुम or तू", () => {
    for (const [key, text] of Object.entries(hi)) expect(/(^|[\s(“"])(तुम|तू)([\s,.!?।”"]|$)/.test(text), key).toBe(false);
  });

  it("keeps the 16+ helper fix and the Android Wispr variants", () => {
    expect(en["child.tapReadAdult"]).toBe("Tap “Read aloud” to hear the question.");
    expect(hi["child.tapReadAdult"]).toBeTruthy();
    expect(en["child.yourTurnWisprAndroid"]).toBe("Your turn. Tap the Wispr bubble, talk, tap it again.");
  });
});

describe("t() and the language", () => {
  beforeEach(() => localStorage.clear());

  it("defaults to English and fills {vars}", () => {
    expect(getLang()).toBe("en");
    expect(t("child.nextClue", { n: 2 })).toBe("Next clue (2 of 3)");
  });

  it("returns an unknown key as itself, as i18n.js does", () => {
    expect(t("no.such.key")).toBe("no.such.key");
  });

  it("reads and writes the language where r3/ui keeps it: ek.settings.lang", () => {
    localStorage.setItem("ek.settings", JSON.stringify({ patience: 6, lang: "hi" }));
    expect(getLang()).toBe("hi");
    expect(t("child.nextClue", { n: 2 })).toBe("अगला संकेत (3 में से 2)");
    setLang("en");
    const saved = JSON.parse(localStorage.getItem("ek.settings")!);
    expect(saved.lang).toBe("en");
    expect(saved.patience).toBe(6);   // other settings kept
    expect(toggleLang()).toBe("hi");
    expect(JSON.parse(localStorage.getItem("ek.settings")!).lang).toBe("hi");
  });

  it("treats anything but 'hi' as English", () => {
    localStorage.setItem("ek.settings", JSON.stringify({ lang: "fr" }));
    expect(getLang()).toBe("en");
  });

  it("setLang fires ek:lang like parent.js switchLanguage()", () => {
    let fired = 0;
    const on = () => { fired += 1; };
    window.addEventListener("ek:lang", on);
    setLang("hi");
    window.removeEventListener("ek:lang", on);
    expect(fired).toBe(1);
  });

  it("serverText translates known server lines and passes others through", () => {
    setLang("hi");
    expect(serverText("Too many requests. Slow down.")).toBe(hi["srv.tooMany"].replaceAll("{rest}", ". Slow down."));
    expect(serverText("Something new")).toBe("Something new");
    // offline: the browser's own fetch error never shows raw (Chrome, Firefox, Safari)
    for (const raw of ["Failed to fetch", "NetworkError when attempting to fetch resource.", "Load failed"]) {
      expect(serverText(raw)).toBe(hi["parent.unreachable"]);
    }
  });
});
