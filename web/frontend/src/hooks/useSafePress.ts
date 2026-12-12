// The 500 ms tap shield (CLAUDE.md §3.5). Built on React Aria's usePress, so mouse, touch,
// pen, keyboard (Enter / Space) and switch access all work; a second press that lands within
// the cooldown of the last accepted press is ignored, whatever device it came from.
//
// `react-aria` is the hooks package that react-aria-components itself depends on (same
// version, already installed); no new dependency is added.

import { useRef } from "react";
import { usePress, type PressEvent, type PressResult } from "react-aria";

export interface SafePressOptions {
  /** Presses closer together than this are dropped. Default 500 ms. */
  cooldownMs?: number;
  isDisabled?: boolean;
  /** Clock, for tests. Default performance.now(). */
  now?: () => number;
}

export interface SafePressResult {
  pressProps: PressResult["pressProps"];
  isPressed: boolean;
}

export const SAFE_PRESS_COOLDOWN_MS = 500;

export function useSafePress(handler: (event: PressEvent) => void, options: SafePressOptions = {}): SafePressResult {
  const { cooldownMs = SAFE_PRESS_COOLDOWN_MS, isDisabled, now = () => performance.now() } = options;
  const last = useRef<number | null>(null);
  const latest = useRef(handler);
  latest.current = handler;

  const { pressProps, isPressed } = usePress({
    isDisabled,
    onPress: (event) => {
      const at = now();
      if (last.current !== null && at - last.current < cooldownMs) return;
      last.current = at;
      latest.current(event);
    },
  });
  return { pressProps, isPressed };
}
