import { describe, expect, it, vi } from "vitest";
import { ECHO_MS, reopenMic } from "./reopenMic";

describe("reopenMic", () => {
  it("waits for the echo of a finished line, then reopens", async () => {
    const order: string[] = [];
    await reopenMic("clip", () => true, () => order.push("reopen"), async (ms) => { order.push(`wait ${ms}`); });
    expect(order).toEqual([`wait ${ECHO_MS}`, "reopen"]);
  });

  it("reopens at once when the line was stopped", async () => {
    const wait = vi.fn(async () => {});
    const reopen = vi.fn();
    await reopenMic("stopped", () => true, reopen, wait);
    expect(wait).not.toHaveBeenCalled();
    expect(reopen).toHaveBeenCalledOnce();
  });

  it("leaves the microphone closed when a newer line started during the wait", async () => {
    let mine = true;
    const reopen = vi.fn();
    await reopenMic("live", () => mine, reopen, async () => { mine = false; });
    expect(reopen).not.toHaveBeenCalled();
  });
});
