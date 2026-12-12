import { useCallback, useEffect, useRef, useState } from "react";
import { commandIn, onlyPunctuation, type VoiceCommand } from "./voiceCommands";

/** How long the box must stay as dictated before a command runs. */
export const COMMAND_PAUSE_MS = 1200;

export interface Heard { command: VoiceCommand; words: string; before: string; after: string }

/** Feed every change of the answer box to `onChange`; `run` is called once a dictated command has settled.
 *  `heard` stays until the next change, so the page can say what it did and offer the words back. */
export function useVoiceCommands(enabled: boolean, run: (heard: Heard) => void) {
  const [heard, setHeard] = useState<Heard | null>(null);
  const pending = useRef<Heard | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const latest = useRef(run);
  latest.current = run;
  const cancel = useCallback(() => { clearTimeout(timer.current); pending.current = null; }, []);
  const clear = useCallback(() => { cancel(); setHeard(null); }, [cancel]);
  useEffect(() => cancel, [cancel]);
  const onChange = useCallback((before: string, after: string) => {
    const waiting = pending.current;
    clear();
    if (!enabled) return;
    const found = waiting && onlyPunctuation(waiting.after, after) ? { ...waiting, after }
      : (() => { const hit = commandIn(before, after); return hit ? { ...hit, before, after } : null; })();
    if (!found) return;
    pending.current = found;
    timer.current = setTimeout(() => { pending.current = null; setHeard(found); latest.current(found); }, COMMAND_PAUSE_MS);
  }, [enabled, clear]);
  return { heard, onChange, clear };
}
