// test3 (B8, B12): Hindi screens get Hindi defaults, helper text names the real button, n = 1 reads singular.
import { afterEach, describe, expect, it } from "vitest";
import { setLang, subjectLabel, t } from "./index";

afterEach(() => setLang("en"));

describe("B8 / B12 copy", () => {
  it("the server's default subject reads in the page language; a real subject is kept", () => {
    setLang("hi");
    expect(subjectLabel("Homework")).toBe("होमवर्क");
    expect(subjectLabel("")).toBe("होमवर्क");
    expect(subjectLabel("EVS")).toBe("EVS");
    setLang("en");
    expect(subjectLabel(undefined)).toBe("Homework");
  });

  it("the 'did not send' help names the button the child sees (Save my answer)", () => {
    for (const lang of ["en", "hi"] as const) {
      setLang(lang);
      const label = t("r5.child.saveAnswer");
      expect(t("child.notSent")).toContain(label);
    }
  });

  it("one question is singular in English and Hindi", () => {
    expect(t("r5.done.subOne", {}, "en")).toMatch(/1 question in/);
    expect(t("r5.done.subOne", {}, "hi")).toMatch(/1 सवाल का जवाब/);
    expect(t("r5.sheet.tallyOne", { ind: 1, hint: 0 }, "hi")).toMatch(/^1 सवाल का जवाब/);
  });

  it("the Hindi age box is not gendered", () => {
    expect(t("r5.google.attest", {}, "hi")).not.toMatch(/बड़ा|बड़ी/);
  });
});
