import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { LandingWords } from "./motion";

describe("LandingWords (words land on the sheet)", () => {
  it("keeps the exact text the e2e agents read, wrapping only the learner's words", () => {
    const { container, rerender } = render(<p><LandingWords full="I heard: the plant uses" words="the plant uses" /></p>);
    expect(container.textContent).toBe("I heard: the plant uses");
    expect(container.querySelectorAll(".word")).toHaveLength(3);
    rerender(<p><LandingWords full="I heard: the plant uses the sun" words="the plant uses the sun" /></p>);
    expect(container.textContent).toBe("I heard: the plant uses the sun");
    expect(container.querySelectorAll(".word")).toHaveLength(5);
  });
  it("falls back to plain text when the template does not contain the words", () => {
    const { container } = render(<p><LandingWords full="Nothing here" words="xyz" /></p>);
    expect(container.textContent).toBe("Nothing here");
    expect(container.querySelector(".word")).toBeNull();
  });
});
