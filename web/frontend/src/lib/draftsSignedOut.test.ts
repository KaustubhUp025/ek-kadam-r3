// Unsent words on a shared device: gone once the server says this sign-in has ended, kept on every other failure.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { accountApi } from "./api";
import { readDraft, writeDraft } from "./drafts";
import { account } from "./storage";

const answer = (status: number) => vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status })));

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("ek.account", JSON.stringify({ family: "ABCD1234", token: "tok-d", nickname: "T" }));
  writeDraft("sh-1", 2, "my unsent words");
});
afterEach(() => vi.unstubAllGlobals());

describe("drafts and the end of a sign-in", () => {
  it("a 401 signs out and clears the drafts", async () => {
    answer(401);
    await expect(accountApi("/api/notebook")).rejects.toThrow();
    expect(account()).toBeNull();
    expect(readDraft("sh-1", 2)).toBeNull();
  });
  it("a network error keeps them", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    await expect(accountApi("/api/notebook")).rejects.toThrow();
    expect(readDraft("sh-1", 2)).toBe("my unsent words");
  });
  it.each([409, 429, 500])("a %i keeps them", async (status) => {
    answer(status);
    await expect(accountApi("/api/notebook")).rejects.toThrow();
    expect(readDraft("sh-1", 2)).toBe("my unsent words");
  });
  it("a 401 for another token (an educator's link) keeps them", async () => {
    answer(401);
    await expect(accountApi("/api/notebook", { token: "other" })).rejects.toThrow();
    expect(readDraft("sh-1", 2)).toBe("my unsent words");
  });
});
