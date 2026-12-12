// Typed localStorage, compatible byte-for-byte with web/static/js/state.js `store` and
// account.js: every key is "ek." + name, every value is JSON. A browser can switch between the
// r3/ui and React frontends and keep its deck, session, settings and family sign-in.

// ---- shapes (from state.js, turn.js, parent.js, sheet.js, account.js and web/app/cards.py)

export interface TapChoice { label: string; icon: string }
export interface Card {
  card_id: string;
  subject: string;
  question_literal: string;
  /** A poem or passage the question refers to, shown above it. Missing means none. */
  passage?: string;
  ncert_keywords: string[];
  concept_rubric: { text: string; required: string[][] };
  tap_choices: TapChoice[];
  scaffolding_ladder: {
    rung_1_highlights: string[];
    rung_2_similar_example: string;
    rung_3_narrow_choices: string[];
    rung_3_cloze_stem?: string;
  };
  /** "open_expressive": any complete, on-topic sentence is the answer. Missing means "rubric". */
  card_mode?: "rubric" | "open_expressive";
  parent_approved: boolean;
}

export interface DiffOp { op: string; heard: string; cleaned: string; chosen: string }

/** One answered (or started) question: turn.js freshEntry() plus what apply() adds. */
export interface SessionEntry {
  question: string;
  subject: string;
  answer: string;
  how: string;             // "voice" | "typed" | "tap" | ""
  heard: string;
  cleaned: string;
  heardBy: string;
  diff: DiffOp[];
  pauses: number;
  echoes: number;
  redirects: number;
  helps: number;
  rung: number;
  fillers: number;
  selfCorrections: number;
  gapsMs: number[];
  prompted?: boolean;
}

/** ek.session is indexed by card number; unanswered positions are null (JSON of a sparse array). */
export type Session = (SessionEntry | null)[];

export interface SessionMeta {
  id: string;
  startedAt: string;
  firstBreakMs: number | null;
  firstDriftMs: number | null;
  reminded?: boolean;
}

export interface SessionNotes { text: string; wispr: boolean; savedAt: string }

export interface EchoPhrase { phrase: string; action: string }   // action: "choices" | "break"

export type Speaker = "under16" | "older";
export type Lang = "en" | "hi";

export interface Settings {
  speaker: Speaker;
  confirmed: boolean;
  /** The tick was made with the 16-17 text that names Google (doubts and voice). Older ticks do not have it. */
  agreed1617?: boolean;
  browserSpeech: boolean;
  wispr: boolean;
  patience: number;
  echoPhrases: EchoPhrase[];
  code: string;
  hideTop: boolean;
  lang?: Lang;
  consentAt?: string;      // ISO time, or "" when withdrawn
  codeRejected?: boolean;
  breakAfter?: number;     // minutes, 0 = off (from the family account)
  // r4 sensory settings (S1.5, UI5). Extra fields in the same ek.settings JSON; r3/ui ignores them.
  theme?: Theme;           // <html data-theme>; default "paper"
  pictures?: boolean;      // picture choices on the learner screen; default true
  tapShield?: boolean;     // useSafePress 500 ms cooldown; default true
  // r5 DPDP option B (11 Dec): the 16+ learner's age band. "1617" is a child under DPDP (90-day cap, parent declaration).
  ageBand?: "1617" | "18" | "";
  // 16+ answer feedback (Neon, 12 Dec): Google's AI may sort the answer (18+, their choice); replies read aloud.
  smartCheck?: boolean;
  readReplies?: boolean;
}

export type Theme = "paper" | "slate";

export interface Account { family: string; token: string; nickname: string; google?: boolean; hasPin?: boolean }

/** Every ek.* localStorage key the vanilla frontend uses, with its value type. */
export interface StoreKeys {
  deck: Card[];
  session: Session;
  demoSession: Session;
  sessionMeta: SessionMeta;
  sessionNotes: SessionNotes;
  demoSessionNotes: SessionNotes;
  settings: Partial<Settings>;
  account: Account;
  device: string;
  copied: string[];        // sheet.js: ids of answers already copied into the notebook
  mute: boolean;           // turn.js comfort toggles
  slower: boolean;
  still: boolean;
  // r5 (newui): A2 parent prep
  deckSource: string;                  // the sample id the deck came from ("" for the parent's own page)
  cardOriginals: Record<string, Card>; // a card as it was before its first edit, for "Undo edit"
  grownupFlags: number[];
  sheetId: string;                     // r5 Part 2: the signed-in family's server sheet for this deck ("" = local/sample)              // A3 "Save for my grown-up": question numbers (0-based) the learner flagged this session; A5 reads them
}
export type StoreKey = keyof StoreKeys;

export const PREFIX = "ek.";

// ---- state.js `store`, same semantics: JSON.parse(...) ?? fallback, quiet on private mode

export const store = {
  get<K extends StoreKey, F = StoreKeys[K]>(key: K, fallback: F): StoreKeys[K] | F {
    try {
      const raw = localStorage.getItem(PREFIX + key);
      return (JSON.parse(raw as string) as StoreKeys[K] | null) ?? fallback;
    } catch {
      return fallback;
    }
  },
  set<K extends StoreKey>(key: K, value: StoreKeys[K]): void {
    try { localStorage.setItem(PREFIX + key, JSON.stringify(value)); } catch { /* private mode */ }
  },
  remove(key: StoreKey): void {
    try { localStorage.removeItem(PREFIX + key); } catch { /* ignore */ }
  },
};

// ---- settings (state.js defaultSettings / settings() / saveSettings())

export const defaultSettings: Settings = {
  speaker: "under16", confirmed: false, browserSpeech: false, wispr: false, patience: 4,
  echoPhrases: [], code: "", hideTop: false,
};
export const settings = (): Settings => ({ ...defaultSettings, ...store.get("settings", {}) });
export const saveSettings = (patch: Partial<Settings>): void => store.set("settings", { ...settings(), ...patch });

// Wispr Flow's terms set a minimum age of 16 outside the US (state.js).
export const thirdPartyVoiceAllowed = (s: Pick<Settings, "speaker" | "confirmed">): boolean =>
  s.speaker === "older" && s.confirmed === true;
export const childBrowserSpeechAllowed = (s: Pick<Settings, "speaker" | "browserSpeech">): boolean =>
  s.speaker === "under16" && s.browserSpeech === true;

// ---- device id (state.js deviceId())

const randomId = (length: number): string =>
  (globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`).slice(0, length);

export function deviceId(): string {
  let id = store.get("device", "");
  if (typeof id !== "string" || !/^[A-Za-z0-9-]{8,40}$/.test(id)) {
    id = randomId(36);
    store.set("device", id);
  }
  return id;
}

// ---- account and session meta (account.js)

export const account = (): Account | null => store.get("account", null);

export function sessionMeta(): SessionMeta {
  let meta = store.get("sessionMeta", null);
  if (!meta?.id) {
    meta = { id: randomId(40), startedAt: new Date().toISOString(), firstBreakMs: null, firstDriftMs: null };
    store.set("sessionMeta", meta);
  }
  return meta;
}

export function markFirst(name: "firstBreakMs" | "firstDriftMs"): void {
  const meta = sessionMeta();
  if (meta[name] != null) return;
  meta[name] = Math.max(0, Date.now() - Date.parse(meta.startedAt));
  store.set("sessionMeta", meta);
}

// ---- the educator link token (educator.js): sessionStorage, not localStorage

export const EDU_TOKEN_KEY = "ek.eduToken";
export const eduToken = {
  get(): string | null { try { return sessionStorage.getItem(EDU_TOKEN_KEY); } catch { return null; } },
  set(token: string): void { try { sessionStorage.setItem(EDU_TOKEN_KEY, token); } catch { /* ignore */ } },
};
