import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { routes, turnForm } from "./api";

type Call = [string, RequestInit];
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  localStorage.clear();
  fetchMock = vi.fn(async () => reply(200, { ok: true }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const lastCall = () => fetchMock.mock.calls.at(-1) as unknown as Call;
const headersOf = (init: RequestInit) => init.headers as Record<string, string>;

describe("api headers, as state.js and account.js send them", () => {
  it("api(): x-device always, x-access-code unless rejected", async () => {
    localStorage.setItem("ek.settings", JSON.stringify({ code: "kite" }));
    await routes.status();
    let [path, init] = lastCall();
    expect(path).toBe("/api/status");
    expect(headersOf(init)["x-device"]).toMatch(/^[A-Za-z0-9-]{8,40}$/);
    expect(headersOf(init)["x-access-code"]).toBe("kite");
    localStorage.setItem("ek.settings", JSON.stringify({ code: "kite", codeRejected: true }));
    await routes.compileText("Q1");
    [path, init] = lastCall();
    expect(path).toBe("/api/compile/text");
    expect(init.method).toBe("POST");
    expect(headersOf(init)["content-type"]).toBe("application/json");
    expect(headersOf(init)["x-access-code"]).toBeUndefined();
    expect(init.body).toBe(JSON.stringify({ text: "Q1", title: "", lang: "en" }));
  });

  it("api() throws the server's detail", async () => {
    fetchMock.mockResolvedValueOnce(reply(400, { detail: "Add some homework text first." }));
    await expect(routes.compileText("")).rejects.toThrow("Add some homework text first.");
  });

  it("accountApi(): Bearer from ek.account, keepalive on writes, forgets the account on 401", async () => {
    localStorage.setItem("ek.account", JSON.stringify({ family: "F", token: "tok", nickname: "" }));
    await routes.share();
    const [, init] = lastCall();
    expect(headersOf(init).authorization).toBe("Bearer tok");
    expect(init.keepalive).toBe(true);
    fetchMock.mockResolvedValueOnce(reply(401, { detail: "This sign-in or link has ended." }));
    await expect(routes.familyMe()).rejects.toMatchObject({ status: 401 });
    expect(localStorage.getItem("ek.account")).toBeNull();
  });

  it("an educator link token is used as given and a 401 keeps ek.account", async () => {
    localStorage.setItem("ek.account", JSON.stringify({ family: "F", token: "tok", nickname: "" }));
    fetchMock.mockResolvedValueOnce(reply(401, {}));
    await expect(routes.sessions("link")).rejects.toThrow("Request failed (401)");
    expect(headersOf(lastCall()[1]).authorization).toBe("Bearer link");
    expect(lastCall()[1].keepalive).toBe(false);
    expect(localStorage.getItem("ek.account")).not.toBeNull();
  });

  it("turnForm() sends turn.js's fields", () => {
    const form = turnForm({ card: { card_id: "q1" } as never, echoPhrases: [], final: true, grace: false,
      consentAt: "", cleaned: "food", browserText: "fud" });
    expect([...form.keys()]).toEqual(["card", "echo_phrases", "final", "grace", "consent_at", "cleaned", "browser_text"]);
    expect(form.get("final")).toBe("true");
    expect(form.get("grace")).toBe("false");
  });
});
