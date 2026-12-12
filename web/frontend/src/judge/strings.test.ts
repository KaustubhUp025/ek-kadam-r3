import { describe, expect, it } from "vitest";
import { judgeEn } from "./strings";
import { judgeHi } from "./strings_hi";

// The same rules i18nParity applies to en.ts/hi.ts, for the /judge tables (P6).
const PROPER = /\b(Ek Kadam|Wispr Flow|Wispr|Hinglish|AI|Chrome|stop|Answer bata do)\b/g;

describe("/judge Hindi", () => {
  it("has a Hindi line for every English key, and no extra keys", () => {
    expect(Object.keys(judgeHi).sort()).toEqual(Object.keys(judgeEn).sort());
  });
  it("keeps every {placeholder}", () => {
    for (const key of Object.keys(judgeEn) as (keyof typeof judgeEn)[]) {
      const names = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
      expect(names(judgeHi[key]), key).toEqual(names(judgeEn[key]));
    }
  });
  it("has no English interface words beyond proper nouns", () => {
    for (const [key, text] of Object.entries(judgeHi)) {
      const left = text.replace(/\{\w+\}/g, "").replace(PROPER, "");
      expect(left.match(/[A-Za-z]{2,}/g), key).toBeNull();
    }
  });
  it("speaks to the learner as आप, never तुम or तू", () => {
    for (const text of Object.values(judgeHi)) expect(text).not.toMatch(/तुम|तू |तेरा/);
  });
});
