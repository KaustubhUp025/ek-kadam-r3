// A9: the X-Ray numbers come only from JudgeTelemetry; with none, the pane says so (no invented numbers).
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { SplitXRay, xrayRows } from "./SplitXRay";
import { JUDGE_DEMO } from "../data/fixtures";

afterEach(cleanup);

describe("A9 split X-Ray", () => {
  it("rows read straight from the telemetry, in words", () => {
    expect(xrayRows(JUDGE_DEMO).map((r) => r.value)).toEqual(["Name hidden", "3 questions", "4.2 s", "3 checked", "Clue 1 of 3", "Deleted"]);
    expect(xrayRows({ ...JUDGE_DEMO, max_clue_rung: 0, audio_deleted: null }).map((r) => r.value).slice(4)).toEqual(["No clue", "No audio"]);
  });
  it("without ?demo and without a session there are no numbers, only the empty line", () => {
    const { container } = render(<SplitXRay />);
    expect(container.querySelector(".xray-rows")).toBeNull();
    expect(container.querySelector(".xray-empty")!.textContent).toMatch(/No session yet/);
    expect(container.querySelector(".xray-frame")!.hasAttribute("inert")).toBe(true);
  });
});
