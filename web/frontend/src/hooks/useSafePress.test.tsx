import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useSafePress } from "./useSafePress";

let clock = 0;
const now = () => clock;

function SafeButton({ onPress, cooldownMs }: { onPress: () => void; cooldownMs?: number }) {
  const { pressProps } = useSafePress(onPress, { cooldownMs, now });
  return <button type="button" {...pressProps}>Next</button>;
}

function setup(cooldownMs?: number) {
  const onPress = vi.fn();
  render(<SafeButton onPress={onPress} cooldownMs={cooldownMs} />);
  return { onPress, button: screen.getByRole("button", { name: "Next" }) };
}

/** A full mouse press (pointer down + up) as React Aria sees it. */
function mousePress(el: HTMLElement) {
  fireEvent.pointerDown(el, { pointerId: 1, pointerType: "mouse", button: 0, width: 1, height: 1, pressure: 0.5, detail: 1 });
  fireEvent.mouseDown(el, { button: 0, detail: 1 });
  fireEvent.pointerUp(el, { pointerId: 1, pointerType: "mouse", button: 0, width: 1, height: 1, pressure: 0.5, detail: 1 });
  fireEvent.mouseUp(el, { button: 0, detail: 1 });
  fireEvent.click(el, { button: 0, detail: 1 });
}

function keyPress(el: HTMLElement, key: "Enter" | " ") {
  const code = key === "Enter" ? "Enter" : "Space";
  act(() => el.focus());
  fireEvent.keyDown(el, { key, code });
  fireEvent.keyUp(el, { key, code });
}

describe("useSafePress (the 500 ms tap shield)", () => {
  afterEach(() => { cleanup(); clock = 0; });

  it("a double tap within 500 ms fires once", () => {
    const { onPress, button } = setup();
    clock = 1000; mousePress(button);
    clock = 1499; mousePress(button);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("presses 500 ms or more apart both fire", () => {
    const { onPress, button } = setup();
    clock = 1000; mousePress(button);
    clock = 1500; mousePress(button);
    clock = 2600; mousePress(button);
    expect(onPress).toHaveBeenCalledTimes(3);
  });

  it("the cooldown counts from the last accepted press, not the last ignored one", () => {
    const { onPress, button } = setup();
    clock = 1000; mousePress(button);
    clock = 1400; mousePress(button);   // ignored
    clock = 1550; mousePress(button);   // 550 ms after the accepted one: fires
    expect(onPress).toHaveBeenCalledTimes(2);
  });

  it("a virtual click (screen reader, switch access) is a press too", () => {
    const { onPress, button } = setup();
    clock = 1000; fireEvent.click(button, { detail: 0 });
    clock = 1100; fireEvent.click(button, { detail: 0 });
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("Enter works from the keyboard", () => {
    const { onPress, button } = setup();
    clock = 1000; keyPress(button, "Enter");
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("Space works from the keyboard", () => {
    const { onPress, button } = setup();
    clock = 1000; keyPress(button, " ");
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("a key bounce within 500 ms fires once; a later key press fires again", () => {
    const { onPress, button } = setup();
    clock = 1000; keyPress(button, "Enter");
    clock = 1200; keyPress(button, " ");
    clock = 1700; keyPress(button, "Enter");
    expect(onPress).toHaveBeenCalledTimes(2);
  });

  it("each simulated press is one React Aria press (so the shield is what drops repeats)", () => {
    const { onPress, button } = setup(0);
    clock = 1000; mousePress(button);
    expect(onPress).toHaveBeenCalledTimes(1);
    keyPress(button, "Enter");
    expect(onPress).toHaveBeenCalledTimes(2);
  });

  it("the cooldown is configurable", () => {
    const { onPress, button } = setup(1000);
    clock = 1000; mousePress(button);
    clock = 1800; mousePress(button);
    clock = 2000; mousePress(button);
    expect(onPress).toHaveBeenCalledTimes(2);
  });
});
