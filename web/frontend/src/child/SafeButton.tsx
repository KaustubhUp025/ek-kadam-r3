// A learner action button behind the 500 ms tap shield (CLAUDE.md 3.5). The cooldown comes from the
// shell, so the parent's "Tap shield: Off" setting turns it to 0. `keepFocus` stops the button
// taking focus from the Wispr field, as turn.js does with mousedown preventDefault (turn.js:490).
import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { mergeProps } from "react-aria";
import { useSafePress } from "../hooks/useSafePress";
import { useShell } from "../shell/ShellContext";

export interface SafeButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onClick" | "children"> {
  onPress: () => void;
  keepFocus?: boolean;
  children: ReactNode;
}

export const SafeButton = forwardRef<HTMLButtonElement, SafeButtonProps>(function SafeButton(
  { onPress, keepFocus, children, disabled, ...rest }, ref) {
  const { cooldownMs } = useShell();
  const { pressProps } = useSafePress(() => onPress(), { cooldownMs, isDisabled: disabled });
  const guard = keepFocus ? { onMouseDown: (e: { preventDefault: () => void }) => e.preventDefault() } : {};
  return (
    <button type="button" ref={ref} disabled={disabled}
      {...(mergeProps(rest, pressProps, guard) as ButtonHTMLAttributes<HTMLButtonElement>)}>{children}</button>
  );
});
