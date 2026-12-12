import { beforeEach, describe, expect, it } from "vitest";
import {
  account, defaultSettings, deviceId, markFirst, saveSettings, sessionMeta, settings, store,
  thirdPartyVoiceAllowed, type Card, type SessionEntry,
} from "./storage";

// Written exactly as r3/ui writes them (state.js store.set = localStorage.setItem("ek."+k, JSON.stringify(v))).
const card: Card = {
  card_id: "q1", subject: "EVS", question_literal: "Why do green plants need sunlight?",
  ncert_keywords: ["sunlight", "food"],
  concept_rubric: { text: "Mentions food.", required: [["food", "khana"]] },
  tap_choices: [{ label: "To make food", icon: "food" }],
  scaffolding_ladder: { rung_1_highlights: ["sunlight"], rung_2_similar_example: "Cows eat grass.", rung_3_narrow_choices: ["food", "sleep"] },
  parent_approved: true,
};
const entry: SessionEntry = {
  question: card.question_literal, subject: "EVS", answer: "to make food", how: "voice",
  heard: "to make food", cleaned: "to make food", heardBy: "browser",
  diff: [{ op: "replace", heard: "fud", cleaned: "food", chosen: "food" }],
  pauses: 1, echoes: 0, redirects: 0, helps: 1, rung: 1, fillers: 0, selfCorrections: 0, gapsMs: [1200], prompted: false,
};
const VANILLA: Record<string, string> = {
  "ek.deck": JSON.stringify([card]),
  // turn.js keeps the log by card index; an unanswered card is a hole, which JSON writes as null.
  "ek.session": JSON.stringify([entry, undefined, entry]),
  "ek.sessionMeta": JSON.stringify({ id: "3f2a9c1e-1111-2222-3333-444455556666", startedAt: "2026-12-09T10:00:00.000Z",
    firstBreakMs: null, firstDriftMs: 90000, reminded: true }),
  "ek.sessionNotes": JSON.stringify({ text: "Calm today.", wispr: true, savedAt: "2026-12-09T10:20:00.000Z" }),
  "ek.settings": JSON.stringify({ speaker: "older", confirmed: true, browserSpeech: false, wispr: true, patience: 6,
    echoPhrases: [{ phrase: "I don't know", action: "choices" }], code: "kite", hideTop: true,
    lang: "hi", consentAt: "2026-12-09T09:59:00.000Z", codeRejected: false, breakAfter: 5 }),
  "ek.account": JSON.stringify({ family: "ABCD-EFGH", token: "tok-123", nickname: "Asha" }),
  "ek.device": JSON.stringify("abcdef12-3456-7890-abcd-ef1234567890"),
  "ek.copied": JSON.stringify(["q1"]),
  "ek.still": "true",
};

beforeEach(() => localStorage.clear());

describe("storage: reads data written by r3/ui", () => {
  beforeEach(() => { for (const [k, v] of Object.entries(VANILLA)) localStorage.setItem(k, v); });

  it("reads every key in the vanilla shape", () => {
    expect(store.get("deck", [])).toEqual([card]);
    const session = store.get("session", []);
    expect(session).toHaveLength(3);
    expect(session[0]).toEqual(entry);
    expect(session[1]).toBeNull();
    expect(store.get("sessionNotes", { text: "", wispr: false, savedAt: "" }).text).toBe("Calm today.");
    expect(store.get("copied", [])).toEqual(["q1"]);
    expect(store.get("still", false)).toBe(true);
    expect(account()).toEqual({ family: "ABCD-EFGH", token: "tok-123", nickname: "Asha" });
    expect(deviceId()).toBe("abcdef12-3456-7890-abcd-ef1234567890");
  });

  it("settings() merges the defaults under what was saved", () => {
    const s = settings();
    expect(s.speaker).toBe("older");
    expect(s.patience).toBe(6);
    expect(s.echoPhrases).toEqual([{ phrase: "I don't know", action: "choices" }]);
    expect(s.lang).toBe("hi");
    expect(thirdPartyVoiceAllowed(s)).toBe(true);
  });

  it("sessionMeta() keeps an existing session; markFirst() never overwrites", () => {
    expect(sessionMeta().id).toBe("3f2a9c1e-1111-2222-3333-444455556666");
    markFirst("firstDriftMs");
    expect(sessionMeta().firstDriftMs).toBe(90000);
    markFirst("firstBreakMs");
    expect(typeof sessionMeta().firstBreakMs).toBe("number");
  });

  it("writes back byte-identical JSON, so r3/ui reads it unchanged", () => {
    for (const key of ["deck", "session", "sessionMeta", "sessionNotes", "settings", "account", "device", "copied"] as const) {
      const raw = localStorage.getItem(`ek.${key}`);
      store.set(key, store.get(key, null as never));
      expect(localStorage.getItem(`ek.${key}`), key).toBe(raw);
    }
  });
});

describe("storage: round trip and fallbacks", () => {
  it("round-trips every typed key", () => {
    store.set("deck", [card]);
    store.set("session", [entry, null]);
    store.set("account", { family: "F", token: "T", nickname: "" });
    store.set("mute", true);
    expect(store.get("deck", [])).toEqual([card]);
    expect(store.get("session", [])).toEqual([entry, null]);
    expect(store.get("account", null)?.token).toBe("T");
    expect(store.get("mute", false)).toBe(true);
    expect(localStorage.getItem("ek.mute")).toBe("true");
    store.remove("mute");
    expect(localStorage.getItem("ek.mute")).toBeNull();
  });

  it("missing or broken JSON gives the fallback", () => {
    expect(store.get("deck", [])).toEqual([]);
    localStorage.setItem("ek.deck", "{not json");
    expect(store.get("deck", [])).toEqual([]);
    expect(settings()).toEqual(defaultSettings);
  });

  it("saveSettings() patches, keeping other fields", () => {
    saveSettings({ patience: 7 });
    saveSettings({ lang: "hi" });
    expect(JSON.parse(localStorage.getItem("ek.settings")!)).toEqual({ ...defaultSettings, patience: 7, lang: "hi" });
  });

  it("deviceId() makes and keeps a valid id; sessionMeta() makes a fresh one", () => {
    const id = deviceId();
    expect(id).toMatch(/^[A-Za-z0-9-]{8,40}$/);
    expect(deviceId()).toBe(id);
    expect(JSON.parse(localStorage.getItem("ek.device")!)).toBe(id);
    localStorage.setItem("ek.device", JSON.stringify("bad id!"));
    expect(deviceId()).not.toBe("bad id!");
    const meta = sessionMeta();
    expect(meta).toMatchObject({ firstBreakMs: null, firstDriftMs: null });
    expect(Date.parse(meta.startedAt)).not.toBeNaN();
  });
});
