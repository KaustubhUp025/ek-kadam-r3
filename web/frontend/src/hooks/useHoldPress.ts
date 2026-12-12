// Press and hold (turn.js holdToLeave): a child's setup button only opens after 2 s, so setup is
// not opened by accident. Pointer, touch and held Enter / Space all work; letting go early cancels.
// No progress animation: the label changes to a word ("Keep holding…") while the press lasts.
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

export const HOLD_MS = 2000;

export interface HoldPress {
  holding: boolean;
  holdProps: {
    onPointerDown: (e: PointerEvent) => void;
    onPointerUp: () => void;
    onPointerLeave: () => void;
    onPointerCancel: () => void;
    onKeyDown: (e: KeyboardEvent) => void;
    onKeyUp: () => void;
    onBlur: () => void;
    onContextMenu: (e: { preventDefault: () => void }) => void;
  };
}

export function useHoldPress(onHeld: () => void, { ms = HOLD_MS, enabled = true } = {}): HoldPress {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef(onHeld);
  latest.current = onHeld;
  const [holding, setHolding] = useState(false);

  const cancel = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setHolding(false);
  }, []);
  const begin = useCallback(() => {
    if (!enabled || timer.current) return;
    setHolding(true);
    timer.current = setTimeout(() => { timer.current = null; setHolding(false); latest.current(); }, ms);
  }, [enabled, ms]);

  useEffect(() => cancel, [cancel]);

  return {
    holding,
    holdProps: {
      onPointerDown: (e) => { if (e.button === 0) begin(); },
      onPointerUp: cancel,
      onPointerLeave: cancel,
      onPointerCancel: cancel,
      onKeyDown: (e) => { if (!e.repeat && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); begin(); } },
      onKeyUp: cancel,
      onBlur: cancel,
      onContextMenu: (e) => e.preventDefault(),   // a long touch must not open the browser menu
    },
  };
}
