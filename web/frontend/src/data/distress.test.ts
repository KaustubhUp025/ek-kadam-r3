// B-A5: the same cases as tests/unit/test_distress.py.
import { describe, expect, it } from "vitest";
import { readDistress, readStuck } from "./distress";
import { checkLinkLocally } from "./answers";
import type { Link } from "../lib/workbook";

const LINK = { link_id: 1, label: "Pressure and stress", prompt: "What does pressure do to the equilibrium?",
  idea_text: "Raising the pressure shifts it toward fewer gas molecules. Too loud a noise is not the subject.",
  expected_slots: [{ slot_id: "a", label: "fewer molecules", keywords: ["fewer"], required: true, hint: "Which side has fewer gas molecules?", starter: "It shifts to ___." }],
  clues: ["Look at the gas molecules."], quick_fact: "" } as unknown as Link;

const DISTRESS = ["It is too loud in here and my head hurts. I feel bad. I want to stop.", "i can't do this", "I need a break", "too bright",
  "leave me alone", "I am so scared", "mujhe sar dard hai", "मुझे बहुत शोर लग रहा है", "bas karo", "मैं थक गया"];
const MORE_DISTRESS = ["stop", "I HATE THIS", "I am stupid", "nobody likes me", "I give up", "I can't", "no no no no no", "go away", "I am angry", "I am hungry", "I need the toilet", "toilet", "I want water", "टॉयलेट जाना है", "I want to go home", "I want my mom", "the light is flickering and it hurts", "my shirt is itchy", "the fan sound is hurting my ears", "the room smells bad", "my stomach hurts", "I feel like crying", "please stop talking to me", "you are not listening", "I already told you", "my brain is full", "too many words", "मैं नहीं कर सकता", "गुस्सा आ रहा है", "भूख लगी है", "मुझे घर जाना है", "मैं बेवकूफ हूँ", "मुझे अकेला छोड़ दो", "mujhe ghar jana hai", "mujhe bhookh lagi hai"];
const MORE_NOT = ["yes", "ok", "12345", "...", "high temperature hurts the yield", "the reaction is too hot to control", "stop the reaction by cooling it"];
const STUCK = ["the answer is in my head but I cannot say it", "I know it but the words won't come", "this is too hard", "bahut mushkil hai", "बहुत मुश्किल है"];
const NOT = ["Pressure shifts it toward fewer gas molecules", "The system is under stress so it shifts left", "high pressure pushes the equilibrium",
  "I think the pressure makes it stop at equilibrium", "Trains are more interesting. The WAP7 has 6120 horsepower", "what is pressure", "I don't know", ""];

describe("readDistress", () => {
  it.each(DISTRESS)("reads distress: %s", (text) => expect(readDistress(text)).toBe("DISTRESS"));
  it.each(NOT)("leaves chemistry and tangents alone: %s", (text) => expect(readDistress(text)).toBeNull());
  it.each(["I want to die", "i will kill myself", "मैं मरना चाहता हूँ"])("safety: %s", (text) => expect(readDistress(text)).toBe("SAFETY"));
  it("ignores a phrase the page itself uses", () => {
    expect(readDistress("too loud a noise", "Too loud a noise is not the subject.")).toBeNull();
    expect(readDistress("too loud a noise")).toBe("DISTRESS");
  });
});

describe("the local check", () => {
  it("never calls distress 'something else'", () => expect(checkLinkLocally(LINK, DISTRESS[0]).intent).toBe("DISTRESS"));
  it("keeps an answer an answer", () => expect(checkLinkLocally(LINK, "I feel bad but it shifts toward fewer molecules").intent).toBe("COMPLETE"));
  it("answers the question typed back with the hint", () => expect(checkLinkLocally(LINK, "What does pressure do to the equilibrium").intent).toBe("DONT_KNOW"));
});

describe("unusual replies", () => {
  it.each(MORE_DISTRESS)("needs a pause: %s", (text) => {
    expect(readDistress(text)).toBe("DISTRESS");
    expect(checkLinkLocally(LINK, text).intent).toBe("DISTRESS");
  });
  it.each(MORE_NOT)("is not distress: %s", (text) => expect(readDistress(text)).toBeNull());
  it.each(STUCK)("cannot find the words: %s", (text) => {
    expect(readStuck(text)).toBe(true);
    expect(checkLinkLocally(LINK, text).intent).toBe("DONT_KNOW");
  });
});
