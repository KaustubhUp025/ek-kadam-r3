// r5 live voice: the order clip -> live -> browser -> silent, no paid request without a ref or a sign-in,
// and stop() cancels a request in flight.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createSpeaker, pickVoice, type AudioLike, type LiveClip, type SpeechDeps, type UtteranceLike } from "./useSpeech";
import { speakClip, type SpeakRef } from "../lib/sheets";
import { store } from "../lib/storage";

afterEach(() => { localStorage.clear(); vi.restoreAllMocks(); });

const REF: SpeakRef = { kind: "question", sheet_id: "S1", card_id: "c1", lang: "en", consent_at: "2026-12-12T10:00:00Z" };

function rig({ manifest = {}, live }: { manifest?: Record<string, Record<string, string>>;
  live?: (ref: SpeakRef, signal: AbortSignal) => Promise<LiveClip> } = {}) {
  const played: string[] = [];
  const spoken: UtteranceLike[] = [];
  const audios: AudioLike[] = [];
  class Utterance implements UtteranceLike {
    lang = ""; rate = 1; voice: unknown = null; onend: (() => void) | null = null; onerror: (() => void) | null = null;
    constructor(readonly text: string) {}
  }
  const deps: SpeechDeps = {
    loadManifest: async () => manifest,
    createAudio: (src) => {
      const audio: AudioLike = { playbackRate: 1, onended: null, onerror: null, pause: vi.fn(),
        play: () => { played.push(src); return Promise.resolve(); } };
      audios.push(audio);
      return audio;
    },
    fetchLive: live,
    synth: { getVoices: () => [{ lang: "en-IN", name: "Microsoft Ravi" }, { lang: "en-IN", name: "Microsoft Neerja Online" }],
      speak: (u) => { spoken.push(u); }, cancel: vi.fn(), pause: vi.fn(), resume: vi.fn() },
    Utterance,
    setTimeout: (fn) => { fn(); return 0; },
  };
  return { deps, played, spoken, audios };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("useSpeech fallback order (r5 live voice)", () => {
  it("plays a recorded clip first and never asks the server", async () => {
    const live = vi.fn();
    const r = rig({ manifest: { app: { Hello: "hello.wav" } }, live });
    const done = createSpeaker(r.deps).play("Hello", { ref: REF });
    await tick();
    expect(r.played).toEqual(["/static/audio/hello.wav"]);
    r.audios[0].onended?.();
    expect(await done).toBe("clip");
    expect(live).not.toHaveBeenCalled();
  });

  it("uses the live voice when a ref is given, and frees the clip at the end", async () => {
    const release = vi.fn();
    const live = vi.fn(async () => ({ src: "blob:1", release }));
    const r = rig({ live });
    const done = createSpeaker(r.deps).play("What is a leaf?", { ref: REF });
    await tick(); await tick();
    expect(live).toHaveBeenCalledWith(REF, expect.any(AbortSignal));
    expect(r.played).toEqual(["blob:1"]);
    r.audios[0].onended?.();
    expect(await done).toBe("live");
    expect(release).toHaveBeenCalled();
    expect(r.spoken).toHaveLength(0);
  });

  it("without a ref, goes straight to the browser voice", async () => {
    const live = vi.fn();
    const r = rig({ live });
    const done = createSpeaker(r.deps).play("Hello there");
    await tick();
    expect(live).not.toHaveBeenCalled();
    expect(r.spoken).toHaveLength(1);
    r.spoken[0].onend?.();
    expect(await done).toBe("browser");
  });

  it("falls through quietly to the browser voice when the server says no", async () => {
    const r = rig({ live: async () => null });
    const done = createSpeaker(r.deps).play("Hello there", { ref: REF });
    await tick(); await tick();
    expect(r.spoken).toHaveLength(1);
    r.spoken[0].onend?.();
    expect(await done).toBe("browser");
  });

  it("falls through when the live request fails", async () => {
    const r = rig({ live: async () => { throw new Error("offline"); } });
    const done = createSpeaker(r.deps).play("Hello there", { ref: REF });
    await tick(); await tick();
    r.spoken[0].onend?.();
    expect(await done).toBe("browser");
  });

  it("stop() during a request cancels it, and nothing plays afterwards", async () => {
    let signal: AbortSignal | null = null;
    let answer: (clip: LiveClip) => void = () => {};
    const release = vi.fn();
    const r = rig({ live: (_ref, s) => { signal = s; return new Promise((resolve) => { answer = resolve; }); } });
    const speaker = createSpeaker(r.deps);
    const done = speaker.play("Hello there", { ref: REF });
    await tick();
    speaker.stop();
    expect(await done).toBe("stopped");
    expect(signal!.aborted).toBe(true);
    answer({ src: "blob:late", release });
    await tick();
    expect(r.played).toEqual([]);
    expect(r.spoken).toHaveLength(0);
    expect(release).toHaveBeenCalled();
  });

  it("the simulated child on /judge never gets the live voice", async () => {
    const live = vi.fn();
    const r = rig({ live });
    expect(await createSpeaker(r.deps).play("my answer", { who: "child", ref: REF })).toBe("silent");
    expect(live).not.toHaveBeenCalled();
  });
});

describe("browser voice choice", () => {
  it("prefers an Indian woman's voice by name, in the line's language", () => {
    const voices = [{ lang: "hi-IN", name: "Google हिन्दी" }, { lang: "hi-IN", name: "Microsoft Madhur" },
      { lang: "hi-IN", name: "Microsoft Swara Online" }, { lang: "en-US", name: "Samantha" }];
    expect(pickVoice(voices, "hi-IN")?.name).toBe("Google हिन्दी");
    expect(pickVoice([voices[1], voices[2]], "hi-IN")?.name).toBe("Microsoft Swara Online");
    expect(pickVoice([voices[1]], "hi-IN")?.name).toBe("Microsoft Madhur");
    expect(pickVoice(voices, "en-IN")).toBeUndefined();
  });

  it("sets the line's language and the preferred voice", async () => {
    const r = rig();
    void createSpeaker(r.deps).play("Hello there");
    await tick();
    expect(r.spoken[0].lang).toBe("en-IN");
    expect((r.spoken[0].voice as { name: string }).name).toBe("Microsoft Neerja Online");
  });
});

describe("speakClip", () => {
  it("signed out: no request at all", async () => {
    const f = vi.spyOn(globalThis, "fetch");
    expect(await speakClip(REF, new AbortController().signal)).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });

  it("signed in: sends the ref with the family token; a refusal is null, not an error", async () => {
    store.set("account", { family: "F", token: "T", nickname: "" });
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 403 }));
    expect(await speakClip(REF, new AbortController().signal)).toBeNull();
    const [url, init] = f.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/speak");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer T");
    expect(JSON.parse(init.body as string)).toEqual(REF);
  });
});
