import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ShellProvider } from "../shell/ShellContext";
import { setLang } from "../i18n";
import { BarCard, Btn, ClueRung, DoubtCard, LangToggle, PauseMeter, Progress, Reflection, SpineStrip, Tag, TermGloss, WisprField } from "./kit";

afterEach(() => { cleanup(); setLang("en"); });
const wrap = (ui: React.ReactNode) => render(<ShellProvider page="parent">{ui}</ShellProvider>);

describe("ui kit: every colour comes with a word", () => {
  it("tags carry their word", () => {
    wrap(<><Tag tone="done">Done</Tag><Tag tone="now">Now</Tag><Tag tone="doubt">Doubt</Tag></>);
    for (const w of ["Done", "Now", "Doubt"]) expect(screen.getByText(w)).toBeTruthy();
  });
  it("bar cards name their bar class and hold content", () => {
    const { container } = wrap(<BarCard bar="doubt"><p>x</p></BarCard>);
    expect(container.querySelector(".barcard.bar-doubt")?.textContent).toBe("x");
  });
  it("clue rung says Clue n of 3 and its kind", () => {
    wrap(<ClueRung n={2} text="Is it new loans or old loans?" />);
    expect(screen.getByText("Clue 2 of 3")).toBeTruthy();
    expect(screen.getByText("Choose one")).toBeTruthy();
  });
  it("reflection words both states", () => {
    wrap(<><Reflection state="ok" quote="a" note="b" /><Reflection state="missing" quote="c" note="d" /></>);
    expect(screen.getByText("You explained this part")).toBeTruthy();
    expect(screen.getByText("One part missing")).toBeTruthy();
  });
  it("spine strip and progress give every step a state word", () => {
    const { container } = wrap(<><SpineStrip steps={[{ label: "A", state: "done" }, { label: "B", state: "now" }, { label: "C", state: "next" }]} />
      <Progress states={["now", "next", "next"]} caption="Link 1 of 3 · Now" /></>);
    const words = [...container.querySelectorAll(".spine-state")].map((e) => e.textContent);
    expect(words).toEqual(["Done", "Now", "Next"]);
    expect(container.querySelector(".steps [aria-current=step]")?.textContent).toContain("Now");
    for (const li of container.querySelectorAll(".prog-step")) expect(li.textContent).toMatch(/Now|Next|Done/);
  });
  it("pause meter is labelled, not a countdown", () => {
    wrap(<PauseMeter ticks={3} />);
    expect(screen.getByRole("img").getAttribute("aria-label")).toBe("Pause so far: 3 of 8");
  });
  it("doubt card and gloss show their texts", () => {
    const close = vi.fn();
    wrap(<><DoubtCard question="What is a reset date?" answer="The day…" example="a home loan" />
      <TermGloss term="sunlight" gloss="The light from the sun." onClose={close} /></>);
    expect(screen.getByText("Your doubt")).toBeTruthy();
    expect(screen.getByText("Example: a home loan")).toBeTruthy();
    fireEvent.click(screen.getByText("Close"));
    expect(close).toHaveBeenCalled();
  });
});

describe("ui kit: controls", () => {
  it("buttons render a native button with the variant and size classes", () => {
    wrap(<><Btn variant="primary">Start</Btn><Btn variant="stone" size="learner" safe onPress={() => {}}>Take a break</Btn></>);
    expect(screen.getByRole("button", { name: "Start" }).className).toContain("btn-primary btn-adult");
    expect(screen.getByRole("button", { name: "Take a break" }).className).toContain("btn-learner");
  });
  it("language toggle keeps .lang and marks the active option", () => {
    const on = vi.fn();
    const { container } = wrap(<LangToggle lang="en" onChange={on} />);
    expect(container.querySelector(".lang")).toBeTruthy();
    expect(screen.getByRole("button", { name: "English" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "हिन्दी" }));
    expect(on).toHaveBeenCalledWith("hi");
  });
  it("Wispr field is labelled, and paused is read-only with its word", () => {
    wrap(<WisprField id="w1" state="paused" value="text" onChange={() => {}} />);
    const box = screen.getByLabelText("Your words") as HTMLTextAreaElement;
    expect(box.readOnly).toBe(true);
    expect(screen.getByText("Paused while asking a doubt")).toBeTruthy();
  });
});
