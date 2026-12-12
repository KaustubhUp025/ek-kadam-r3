// Timings shared by the learner machine and the VAD hook. Values are copied from
// web/static/js/turn.js and web/static/js/vad.js; change them there first, never only here.

/** turn.js:5 — silence that triggers one interim (non-final) check per pause. */
export const INTERIM_PAUSE_MS = 1500;
/** turn.js:270 — silence after which the calm "waiting" line shows. */
export const WAITING_SHOWN_MS = 1500;
/** turn.js:252 — shortest silence inside an answer that is kept as a thinking gap. */
export const MIN_GAP_MS = 700;
/** turn.js:260 — at most this many gaps are kept per question. */
export const MAX_GAPS = 50;
/** turn.js:56 — a spoken reply waits this long so it never lands on the learner's last word. */
export const SETTLE_MS = 1000;
/** turn.js:345 — after an echo, the pictures come back after this long. */
export const ECHO_CHOICES_MS = 2000;
/** turn.js:461 — with Wispr and nothing pasted, "send without" appears after this long. */
export const WITHOUT_SHOWN_MS = 4000;
/** turn.js:555 — a due break reminder waits this long again while the learner is answering. */
export const REMINDER_RETRY_MS = 5000;

/** vad.js:36 — how often the level is measured. */
export const VAD_TICK_MS = 100;
/** vad.js:29 */
export const VAD_FFT_SIZE = 1024;
/** vad.js:32 — starting estimate of the room's noise floor. */
export const VAD_INITIAL_FLOOR = 0.01;
/** vad.js:56 — absolute minimum RMS that counts as speech. */
export const VAD_MIN_SPEECH_LEVEL = 0.015;
/** vad.js:56 — speech must be this many times the noise floor. */
export const VAD_FLOOR_RATIO = 2.5;
/** vad.js:63 — noise floor smoothing: floor = floor * 0.95 + level * 0.05. */
export const VAD_FLOOR_KEEP = 0.95;
export const VAD_FLOOR_TAKE = 0.05;

/** Patience choices offered by the React settings (seconds). r3/ui's slider allows 3–8. */
export const PATIENCE_CHOICES = [4, 6, 8] as const;
/** state.js:229 — default patience in seconds. */
export const DEFAULT_PATIENCE_S = 4;
/** turn.js:271 — "Slower" adds this many seconds of patience. */
export const SLOWER_EXTRA_S = 2;

// ---- Turn ending (S-A, 10 Dec; user-approved, Neon chat 4). React only: r3/ui keeps turn.js. ----
/** Silence that sends the interim check (the probe). turn.js sends it at INTERIM_PAUSE_MS;
 *  r4 probes earlier so an early close can land near its target. The pause count stays at 1.5 s. */
export const PROBE_PAUSE_MS = 900;
/** Early close: the answer is reached and the clause is complete. Measured from the end of speech. */
export const EARLY_CLOSE_MS = 1800;
/** Early close with "Slower". */
export const EARLY_CLOSE_SLOWER_MS = 2500;
/** The spoken "saved" line waits this long after a capture (the microphone is already off). */
export const CONFIRM_DELAY_MS = 300;

/** Option 5 (user, 10 Dec; Neon chat 4 reply 9): a verbless Hindi answer phrase ("baarish ki wajah
 *  se") closes later than a finished clause, since a verb may still follow. */
export const PHRASE_CLOSE_MS = 2400;
/** A Hindi answer phrase with "Slower". */
export const PHRASE_CLOSE_SLOWER_MS = 3000;

export function earlyCloseMs(slower: boolean, phrase = false): number {
  if (phrase) return slower ? PHRASE_CLOSE_SLOWER_MS : PHRASE_CLOSE_MS;
  return slower ? EARLY_CLOSE_SLOWER_MS : EARLY_CLOSE_MS;
}

/** turn.js:271 — the silence after which a turn is judged final. */
export function patienceMs(patienceS: number, slower: boolean): number {
  return (patienceS + (slower ? SLOWER_EXTRA_S : 0)) * 1000;
}
