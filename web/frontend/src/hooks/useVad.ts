// Pause detection: a port of web/static/js/vad.js (class Listener) with every browser
// dependency injectable, so it runs in tests without a microphone. Thresholds and timings are
// identical to vad.js (see src/learner/timing.ts). Line numbers in comments point to vad.js.

import { useCallback, useEffect, useMemo, useRef } from "react";
import {
  DEFAULT_PATIENCE_S,
  VAD_FFT_SIZE,
  VAD_FLOOR_KEEP,
  VAD_FLOOR_TAKE,
  VAD_FLOOR_RATIO,
  VAD_INITIAL_FLOOR,
  VAD_MIN_SPEECH_LEVEL,
  VAD_TICK_MS,
  patienceMs as toPatienceMs,
} from "../learner/timing";

// ---------- Minimal shapes of the browser APIs used ----------

export interface AnalyserLike {
  fftSize: number;
  getFloatTimeDomainData(array: Float32Array<ArrayBuffer>): void;
}
export interface AudioContextLike {
  createAnalyser(): AnalyserLike;
  createMediaStreamSource(stream: MediaStream): { connect(node: AnalyserLike): unknown };
  close(): Promise<unknown>;
}
export interface RecorderLike {
  state: string;
  ondataavailable: ((event: { data: Blob }) => void) | null;
  start(timeslice?: number): void;
  stop(): void;
}
export interface RecognitionResultLike {
  isFinal: boolean;
  0: { transcript: string };
}
export interface RecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: { resultIndex: number; results: ArrayLike<RecognitionResultLike> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  start(): void;
  abort(): void;
}

export interface VadDeps {
  getUserMedia: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
  createAudioContext: () => AudioContextLike;
  /** Missing means no recording (vad.js:70). */
  MediaRecorder?: new (stream: MediaStream) => RecorderLike;
  /** Missing means no browser transcript (vad.js:82). */
  SpeechRecognition?: new () => RecognitionLike;
  now: () => number;
  setInterval: (fn: () => void, ms: number) => unknown;
  /** Optional: a one-shot timer (used for the single microphone retry). */
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearInterval: (id: unknown) => void;
  /** The voice bar's level (vad.js dispatches "ek:level" on window). */
  onLevel?: (level: number, speaking: boolean) => void;
}

export type VadErrorCode = "mic" | "speech";

export interface VadCallbacks {
  /** About 10x a second: silent ms (0 while speaking) and whether any speech was heard (vad.js:65). */
  onPause?: (silentMs: number, heardSpeech: boolean) => void;
  /** English text kept from vad.js for parity; pages should show an i18n string for `code`. */
  onError?: (code: VadErrorCode, message: string) => void;
}

const RETRY_MS = 400;
const STUCK_MS = 3500;       // sound heard but no words from Chrome for this long: start its recogniser again
const MAX_RESTARTS = 3;
const MIC_MESSAGE = "The microphone is not available. You can type or tap instead.";
const SPEECH_MESSAGE = "Speech to text is not working. You can type or tap instead.";

export function browserVadDeps(): VadDeps {
  const w = globalThis as unknown as {
    SpeechRecognition?: new () => RecognitionLike;
    webkitSpeechRecognition?: new () => RecognitionLike;
    MediaRecorder?: new (stream: MediaStream) => RecorderLike;
    dispatchEvent?: (event: Event) => boolean;
  };
  return {
    getUserMedia: (c) => navigator.mediaDevices.getUserMedia(c),
    createAudioContext: () => new AudioContext() as unknown as AudioContextLike,
    MediaRecorder: w.MediaRecorder,
    SpeechRecognition: w.SpeechRecognition || w.webkitSpeechRecognition,
    now: () => performance.now(),
    setInterval: (fn, ms) => setInterval(fn, ms),
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearInterval: (id) => clearInterval(id as ReturnType<typeof setInterval>),
    onLevel: (level, speaking) => w.dispatchEvent?.(new CustomEvent("ek:level", { detail: { level, speaking } })),
  };
}

/** One listening segment (vad.js class Listener). */
export class VadListener {
  active = false;
  held = false;
  failed = false;
  heardSpeech = false;
  finalText = "";
  interimText = "";
  quietSince = 0;
  private speechSince = 0;      // when sound began with no words yet from the recogniser
  private restarts = 0;
  floor = VAD_INITIAL_FLOOR;
  private chunks: Blob[] = [];
  private stream: MediaStream | null = null;
  private context: AudioContextLike | null = null;
  private analyser: AnalyserLike | null = null;
  private samples: Float32Array<ArrayBuffer> = new Float32Array(VAD_FFT_SIZE);
  private recorder: RecorderLike | null = null;
  private recognition: RecognitionLike | null = null;
  private timer: unknown = null;

  constructor(
    private readonly deps: VadDeps,
    private readonly useBrowserSpeech: boolean,
    private readonly callbacks: VadCallbacks,
  ) {}

  get text(): string { return `${this.finalText} ${this.interimText}`.trim(); }

  /** vad.js:17-38 */
  async start(): Promise<boolean> {
    this.active = true;
    const constraints = { audio: { echoCancellation: true, noiseSuppression: true } };
    try {
      this.stream = await this.deps.getUserMedia(constraints);
    } catch (first) {
      // A microphone the last turn just released can be busy for a moment: try once more. A refusal
      // (the person said no, or the page is not allowed) is final.
      const name = (first as { name?: string })?.name ?? "";
      if (name === "NotAllowedError" || name === "SecurityError" || !this.active) {
        this.callbacks.onError?.("mic", MIC_MESSAGE);
        return false;
      }
      try {
        await new Promise((resolve) => this.deps.setTimeout?.(() => resolve(null), RETRY_MS) ?? resolve(null));
        this.stream = await this.deps.getUserMedia(constraints);
      } catch {
        this.callbacks.onError?.("mic", MIC_MESSAGE);
        return false;
      }
    }
    if (!this.active) { this.release(); return false; }
    this.context = this.deps.createAudioContext();
    this.analyser = this.context.createAnalyser();
    this.analyser.fftSize = VAD_FFT_SIZE;
    this.context.createMediaStreamSource(this.stream).connect(this.analyser);
    this.samples = new Float32Array(this.analyser.fftSize);
    this.floor = VAD_INITIAL_FLOOR;
    this.quietSince = this.deps.now();
    this.record();
    if (this.useBrowserSpeech) this.recognise();
    this.timer = this.deps.setInterval(() => this.measure(), VAD_TICK_MS);
    return true;
  }

  /** Stop taking words in while the app speaks; reset() listens again (vad.js:41-48). */
  hold(): void {
    this.held = true;
    this.deps.onLevel?.(0, false);
    if (this.recorder?.state === "recording") this.recorder.stop();
    const old = this.recognition;
    this.recognition = null;
    old?.abort();
  }

  /** vad.js:50-66 */
  measure(): void {
    if (this.held || !this.analyser) return;
    this.analyser.getFloatTimeDomainData(this.samples);
    let sum = 0;
    for (const sample of this.samples) sum += sample * sample;
    const level = Math.sqrt(sum / this.samples.length);
    const speaking = level > Math.max(VAD_MIN_SPEECH_LEVEL, this.floor * VAD_FLOOR_RATIO);
    this.deps.onLevel?.(Math.max(0, level - this.floor), speaking);
    if (speaking) {
      this.heardSpeech = true;
      this.quietSince = this.deps.now();
      this.watchRecogniser();
    } else {
      this.floor = this.floor * VAD_FLOOR_KEEP + level * VAD_FLOOR_TAKE;   // follow the room noise
    }
    this.callbacks.onPause?.(speaking ? 0 : this.deps.now() - this.quietSince, this.heardSpeech);
  }

  /** Chrome's speech service sometimes takes audio and never answers (seen on a second turn in one page).
   *  If the microphone hears speech for a few seconds and no words come back, start a fresh recogniser. */
  private watchRecogniser(): void {
    if (!this.useBrowserSpeech || this.failed || this.text) { this.speechSince = 0; return; }
    const now = this.deps.now();
    if (!this.speechSince) { this.speechSince = now; return; }
    if (now - this.speechSince < STUCK_MS || this.restarts >= MAX_RESTARTS) return;
    this.restarts += 1;
    this.speechSince = 0;
    const old = this.recognition;
    this.recognition = null;
    try { old?.abort(); } catch { /* already stopped */ }
    this.recognise();
  }

  /** vad.js:68-74 */
  private record(): void {
    // Each recorder keeps its own array: stop() hands over the old one's last chunk later, and that
    // headerless tail must not become the start of the next segment's audio.
    const chunks: Blob[] = [];
    this.chunks = chunks;
    const Recorder = this.deps.MediaRecorder;
    if (!Recorder || !this.stream) return;
    const recorder = new Recorder(this.stream);
    recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
    recorder.start(250);
    this.recorder = recorder;
  }

  /** vad.js:76-78 */
  blob(): Blob | null {
    return this.chunks.length ? new Blob(this.chunks, { type: this.chunks[0].type }) : null;
  }

  /** vad.js:80-112 */
  private recognise(): void {
    const Recognition = this.deps.SpeechRecognition;
    if (!Recognition) return;
    const recognition = new Recognition();
    recognition.lang = "en-IN";
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.onresult = (event) => {
      if (this.recognition !== recognition) return;
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const words = event.results[i][0].transcript;
        if (event.results[i].isFinal) this.finalText += ` ${words}`;
        else interim += words;
      }
      this.interimText = interim;
      this.heardSpeech = true;
    };
    // Chrome ends recognition after silence; children pause, so start again.
    recognition.onend = () => {
      if (this.active && this.recognition === recognition && !this.failed) {
        try { recognition.start(); } catch { /* already running */ }
      }
    };
    recognition.onerror = (event) => {
      if (["network", "not-allowed", "service-not-allowed", "audio-capture"].includes(event.error)) {
        if (!this.failed) this.callbacks.onError?.("speech", SPEECH_MESSAGE);
        this.failed = true;
      }
    };
    this.recognition = recognition;
    try { recognition.start(); } catch { /* unsupported */ }
  }

  /** Forget what has been said so far, keep the microphone open (vad.js:115-128). */
  reset(): void {
    if (!this.active || !this.stream) return;
    this.held = false;
    this.finalText = "";
    this.interimText = "";
    this.heardSpeech = false;
    this.speechSince = 0;
    this.restarts = 0;
    this.quietSince = this.deps.now();
    if (this.recorder?.state === "recording") this.recorder.stop();
    this.record();
    const old = this.recognition;
    this.recognition = null;
    old?.abort();
    if (this.useBrowserSpeech) this.recognise();
  }

  /** turn.js:278 — the final check restarts the quiet clock so it is not sent again at once. */
  restartQuiet(): void { this.quietSince = this.deps.now(); }

  private release(): void {
    this.stream?.getTracks().forEach((track) => track.stop());
    this.context?.close().catch(() => {});
  }

  /** vad.js:135-142 */
  stop(): void {
    this.active = false;
    if (this.timer !== null) this.deps.clearInterval(this.timer);
    this.timer = null;
    if (this.recorder?.state === "recording") this.recorder.stop();
    this.recognition?.abort();
    this.recognition = null;
    this.release();
  }
}

// ---------- The hook ----------

export interface UseVadOptions extends VadCallbacks {
  /** Seconds of silence before a turn is final: 4, 6 or 8 (r3/ui's slider allows 3-8). */
  patienceS?: number;
  /** "Slower" adds 2 s (turn.js:271). */
  slower?: boolean;
  /** Called once per silence stretch when it reaches the patience, after speech was heard. */
  onPatience?: () => void;
  /** Injected browser APIs; default: the real ones. */
  deps?: VadDeps;
}

export interface VadControls {
  start: (useBrowserSpeech: boolean) => Promise<boolean>;
  stop: () => void;
  hold: () => void;
  reset: () => void;
  restartQuiet: () => void;
  /** The browser transcript so far (listener.text). */
  text: () => string;
  blob: () => Blob | null;
  isActive: () => boolean;
  patienceMs: number;
}

export function useVad(options: UseVadOptions = {}): VadControls {
  const opts = useRef(options);
  opts.current = options;
  const listener = useRef<VadListener | null>(null);
  const patienceMs = toPatienceMs(options.patienceS ?? DEFAULT_PATIENCE_S, options.slower ?? false);
  const patienceRef = useRef(patienceMs);
  patienceRef.current = patienceMs;
  const firedThisSilence = useRef(false);

  const stop = useCallback(() => {
    listener.current?.stop();
    listener.current = null;
  }, []);

  const start = useCallback(async (useBrowserSpeech: boolean) => {
    stop();
    firedThisSilence.current = false;
    const deps = opts.current.deps ?? browserVadDeps();
    const mine = new VadListener(deps, useBrowserSpeech, {
      onError: (code, message) => opts.current.onError?.(code, message),
      onPause: (silent, heard) => {
        if (listener.current !== mine) return;
        opts.current.onPause?.(silent, heard);
        if (silent === 0) { firedThisSilence.current = false; return; }
        if (heard && silent >= patienceRef.current && !firedThisSilence.current) {
          firedThisSilence.current = true;
          opts.current.onPatience?.();
        }
      },
    });
    listener.current = mine;
    const ok = await mine.start();
    if (!ok && listener.current === mine) listener.current = null;
    return ok;
  }, [stop]);

  useEffect(() => stop, [stop]);

  return useMemo<VadControls>(() => ({
    start,
    stop,
    hold: () => listener.current?.hold(),
    reset: () => { firedThisSilence.current = false; listener.current?.reset(); },
    restartQuiet: () => { firedThisSilence.current = false; listener.current?.restartQuiet(); },
    text: () => listener.current?.text ?? "",
    blob: () => listener.current?.blob() ?? null,
    isActive: () => Boolean(listener.current?.active),
    patienceMs,
  }), [start, stop, patienceMs]);
}
