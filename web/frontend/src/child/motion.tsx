/* The two signature moments on /child (user's pick, 9 Dec). Both move only after something happens, each movement is
   one --dur-1 transition (120 ms), and Freeze motion / reduced motion set --dur-1 to 0 so they become instant swaps. */
import { useEffect, useLayoutEffect, useRef, useState } from "react";

/** True for the first paint after `key` changes, then false: lets CSS transition a fresh element in from [data-fresh]. */
export function useFresh(key: unknown): boolean {
  const first = useRef(true);
  const [fresh, setFresh] = useState(false);
  useLayoutEffect(() => {
    if (first.current) { first.current = false; return; }
    setFresh(true);
    const id = requestAnimationFrame(() => requestAnimationFrame(() => setFresh(false)));
    return () => cancelAnimationFrame(id);
  }, [key]);
  return fresh;
}

export const motionOff = (): boolean =>
  document.documentElement.dataset.motion === "off" || Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);

/** "Words land on the sheet": the learner's words are written onto the ruled line one by one. Words already shown
 *  stay put; only new words fade in, a short stagger apart. The text content is exactly `full` (the e2e agents read it). */
export function LandingWords({ full, words }: { full: string; words: string }) {
  const prev = useRef("");             // the words already on the sheet at the last settled paint
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = requestAnimationFrame(() => requestAnimationFrame(() => { prev.current = words; setTick((n) => n + 1); }));
    return () => cancelAnimationFrame(id);
  }, [words]);
  const at = words ? full.indexOf(words) : -1;
  if (at < 0) return <>{full}</>;
  const list = words.split(/(\s+)/);
  // Words that continue what was already shown stay still; a fresh answer starts from the first word.
  const from = prev.current && words.startsWith(prev.current) ? prev.current.split(/(\s+)/).length : prev.current === words ? list.length : 0;
  return (
    <>
      {full.slice(0, at)}
      {list.map((w, i) => (/^\s+$/.test(w) ? w : (
        <span key={i} className="word" data-fresh={i >= from && prev.current !== words ? "" : undefined}
          style={{ ["--i" as string]: Math.min(6, Math.max(0, i - from) / 2) }}>{w}</span>
      )))}
      {full.slice(at + words.length)}
    </>
  );
}
