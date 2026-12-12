// Typed client for every /api route the vanilla frontend calls, with the same methods, bodies and
// headers. Three fetch helpers, as in r3/ui:
//   api()        state.js:   x-device, x-access-code (unless rejected); throws body.detail.
//   accountApi() account.js: the same, plus Bearer sign-in, JSON body, keepalive on writes, and
//                            forgets ek.account on a 401 when signed in from this browser.
//   judgeSend()  judge.js send(): a bare fetch, no device or code headers, the judge's own errors.
// Shapes follow web/app/*.py (main.py, accounts.py, explain.py, engine.py, adaptive.py, cards.py).
import {
  account, deviceId, sessionMeta, settings, store,
  type Card, type DiffOp, type EchoPhrase, type Lang, type Session, type SessionEntry, type SessionNotes,
} from "./storage";
import { clearAllDrafts } from "./drafts";

export class ApiError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export function deviceHeaders(): Record<string, string> {
  const headers: Record<string, string> = { "x-device": deviceId() };
  const { code, codeRejected } = settings();
  if (code && !codeRejected) headers["x-access-code"] = code;
  return headers;
}

/** The family token as a header, when signed in (r5 sheets). */
export const bearer = (): Record<string, string> => { const a = account(); return a?.token ? { authorization: `Bearer ${a.token}` } : {}; };

/** state.js api(). */
export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    "x-device": deviceId(), ...((options.headers as Record<string, string> | undefined) || {}),
  };
  const { code, codeRejected } = settings();
  if (code && !codeRejected) headers["x-access-code"] = code;
  const response = await fetch(path, { ...options, headers });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { detail?: string };
    throw new ApiError(body.detail || `Request failed (${response.status})`, response.status);
  }
  return response.json() as Promise<T>;
}

/** state.js postJson(). */
export const postJson = <T>(path: string, body: unknown): Promise<T> => api<T>(path, {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
});

export interface AccountOptions { method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; body?: unknown; token?: string }

/** account.js accountApi(). */
export async function accountApi<T>(path: string, { method = "GET", body, token }: AccountOptions = {}): Promise<T> {
  const sign = token || account()?.token;
  const headers: Record<string, string> = {
    ...deviceHeaders(),
    ...(sign ? { authorization: `Bearer ${sign}` } : {}),
    ...(body ? { "content-type": "application/json" } : {}),
  };
  // Header order differs from account.js (x-access-code was added last there); HTTP does not care.
  const response = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined,
    keepalive: method !== "GET" });
  const reply = (await response.json().catch(() => ({}))) as T & { detail?: string };
  if (response.status === 401 && !token) {   // signed out elsewhere, or expired
    store.remove("account");
    clearAllDrafts();   // as on Sign out: the next person on this device must not see unsent words
  }
  if (!response.ok) throw new ApiError(reply.detail || `Request failed (${response.status})`, response.status);
  return reply;
}

/** judge.js send(): no x-device or access code, and the judge's own plain error lines. */
export async function judgeSend<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, options).catch(() => {
    throw new Error("The app server did not answer. Check the connection and try again.");
  });
  if (!response.ok) {
    throw new ApiError(response.status === 429 ? "Too many tries in a minute. Wait a moment, then send again."
      : `The engine did not reply (${response.status}). Send again.`, response.status);
  }
  return response.json() as Promise<T>;
}

// ---- response shapes

export type AiState = "ready" | "waking" | "locked" | "not_configured";
export interface Status {
  ai: AiState;
  needs_code: boolean;
  reads?: "ready" | "waking";
  gpu?: "ready" | "waking";
  hears_with?: "gemini" | "own";
}

/** kind "skill": a practice pack (Step 1, Skill practice tab). Missing: a worksheet sample. */
export interface SampleDeck { id: string; title: string; kind?: "worksheet" | "skill"; cards: Card[] }

export interface CompileReply {
  cards: Card[];
  engine: "model" | "rules" | "page";
  transcript?: string[];   // /api/compile/file only
  dropped?: number;        // /api/compile/file only
  // r5 Part 2: a signed-in compile also creates the under-16 sheet
  sheet_id?: string;
  approval_status?: "pending" | "approved";
  pii_redacted?: boolean;
  skipped_items?: { q_num: number; reason: string }[];
  glossary_terms?: Record<string, { term: string; gloss: string }[]>;
}

export type TurnState = "THINKING" | "ANSWER_REACHED" | "HELP_REQUEST" | "ECHOLALIA" | "OFF_TOPIC_DRIFT";

/** engine.classify(): what the rules (and optional model judge) decided. */
export interface Verdict {
  state: TurnState;
  source: string;            // "rubric" | "rules" | "parent_phrase" | "refusal" | "undo" | "repeat" | ...
  hits: string[];
  action: string | null;     // "undo" | "repeat" | "choices" | "break" | ...
  prompted: boolean;
}

export interface TurnResult extends Verdict {
  heard: string;
  heard_by: "browser" | "none" | "whisper" | "gemini";
  cleaned: string;
  answer: string;
  diff: DiffOp[];
  fillers_heard: unknown;
  self_corrections: unknown;
}

export interface ExplainResult extends Verdict {
  fired: "idea" | "phrase" | "echo" | "help" | "drift" | "words" | "otherwise";
  facts: {
    content_words: number;
    help: boolean;
    parent_phrase: string | null;
    echo_overlap: number;
    echo_threshold: number;
    new_idea: boolean;
    drift: boolean;
    drift_min_words: number;
  };
}

export interface FamilySignedIn { family: string; token: string; nickname: string }

export interface FamilySettings { patience: number; breakAfter: number }

export interface FamilyMe {
  family: string;            // "" for an educator link
  kind: "parent" | "educator";
  nickname: string;
  settings: FamilySettings;
  sharing: boolean;
  google?: boolean;
  hasPin?: boolean;
  learnerAge?: string;
  guardianDeclared?: boolean;
  /** The latest voice consent recorded for this family (null if none). */
  consent?: { given: boolean; at: string } | null;
}

export interface Suggestion {
  setting: "patience" | "breakAfter";
  value: number;
  current: number;
  reason: string;            // an i18n key: "edu.whyWait" | "edu.whyBreak"
  params: Record<string, number>;
}

export interface Profile {
  sessions: number;
  looked_at: number;
  median_pause_s: number | null;
  pauses_counted: number;
  first_break_min: number | null;
  first_drift_min: number | null;
  trend: { date: string; independent: number; withHint: number; prompted: number; notFinished: number }[];
  clue_depth: Record<string, number>;
  settings: FamilySettings;
  suggestions: Suggestion[];
}

/** A session as the server keeps it (accounts.py _clean_entry: no heard/cleaned/diff). */
export interface SavedEntry {
  question: string; subject: string; answer: string; how: string;
  pauses: number; echoes: number; redirects: number; helps: number; rung: number;
  fillers: number; selfCorrections: number; prompted: boolean; gapsMs: number[];
}
export interface SavedSession {
  id?: string;
  startedAt: string;
  lang: Lang;
  entries: SavedEntry[];
  meta: { firstBreakMs: number | null; firstDriftMs: number | null };
  notes: { text: string; wispr: boolean };
}

export interface SessionsReply {
  family: string;
  kind: "parent" | "educator";
  expires: string;
  nickname: string;
  sessions: SavedSession[];
  profile: Profile;
  changes: { setting: string; from: number; to: number; at: string }[];
}

export interface ConsentBody {
  given: boolean;
  at: string;
  lang: Lang;
  scope: { voiceHints?: boolean; account?: boolean; olderWispr?: boolean };
}

export interface SessionBody {
  id: string;
  startedAt: string;
  lang: Lang;
  entries: Record<string, unknown>[];
  meta: { firstBreakMs: number | null; firstDriftMs: number | null };
  notes: SessionNotes | Record<string, never>;
}

/** The multipart fields turn.js check() sends to /api/turn. */
export interface TurnRequest {
  card: Card;
  echoPhrases: EchoPhrase[];
  final: boolean;
  grace: boolean;
  consentAt: string;
  cleaned: string;
  browserText: string;
  audio?: Blob | null;       // appended as "turn.webm" only when given
}

/** Same field order and string forms as turn.js (FormData turns booleans into "true"/"false"). */
export function turnForm(req: TurnRequest): FormData {
  const body = new FormData();
  body.append("card", JSON.stringify(req.card));
  body.append("echo_phrases", JSON.stringify(req.echoPhrases));
  body.append("final", String(req.final));
  body.append("grace", String(req.grace));
  body.append("consent_at", req.consentAt || "");
  body.append("cleaned", req.cleaned);
  body.append("browser_text", req.browserText || "");
  if (req.audio) body.append("audio", req.audio, "turn.webm");
  return body;
}

// ---- the routes

export const routes = {
  // state.js api()
  status: () => api<Status>("/api/status"),
  samples: () => api<SampleDeck[]>("/api/samples"),
  accounts: () => api<{ accounts: boolean }>("/api/accounts"),
  refreshHints: (question: string, subject: string) => api<{ card: Card; engine: "model" | "rules"; warnings: string[] }>(
    "/api/cards/refresh", { method: "POST", headers: { "content-type": "application/json", ...bearer() }, body: JSON.stringify({ question, subject }) }),
  check: (card: Card) => postJson<{ warnings: string[] }>("/api/check", { card }),
  // Signed in, the compile also creates the sheet (r5 Part 2): the family token rides along.
  // The sheet's language rides along; with no title the server takes the page's first line.
  compileText: (text: string, lang: "en" | "hi" = "en", title = "") => api<CompileReply>("/api/compile/text", { method: "POST",
    headers: { "content-type": "application/json", ...bearer() }, body: JSON.stringify({ text, title, lang }) }),
  compileFile: (file: Blob, lang: "en" | "hi" = "en", title = "") => {
    const body = new FormData();
    body.append("file", file);
    body.append("title", title);
    body.append("lang", lang);
    return api<CompileReply>("/api/compile/file", { method: "POST", body, headers: bearer() });
  },
  turn: (req: TurnRequest) => api<TurnResult>("/api/turn", { method: "POST", body: turnForm(req), headers: bearer() }),

  // account.js accountApi()
  createFamily: (pin: string, nickname: string) =>
    accountApi<FamilySignedIn>("/api/family", { method: "POST", body: { pin, nickname } }),
  signIn: (family: string, pin: string) =>
    accountApi<FamilySignedIn>("/api/family/signin", { method: "POST", body: { family, pin } }),
  familyMe: () => accountApi<FamilyMe>("/api/family/me"),
  deleteFamily: () => accountApi<{ deleted: boolean }>("/api/family", { method: "DELETE" }),
  signOut: () => accountApi<{ signedOut: boolean }>("/api/family/signout", { method: "POST" }),
  consent: (body: ConsentBody) => accountApi<{ recorded: boolean }>("/api/consent", { method: "POST", body }),
  saveSession: (body: SessionBody) => accountApi<{ saved: boolean }>("/api/sessions", { method: "POST", body }),
  sessions: (token?: string) => accountApi<SessionsReply>("/api/sessions", { token }),
  deleteSessions: () => accountApi<{ deleted: number }>("/api/sessions", { method: "DELETE" }),
  deleteSession: (id: string) => accountApi<{ deleted: number }>(`/api/sessions/${encodeURIComponent(id)}`, { method: "DELETE" }),
  share: () => accountApi<{ token: string; days: number }>("/api/share", { method: "POST" }),
  stopSharing: () => accountApi<{ sharing: false }>("/api/share", { method: "DELETE" }),
  approve: (setting: string, value: number, token?: string) =>
    accountApi<{ settings: FamilySettings }>("/api/suggestions/approve", { method: "POST", body: { setting, value }, token }),

  // r5 Google sign-in (commit 4848a92)
  config: () => api<{ googleClientId: string }>("/api/config"),
  googleSignIn: (credential: string, attest: boolean, lang?: string, nickname?: string) =>
    accountApi<FamilySignedIn & { created?: boolean; google?: boolean; hasPin?: boolean }>("/api/family/google", {
      method: "POST", body: { credential, attest, ...(lang ? { lang } : {}), ...(nickname ? { nickname } : {}) },
    }),
  /** Needs the family's current PIN when it has one (a sign-in token alone cannot link). */
  googleLink: (credential: string, pin?: string) =>
    accountApi<{ google: boolean }>("/api/family/google/link", {
      method: "POST", body: { credential, ...(pin ? { pin } : {}) },
    }),
  /** Needs the family PIN, or a fresh sign-in with the linked Google account (403 google_reauth). */
  googleUnlink: (proof: { pin?: string; credential?: string }) =>
    accountApi<{ google: boolean }>("/api/family/google", { method: "DELETE", body: proof }),
  /** A Google family's first PIN needs `credential` from a fresh Google sign-in. */
  setPin: (pin: string, oldPin?: string, credential?: string) =>
    accountApi<{ hasPin: boolean; family: string }>("/api/family/pin", {
      method: "POST", body: { pin, ...(oldPin ? { old_pin: oldPin } : {}), ...(credential ? { credential } : {}) },
    }),

  // judge.js send()
  judge: {
    samples: () => judgeSend<SampleDeck[]>("/api/samples"),
    /** judge.js sends only card, browser_text, cleaned, echo_phrases and final. */
    turn: (card: Card, heard: string, cleaned: string, phrases: EchoPhrase[], final: boolean) => {
      const body = new FormData();
      body.append("card", JSON.stringify(card));
      body.append("browser_text", heard);
      body.append("cleaned", cleaned);
      body.append("echo_phrases", JSON.stringify(phrases));
      body.append("final", String(final));
      return judgeSend<TurnResult>("/api/turn", { method: "POST", body });
    },
    explain: (card: Card, text: string, final: boolean, phrases: EchoPhrase[]) =>
      judgeSend<ExplainResult>("/api/explain", { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ card, text, final, echo_phrases: phrases }) }),
  },
};

/** account.js saveSessionOnline(): keep the current session in the family account, never blocking. */
export async function saveSessionOnline(lang: Lang): Promise<"local" | "empty" | "saved" | "failed"> {
  if (!account()) return "local";
  const log: Session = store.get("session", []);
  const entries = log.filter((e): e is SessionEntry => Boolean(e));
  if (!entries.length) return "empty";
  const meta = sessionMeta();
  try {
    await routes.saveSession({
      id: meta.id, startedAt: meta.startedAt, lang,
      // heard, cleaned, diff and heardBy stay in this browser
      entries: entries.map(({ heard: _h, cleaned: _c, diff: _d, heardBy: _b, ...kept }) => kept),
      meta: { firstBreakMs: meta.firstBreakMs, firstDriftMs: meta.firstDriftMs },
      notes: store.get("sessionNotes", {}),
    });
    return "saved";
  } catch {
    return "failed";
  }
}
