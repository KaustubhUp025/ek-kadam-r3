// Speaking: a port of web/static/js/voice.js, plus the r5 live voice. In order: a committed clip if the words
// are fixed (/static/audio/manifest.json); the live voice (POST /api/speak, Gemini's Sulafat) when the caller
// names what is being read (`ref`) and the family is signed in; the browser's own voice; otherwise a silent
// "reading" wait so captions can move on. Any failure falls through quietly to the next one.
// Every browser API is injectable for tests. Line numbers in comments point to voice.js.

import { useEffect, useMemo } from "react";
import { speakClip, type SpeakRef } from "../lib/sheets";

export type { SpeakRef };
export type SpeakOutcome = "clip" | "live" | "browser" | "silent" | "stopped";
export type Manifest = Record<string, Record<string, string>>;

export interface AudioLike {
  playbackRate: number;
  onended: (() => void) | null;
  onerror: (() => void) | null;
  play(): Promise<void>;
  pause(): void;
}
export interface UtteranceLike {
  lang: string;
  rate: number;
  voice: unknown;
  onend: (() => void) | null;
  onerror: (() => void) | null;
}
export interface VoiceLike { lang: string; name?: string }
export interface SynthLike {
  getVoices(): VoiceLike[];
  speak(utterance: UtteranceLike): void;
  cancel(): void;
  pause(): void;
  resume(): void;
}
export type LiveClip = { src: string; release: () => void } | null;

export interface SpeechDeps {
  loadManifest: () => Promise<Manifest>;
  createAudio: (src: string) => AudioLike;
  /** The live voice for `ref`, or null. Must reject when `signal` aborts. */
  fetchLive?: (ref: SpeakRef, signal: AbortSignal) => Promise<LiveClip>;
  synth?: SynthLike;
  Utterance?: new (text: string) => UtteranceLike;
  setTimeout: (fn: () => void, ms: number) => unknown;
}

export interface PlayOptions { who?: string; rate?: number; ref?: SpeakRef }

export interface Speaker {
  play: (text: string, options?: PlayOptions) => Promise<SpeakOutcome>;
  stop: () => void;
  pause: () => void;
  resume: () => void;
}

export function browserSpeechDeps(): SpeechDeps {
  const g = globalThis as unknown as {
    speechSynthesis?: SynthLike;
    SpeechSynthesisUtterance?: new (text: string) => UtteranceLike;
  };
  return {
    loadManifest: () => fetch("/static/audio/manifest.json")
      .then((reply) => (reply.ok ? reply.json() as Promise<Manifest> : {}))
      .catch(() => ({})),
    createAudio: (src) => new Audio(src) as unknown as AudioLike,
    fetchLive: speakClip,
    synth: g.speechSynthesis,
    Utterance: g.SpeechSynthesisUtterance,
    setTimeout: (fn, ms) => setTimeout(fn, ms),
  };
}

// The user's voice choice (11 Dec): an Indian woman's voice when the device has one, by name.
const PREFERRED = /swara|neerja|heera|kalpana|google हिन्दी|female/i;

/** The browser voice for `lang` ("hi-IN" or "en-IN"): a preferred Indian female voice first, then any in `lang`. */
export function pickVoice(voices: VoiceLike[], lang: string): VoiceLike | undefined {
  const same = voices.filter((v) => v.lang.replace("_", "-").toLowerCase() === lang.toLowerCase());
  return same.find((v) => PREFERRED.test(v.name ?? "")) ?? same[0];
}

/** The Voice module (voice.js:3-72) over injected dependencies. */
export function createSpeaker(deps: SpeechDeps): Speaker {
  let manifest: Manifest = {};
  let audio: AudioLike | null = null;
  let request: AbortController | null = null;
  let release: (() => void) | null = null;
  let finish: ((how: SpeakOutcome) => void) | null = null;
  let turn = 0;
  const ready = deps.loadManifest().then((found) => { manifest = found ?? {}; }).catch(() => {});

  const freeClip = () => { release?.(); release = null; };

  function stop() {   // voice.js:13-21
    turn += 1;
    const done = finish;
    finish = null;
    request?.abort();
    request = null;
    audio?.pause();
    audio = null;
    freeClip();
    deps.synth?.cancel();
    done?.("stopped");
  }

  async function play(text: string, { who = "app", rate = 1, ref }: PlayOptions = {}) {   // voice.js:24-64
    stop();
    const mine = turn;
    await ready;
    if (mine !== turn) return "stopped" as const;
    return new Promise<SpeakOutcome>((resolve) => {
      finish = resolve;
      const end = (how: SpeakOutcome) => {
        if (finish !== resolve) return;
        finish = null;
        freeClip();
        resolve(how);
      };
      const reading = () => { deps.setTimeout(() => end("silent"), 1000 + text.length * 60); };
      const browser = () => {
        if (finish !== resolve) return;
        freeClip();
        const synth = deps.synth;
        // The simulated child is never given the app's browser voice.
        if (who === "child" || !synth || !deps.Utterance || !synth.getVoices().length) {
          reading();
          return;
        }
        const utterance = new deps.Utterance(text);
        // Hindi lines are in Devanagari: give them a Hindi voice; everything else Indian English.
        utterance.lang = /[ऀ-ॿ]/.test(text) ? "hi-IN" : "en-IN";
        const fit = pickVoice(synth.getVoices(), utterance.lang);
        if (fit) utterance.voice = fit;
        utterance.rate = 0.85 * rate;
        utterance.onend = () => end("browser");
        utterance.onerror = () => end("silent");
        synth.speak(utterance);
      };
      const playSrc = (src: string, how: SpeakOutcome, fallback: () => void) => {
        const clip = deps.createAudio(src);
        audio = clip;
        clip.playbackRate = rate;
        clip.onended = () => end(how);
        clip.onerror = fallback;
        clip.play().catch((error: unknown) => {
          if ((error as { name?: string })?.name === "NotAllowedError") reading();   // no tap on the page yet
        });
      };
      const live = () => {
        if (!ref || !deps.fetchLive || who === "child") { browser(); return; }
        const controller = new AbortController();
        request = controller;
        deps.fetchLive(ref, controller.signal).then((found) => {
          if (request === controller) request = null;
          if (finish !== resolve || controller.signal.aborted) { found?.release(); return; }
          if (!found) { browser(); return; }
          release = found.release;
          playSrc(found.src, "live", browser);
        }, () => { if (request === controller) request = null; if (!controller.signal.aborted) browser(); });
      };
      const name = manifest[who]?.[text];
      if (!name) { live(); return; }
      playSrc(`/static/audio/${name}`, "clip", live);
    });
  }

  return {
    play,
    stop,
    pause() { audio?.pause(); deps.synth?.pause(); },
    resume() { audio?.play().catch(() => {}); deps.synth?.resume(); },
  };
}

/** One speaker per component; stops speaking on unmount. */
export function useSpeech(deps?: SpeechDeps): Speaker {
  const speaker = useMemo(() => createSpeaker(deps ?? browserSpeechDeps()), [deps]);
  useEffect(() => () => speaker.stop(), [speaker]);
  return speaker;
}
