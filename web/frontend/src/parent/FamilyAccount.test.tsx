import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FamilyAccount } from "./FamilyAccount";
import { ShellProvider } from "../shell/ShellContext";

const mount = () => render(<ShellProvider page="parent"><FamilyAccount /></ShellProvider>);
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

const stubFetch = (googleClientId = "") =>
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const u = String(url);
    if (u.includes("/api/accounts")) return new Response(JSON.stringify({ accounts: true }), { status: 200 });
    if (u.includes("/api/config")) return new Response(JSON.stringify({ googleClientId }), { status: 200 });
    if (u.includes("/api/family/me")) return new Response(JSON.stringify({
      family: "ABC-123", kind: "parent", nickname: "", settings: { patience: 4, breakAfter: 0 },
      sharing: false, google: false, hasPin: false,
    }), { status: 200 });
    return new Response("{}", { status: 200 });
  }));

beforeEach(() => { localStorage.clear(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("FamilyAccount once signed in", () => {
  const signInAs = (google: boolean, hasPin: boolean) => {
    localStorage.setItem("ek.account", JSON.stringify({ family: "ABCD-2345", token: "t", nickname: "", google, hasPin }));
    stubFetch("test-client-id.apps.googleusercontent.com");
  };
  it("shows the introduction to a signed-out visitor only", async () => {
    stubFetch("");
    const out = mount();
    await flush();
    expect(out.container.textContent).toContain("Family account (optional)");
    expect(out.container.textContent).toContain("Keep sessions across phones");
    cleanup();
    signInAs(true, false);
    const { container } = mount();
    expect(container.querySelector("#familyTitle")!.textContent).toBe("Family account");
    expect(container.textContent).not.toContain("Keep sessions across phones");
  });
  it("does not mention a PIN to a Google family that has none", () => {
    signInAs(true, false);
    const line = mount().container.querySelector("#famState")!.textContent!;
    expect(line).toContain("ABCD-2345");
    expect(line).not.toContain("PIN");
  });
  it("keeps the code and PIN line for a family with a PIN", () => {
    signInAs(false, true);
    expect(mount().container.querySelector("#famState")!.textContent).toContain("with your PIN");
  });
});

describe("FamilyAccount Google sign-in", () => {
  it("shows no Google UI when googleClientId is empty", async () => {
    stubFetch("");
    const { container } = mount();
    await flush();
    expect(container.querySelector(".google-signin")).toBeNull();
    // The code+PIN panel is still there
    expect(container.querySelector("#famCreate")).toBeTruthy();
    expect(container.querySelector("#famNick")).toBeTruthy();
  });

  it("shows Google button when googleClientId is set", async () => {
    stubFetch("test-client-id.apps.googleusercontent.com");
    const { container } = mount();
    await flush();
    const googleSection = container.querySelector(".google-signin");
    expect(googleSection).toBeTruthy();
    // The attest checkbox exists
    const checkbox = googleSection!.querySelector("input[type=checkbox]");
    expect(checkbox).toBeTruthy();
    // Google button is disabled until attest is checked
    const btn = googleSection!.querySelector("button");
    expect(btn).toBeTruthy();
    expect(btn!.disabled).toBe(true);
    // Code+PIN panel still exists underneath
    expect(container.querySelector("#famCreate")).toBeTruthy();
  });

  it("enables Google button after attest is checked", async () => {
    stubFetch("test-client-id.apps.googleusercontent.com");
    const { container } = mount();
    await flush();
    const checkbox = container.querySelector(".google-signin input[type=checkbox]") as HTMLInputElement;
    const btn = container.querySelector(".google-signin button") as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    await act(async () => { checkbox.click(); });
    expect(btn.disabled).toBe(false);
  });

  it("shows the code+PIN section as secondary when Google is available", async () => {
    stubFetch("test-client-id.apps.googleusercontent.com");
    const { container } = mount();
    await flush();
    expect(container.querySelector(".code-signin.secondary")).toBeTruthy();
  });

  it("renders all required e2e ids (famNick, famPin, famCreate, famCode, famPin2, famSignin)", async () => {
    stubFetch("");
    const { container } = mount();
    await flush();
    for (const id of ["famNick", "famPin", "famCreate", "famCode", "famPin2", "famSignin"]) {
      expect(container.querySelector(`#${id}`), `missing #${id}`).toBeTruthy();
    }
  });
});
