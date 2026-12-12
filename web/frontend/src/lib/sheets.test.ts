import { afterEach, describe, expect, it, vi } from "vitest";
import { currentSheetId, setCurrentSheet, sheets, sheetWrite } from "./sheets";
import { store } from "./storage";

afterEach(() => { localStorage.clear(); vi.restoreAllMocks(); });

const reply = (status: number, body: unknown) =>
  vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify(body), { status }));

describe("sheets client (r5 U2)", () => {
  it("has no current sheet when signed out, even if one was stored", () => {
    setCurrentSheet("S1");
    expect(currentSheetId()).toBe("");
    store.set("account", { family: "F", token: "T", nickname: "" });
    expect(currentSheetId()).toBe("S1");
  });

  it("does nothing on the local (sample) flow", async () => {
    const f = vi.spyOn(globalThis, "fetch");
    expect(await sheetWrite((id) => sheets.start(id))).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });

  it("sends the family token and returns a status code instead of throwing", async () => {
    store.set("account", { family: "F", token: "T", nickname: "" });
    setCurrentSheet("S1");
    const f = reply(409, { detail: "approve every card first" });
    const r = await sheetWrite((id) => sheets.start(id));
    expect(r).toEqual({ ok: false, status: 409 });
    const [url, init] = f.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/sheets/S1/start");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer T");
  });

  it("maps an expired undo to 410", async () => {
    store.set("account", { family: "F", token: "T", nickname: "" });
    setCurrentSheet("S1");
    reply(410, { detail: "gone" });
    expect(await sheetWrite((id) => sheets.restore(id))).toEqual({ ok: false, status: 410 });
  });

  it("sends flags as card ids", async () => {
    store.set("account", { family: "F", token: "T", nickname: "" });
    setCurrentSheet("S1");
    const f = reply(200, { summary: { flagged: ["q2"] } });
    await sheetWrite((id) => sheets.card(id, "q2", { action: "flag", value: true }));
    const [url, init] = f.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/sheets/S1/cards/q2");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(String(init.body))).toEqual({ action: "flag", value: true });
  });
});
