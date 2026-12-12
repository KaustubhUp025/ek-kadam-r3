import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VadListener, useVad, type RecognitionLike, type VadDeps } from "./useVad";

/** A fake microphone whose loudness (RMS) is whatever `mic.level` says. */
function fakeMic() {
  const mic = { level: 0, stopped: 0, closed: 0, levels: [] as number[] };
  const analyser = {
    fftSize: 0,
    getFloatTimeDomainData(array: Float32Array<ArrayBuffer>) { array.fill(mic.level); },
  };
  const stream = { getTracks: () => [{ stop: () => { mic.stopped += 1; } }] } as unknown as MediaStream;
  const deps: VadDeps = {
    getUserMedia: () => Promise.resolve(stream),
    createAudioContext: () => ({
      createAnalyser: () => analyser,
      createMediaStreamSource: () => ({ connect: () => undefined }),
      close: () => { mic.closed += 1; return Promise.resolve(); },
    }),
    now: () => Date.now(),
    setInterval: (fn, ms) => setInterval(fn, ms),
    clearInterval: (id) => clearInterval(id as ReturnType<typeof setInterval>),
    onLevel: (level) => { mic.levels.push(level); },
  };
  return { mic, deps };
}

describe("VadListener (port of vad.js)", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(0); });
  afterEach(() => vi.useRealTimers());

  async function started(useBrowserSpeech = false, extra: Partial<VadDeps> = {}) {
    const { mic, deps } = fakeMic();
    const calls: [number, boolean][] = [];
    const errors: string[] = [];
    const listener = new VadListener({ ...deps, ...extra }, useBrowserSpeech, {
      onPause: (silent, heard) => calls.push([silent, heard]),
      onError: (code) => errors.push(code),
    });
    expect(await listener.start()).toBe(true);
    return { mic, listener, calls, errors };
  }

  it("measures every 100 ms and reports silence as it grows", async () => {
    const { mic, calls } = await started();
    mic.level = 0.1;
    vi.advanceTimersByTime(300);
    expect(calls).toEqual([[0, true], [0, true], [0, true]]);
    mic.level = 0;
    vi.advanceTimersByTime(1500);
    expect(calls.slice(3).map(([s]) => s)).toEqual([100, 200, 300, 400, 500, 600, 700, 800, 900, 1000, 1100, 1200, 1300, 1400, 1500]);
    expect(calls.at(-1)![1]).toBe(true);
  });

  it("silence before any speech says nothing was heard", async () => {
    const { calls } = await started();
    vi.advanceTimersByTime(200);
    expect(calls).toEqual([[100, false], [200, false]]);
  });

  it("speech needs more than 0.015 RMS and more than 2.5x the noise floor (vad.js:56)", async () => {
    const { mic, calls } = await started();
    mic.level = 0.015;   // not above the absolute minimum
    vi.advanceTimersByTime(100);
    expect(calls.at(-1)![0]).toBeGreaterThan(0);
    mic.level = 0.02;    // above 0.015 but the floor (about 0.01) x 2.5 = 0.025 wins
    vi.advanceTimersByTime(100);
    expect(calls.at(-1)![0]).toBeGreaterThan(0);
    mic.level = 0.03;
    vi.advanceTimersByTime(100);
    expect(calls.at(-1)).toEqual([0, true]);
  });

  it("follows the room noise: floor = floor * 0.95 + level * 0.05 while quiet (vad.js:63)", async () => {
    const { mic, listener } = await started();
    mic.level = 0.012;
    vi.advanceTimersByTime(100);
    const rms = Math.fround(0.012);   // the samples are a Float32Array
    expect(listener.floor).toBeCloseTo(0.01 * 0.95 + rms * 0.05, 15);
    mic.level = 0.1;     // speech does not move the floor
    const before = listener.floor;
    vi.advanceTimersByTime(100);
    expect(listener.floor).toBe(before);
  });

  it("hold() stops measuring; reset() starts a fresh segment", async () => {
    const { mic, listener, calls } = await started();
    mic.level = 0.1;
    vi.advanceTimersByTime(100);
    listener.hold();
    mic.level = 0;
    vi.advanceTimersByTime(1000);
    expect(calls).toHaveLength(1);
    listener.reset();
    vi.advanceTimersByTime(200);
    expect(calls.slice(1)).toEqual([[100, false], [200, false]]);
  });

  it("reset() never lets the old recorder's late chunk into the new segment", async () => {
    let made = 0;
    class LateRecorder {
      state = "inactive";
      ondataavailable: ((event: { data: Blob }) => void) | null = null;
      id = ++made;
      start() { this.state = "recording"; setTimeout(() => this.ondataavailable?.({ data: new Blob([`first${this.id}`]) }), 250); }
      // A real MediaRecorder hands over its last chunk after stop() has returned.
      stop() { this.state = "inactive"; setTimeout(() => this.ondataavailable?.({ data: new Blob([`tail${this.id}`]) }), 0); }
    }
    const { listener } = await started(false, { MediaRecorder: LateRecorder });
    vi.advanceTimersByTime(250);
    listener.reset();
    vi.advanceTimersByTime(250);
    expect(await listener.blob()!.text()).toBe("first2");
  });

  it("stop() ends the timer and releases the microphone", async () => {
    const { mic, listener, calls } = await started();
    listener.stop();
    vi.advanceTimersByTime(1000);
    expect(calls).toHaveLength(0);
    expect(mic.stopped).toBe(1);
    expect(mic.closed).toBe(1);
  });

  it("a refused microphone reports 'mic' and returns false", async () => {
    const { deps } = fakeMic();
    const errors: string[] = [];
    const listener = new VadListener({ ...deps, getUserMedia: () => Promise.reject(new Error("denied")) }, false,
      { onError: (code, message) => errors.push(`${code}:${message}`) });
    expect(await listener.start()).toBe(false);
    expect(errors).toEqual(["mic:The microphone is not available. You can type or tap instead."]);
  });

  it("a busy microphone is tried once more; a refusal is final", async () => {
    const { deps } = fakeMic();
    let calls = 0;
    const busy = new Error("busy"); busy.name = "NotReadableError";
    const flaky = { ...deps, getUserMedia: (c: MediaStreamConstraints) => (calls += 1) === 1 ? Promise.reject(busy) : deps.getUserMedia(c) };
    const ok = new VadListener(flaky, false, {});
    expect(await ok.start()).toBe(true);
    expect(calls).toBe(2);
    let refusedCalls = 0;
    const refused = new Error("no"); refused.name = "NotAllowedError";
    const no = new VadListener({ ...deps, getUserMedia: () => { refusedCalls += 1; return Promise.reject(refused); } }, false, {});
    expect(await no.start()).toBe(false);
    expect(refusedCalls).toBe(1);
  });

  it("browser speech: sound with no words for 3.5 s starts a fresh recogniser, at most 3 times", async () => {
    const made: { aborted: boolean; start(): void }[] = [];
    class Quiet implements RecognitionLike {
      lang = ""; continuous = false; interimResults = false; aborted = false;
      onresult: RecognitionLike["onresult"] = null; onend: RecognitionLike["onend"] = null; onerror: RecognitionLike["onerror"] = null;
      constructor() { made.push(this); }
      start() { /* Chrome takes the audio and never answers */ }
      abort() { this.aborted = true; }
    }
    const { mic } = await started(true, { SpeechRecognition: Quiet });
    mic.level = 0.1;
    vi.advanceTimersByTime(3000);
    expect(made).toHaveLength(1);
    vi.advanceTimersByTime(1500);
    expect(made).toHaveLength(2);
    expect(made[0].aborted).toBe(true);
    vi.advanceTimersByTime(30000);
    expect(made.length).toBeLessThanOrEqual(4);   // the first plus at most three restarts
  });

  it("browser speech: collects final and interim words, restarts on end, fails once", async () => {
    const made: FakeRecognition[] = [];
    class FakeRecognition implements RecognitionLike {
      lang = ""; continuous = false; interimResults = false; starts = 0; aborted = false;
      onresult: RecognitionLike["onresult"] = null;
      onend: RecognitionLike["onend"] = null;
      onerror: RecognitionLike["onerror"] = null;
      constructor() { made.push(this); }
      start() { this.starts += 1; }
      abort() { this.aborted = true; }
    }
    const { listener, errors } = await started(true, { SpeechRecognition: FakeRecognition });
    const r = made[0];
    expect(r.lang).toBe("en-IN");
    r.onresult!({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: "plants need" } }, { isFinal: false, 0: { transcript: "sun" } }] });
    expect(listener.text).toBe("plants need sun");
    expect(listener.heardSpeech).toBe(true);
    r.onend!();
    expect(r.starts).toBe(2);
    r.onerror!({ error: "network" });
    r.onerror!({ error: "network" });
    expect(errors).toEqual(["speech"]);
    r.onend!();
    expect(r.starts).toBe(2);   // failed: no restart
    listener.reset();
    expect(listener.text).toBe("");
    expect(r.aborted).toBe(true);
    expect(made).toHaveLength(2);
  });
});

describe("useVad (patience)", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(0); });
  afterEach(() => vi.useRealTimers());

  it.each([[4, false, 4000], [6, false, 6000], [8, false, 8000], [4, true, 6000]])(
    "patience %i s (slower: %s) is %i ms", (patienceS, slower, ms) => {
      const { result } = renderHook(() => useVad({ patienceS, slower, deps: fakeMic().deps }));
      expect(result.current.patienceMs).toBe(ms);
    });

  it("fires onPatience once per silence after speech, and again after new speech", async () => {
    const { mic, deps } = fakeMic();
    const onPatience = vi.fn();
    const onPause = vi.fn();
    const { result, unmount } = renderHook(() => useVad({ patienceS: 6, deps, onPatience, onPause }));
    await act(async () => { expect(await result.current.start(false)).toBe(true); });
    mic.level = 0.1;
    act(() => { vi.advanceTimersByTime(100); });
    mic.level = 0;
    act(() => { vi.advanceTimersByTime(5900); });
    expect(onPatience).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(100); });
    expect(onPatience).toHaveBeenCalledTimes(1);
    act(() => { vi.advanceTimersByTime(3000); });
    expect(onPatience).toHaveBeenCalledTimes(1);
    mic.level = 0.1;
    act(() => { vi.advanceTimersByTime(100); });
    mic.level = 0;
    act(() => { vi.advanceTimersByTime(6000); });
    expect(onPatience).toHaveBeenCalledTimes(2);
    expect(result.current.isActive()).toBe(true);
    const callsBefore = onPause.mock.calls.length;
    unmount();   // stops listening
    act(() => { vi.advanceTimersByTime(1000); });
    expect(onPause.mock.calls.length).toBe(callsBefore);
    expect(mic.stopped).toBe(1);
  });

  it("never fires onPatience when nothing was said", async () => {
    const { deps } = fakeMic();
    const onPatience = vi.fn();
    const { result } = renderHook(() => useVad({ patienceS: 4, deps, onPatience }));
    await act(async () => { await result.current.start(false); });
    act(() => { vi.advanceTimersByTime(10_000); });
    expect(onPatience).not.toHaveBeenCalled();
  });
});
