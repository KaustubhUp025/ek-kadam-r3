import type { SpeakOutcome } from "../hooks/useSpeech";

/** How long after the app's voice ends before the microphone listens again. */
export const ECHO_MS = 250;

/** After the app has spoken, open the microphone again: a moment later, so the end of our own voice is not
 *  heard as the learner's, and only if no newer line has started speaking meanwhile. */
export async function reopenMic(how: SpeakOutcome, stillMine: () => boolean, reopen: () => void,
  wait: (ms: number) => Promise<unknown> = (ms) => new Promise((resolve) => setTimeout(resolve, ms))): Promise<void> {
  if (how !== "stopped") await wait(ECHO_MS);
  if (stillMine()) reopen();
}
