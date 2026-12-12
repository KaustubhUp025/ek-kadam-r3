// One setting, one button: the name on the left, its current state as a word on the right
// (colour is never the only sign, CLAUDE.md 3.3). aria-pressed carries the state for screen readers.
import { ToggleButton } from "react-aria-components";

export interface ToggleProps {
  id?: string;
  label: string;
  /** The word shown for the current state, e.g. "On", "0.85×", "Slate". */
  stateWord: string;
  hint?: string;
  isSelected: boolean;
  /** The default state; a row away from it gets an accent border (Neon S1.5 review). */
  defaultSelected?: boolean;
  onChange: (next: boolean) => void;
}

export function Toggle({ id, label, stateWord, hint, isSelected, defaultSelected = false, onChange }: ToggleProps) {
  return (
    <ToggleButton id={id} className="toggle" isSelected={isSelected} onChange={onChange}
      data-changed={isSelected !== defaultSelected || undefined}>
      <span className="toggle-text">
        <span className="toggle-label">{label}</span>
        {hint ? <span className="toggle-hint">{hint}</span> : null}
      </span>
      <span className="toggle-state" aria-hidden="true">{stateWord}</span>
    </ToggleButton>
  );
}
