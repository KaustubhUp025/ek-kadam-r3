// The app shell's shared state (S1.5, UI5): language, sensory comfort and the status lines.
// Everything lives where r3/ui keeps it, so a browser can switch frontends and keep its choices:
//   language, theme, pictures, tap shield, patience -> fields of the ek.settings JSON;
//   mute, slower, freeze motion -> ek.mute, ek.slower, ek.still (turn.js comfort toggles).
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { getLang, setLang, type Lang } from "../i18n";
import { saveSettings, settings, store, thirdPartyVoiceAllowed, type Theme } from "../lib/storage";
import { SAFE_PRESS_COOLDOWN_MS } from "../hooks/useSafePress";
import type { Page } from "../App";

/** Slower speech plays at 0.85x, as turn.js does (user, 9 Dec); the wait grows by 2 s in the machine. */
export const SLOWER_RATE = 0.85;

export interface Comfort {
  mute: boolean;
  slower: boolean;
  still: boolean;
  theme: Theme;
  pictures: boolean;
  tapShield: boolean;
  patience: number;
}

export interface Shell {
  page: Page;
  lang: Lang;
  toggleLang: () => void;
  /** Under-16 learners need the 2 s hold to reach setup; 16+ (confirmed) do not. */
  adultLearner: boolean;
  comfort: Comfort;
  setComfort: (patch: Partial<Comfort>) => void;
  /** Speech rate for useSpeech.play(). */
  rate: number;
  /** Cooldown for useSafePress: 500 ms with the tap shield, 0 without. */
  cooldownMs: number;
  status: string;
  setStatus: (text: string) => void;
  onlineState: string;
  setOnlineState: (text: string) => void;
  online: boolean;
}

export function readComfort(): Comfort {
  const s = settings();
  return {
    mute: store.get("mute", false) === true,
    slower: store.get("slower", false) === true,
    still: store.get("still", false) === true,
    theme: s.theme === "slate" ? "slate" : "paper",
    pictures: s.pictures !== false,
    tapShield: s.tapShield !== false,
    patience: Math.min(8, Math.max(3, Math.round(Number(s.patience) || 4))),
  };
}

export function writeComfort(patch: Partial<Comfort>): void {
  if (patch.mute !== undefined) store.set("mute", patch.mute);
  if (patch.slower !== undefined) store.set("slower", patch.slower);
  if (patch.still !== undefined) store.set("still", patch.still);
  const { theme, pictures, tapShield, patience } = patch;
  const s: Record<string, unknown> = { theme, pictures, tapShield, patience };
  for (const k of Object.keys(s)) if (s[k] === undefined) delete s[k];
  if (Object.keys(s).length) saveSettings(s);
}

/** Puts theme and motion on <html>, and the learner look on <body>, so tokens.css applies. */
export function applyDocument(page: Page, comfort: Comfort, lang: Lang, adultLearner: boolean): void {
  const html = document.documentElement;
  html.lang = lang;
  html.dataset.theme = comfort.theme;
  if (comfort.still) html.dataset.motion = "off"; else delete html.dataset.motion;
  document.body.classList.toggle("learner", page === "child");
  document.body.classList.toggle("adult", page !== "child");
  if (page === "child" && adultLearner) document.body.dataset.learnerMode = "adult";
  else delete document.body.dataset.learnerMode;
}

const ShellCtx = createContext<Shell | null>(null);

export function ShellProvider({ page, children }: { page: Page; children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(getLang);
  const [comfort, setComfortState] = useState<Comfort>(readComfort);
  const [status, setStatus] = useState("");
  const [onlineState, setOnlineState] = useState("");
  const [online, setOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine));
  const adultLearner = thirdPartyVoiceAllowed(settings());

  const toggleLang = useCallback(() => {
    const next: Lang = getLang() === "hi" ? "en" : "hi";
    setLang(next);
    setLangState(next);
  }, []);

  const setComfort = useCallback((patch: Partial<Comfort>) => {
    writeComfort(patch);
    setComfortState((c) => ({ ...c, ...patch }));
  }, []);

  useEffect(() => { applyDocument(page, comfort, lang, adultLearner); }, [page, comfort, lang, adultLearner]);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    const sync = () => { setLangState(getLang()); setComfortState(readComfort()); };
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    window.addEventListener("ek:lang", sync);
    window.addEventListener("storage", sync);   // another tab changed ek.*
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
      window.removeEventListener("ek:lang", sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const value = useMemo<Shell>(() => ({
    page, lang, toggleLang, adultLearner, comfort, setComfort,
    rate: comfort.slower ? SLOWER_RATE : 1,
    cooldownMs: comfort.tapShield ? SAFE_PRESS_COOLDOWN_MS : 0,
    status, setStatus, onlineState, setOnlineState, online,
  }), [page, lang, toggleLang, adultLearner, comfort, setComfort, status, onlineState, online]);

  return <ShellCtx.Provider value={value}>{children}</ShellCtx.Provider>;
}

export function useShell(): Shell {
  const shell = useContext(ShellCtx);
  if (!shell) throw new Error("useShell() outside <ShellProvider>");
  return shell;
}
