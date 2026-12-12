// r5 Part 2 client: the under-16 sheet on the server, for a signed-in family (the user's rule, 11 Dec: samples stay on
// this device; your own work is a server sheet). Every call carries the family token through accountApi.
// Writes never block the learner: callers fire them and keep the page's own state as what the learner sees.
import { accountApi, ApiError, bearer, deviceHeaders } from "./api";
import { account, store } from "./storage";
import type { JudgeTelemetry, Sheet } from "./workbook";

export interface SheetSummary { total: number; tally: { answered: number; on_own: number; with_clue: number }; flagged: string[]; note: string }
export type SheetReply = Sheet & { summary: SheetSummary };
export type CardAction =
  | { action: "approve" }
  | { action: "edit"; prompt: string; via_wispr: boolean }
  | { action: "undo_edit" }
  | { action: "flag"; value: boolean }
  | { action: "progress"; answer_text?: string; max_clue_rung?: number };

/** The server sheet this device is working on, when signed in; "" means the local (sample) flow. */
export const currentSheetId = (): string => (account() ? store.get("sheetId", "") : "");
export const setCurrentSheet = (id: string) => { if (id) store.set("sheetId", id); else store.remove("sheetId"); };

const base = (id: string) => `/api/sheets/${encodeURIComponent(id)}`;

export const sheets = {
  get: (id: string) => accountApi<SheetReply>(base(id)),
  card: (id: string, cardId: string, body: CardAction) =>
    accountApi<SheetReply>(`${base(id)}/cards/${encodeURIComponent(cardId)}`, { method: "PATCH", body }),
  start: (id: string) => accountApi<SheetReply>(`${base(id)}/start`, { method: "POST" }),
  complete: (id: string) => accountApi<SheetReply>(`${base(id)}/complete`, { method: "POST" }),
  note: (id: string, text: string, wispr: boolean) => accountApi<SheetReply>(`${base(id)}/note`, { method: "PATCH", body: { text, wispr } }),
  remove: (id: string) => accountApi<{ deleted: boolean; undo_until: string }>(base(id), { method: "DELETE" }),
  restore: (id: string) => accountApi<SheetReply>(`${base(id)}/restore`, { method: "POST" }),
  telemetry: (id: string) => accountApi<JudgeTelemetry & { sheet_id: string; track: string; status: string; item_count: number }>(
    `/judge/telemetry/${encodeURIComponent(id)}`),
  /** B5: a 16+ learner's pasted page becomes a 16+ sheet with 3-4 links (Gemini, or the rules fallback). */
  compile16: (text: string, title: string, lang: string) =>
    accountApi<SheetReply & { engine: "model" | "rules" }>("/api/sheets/16plus/compile", { method: "POST", body: { text, title, lang } }),
  /** The same 16+ sheet from an uploaded photo or PDF: the server reads the page, then builds the links as for pasted text. */
  compile16File: async (file: Blob, title: string, lang: string) => {
    const body = new FormData();
    body.append("file", file);
    body.append("title", title);
    body.append("lang", lang);
    const response = await fetch("/api/sheets/16plus/compile-file", { method: "POST", body,
      headers: { ...deviceHeaders(), ...bearer() } });
    const reply = (await response.json().catch(() => ({}))) as SheetReply & { engine: "model" | "rules"; detail?: string };
    if (!response.ok) throw new ApiError(reply.detail || `Request failed (${response.status})`, response.status);
    return reply;
  },
  age: (band: "1617" | "18") => accountApi<{ learnerAge: string; learner_18_plus: boolean }>("/api/family/age", { method: "POST", body: { band } }),
  /** The 16-17 parent agreement, given or withdrawn. Call it only for a tick made with the text that names Google. */
  guardian: (lang: string, given = true) => accountApi<{ recorded: boolean; guardianDeclared: boolean }>("/api/family/guardian-declaration",
    { method: "POST", body: { given, at: new Date().toISOString(), lang, covers_doubts: given } }),
};

// Part 3: 16+ link routes
export interface MatchResult { result: "COMPLETE" | "PARTIAL_ONE_LEFT" | "NEED_CLUE"; matched: string[]; missing_count: number; missing_prompt: string; matched_quote: string;
  intent: "DONT_KNOW" | "PARTIAL" | "OFF_TOPIC" | "QUESTION" | "COMPLETE" | "DISTRESS" | "SAFETY"; source: "ai" | "rules"; matched_labels: string[]; hint: string; starter: string; fact: string; lines?: string[] }
export interface DoubtReply { doubt_id: string; sheet_id: string; link_id: number; question_text: string; short_answer: string; example: string; saved_to_glossary: boolean }
export interface DraftReply { sentences: { text: string; source_link_id: number }[]; verified: boolean;
  path: { link_id: number; label: string; status: string; clue_used: boolean; max_clue_rung: number; tries: number }[]; doubt_count: number; words_saved: number }
export interface NotebookReply { resume_sheet: SheetReply | null; sheets: SheetReply[]; revisit_links: { sheet_id: string; title: string; link_id: number; label: string; spoken_text: string }[]; glossary_words: { word_id: string; term: string; short_answer: string; example: string; source_title: string; lang: string }[] }

export const links = {
  /** `smart`: an 18+ learner turned Smart check on, so Google's AI may sort this answer. */
  attempt: (sheetId: string, linkId: number, text: string, inputSource = "typed", smart = false, lang = "en") =>
    accountApi<SheetReply & { match: MatchResult }>(`${base(sheetId)}/links/${linkId}/attempt`, { method: "POST", body: { text, input_source: inputSource, smart, lang } }),
  savePartial: (sheetId: string, linkId: number, text = "") =>
    accountApi<SheetReply>(`${base(sheetId)}/links/${linkId}/save-partial`, { method: "POST", body: { text } }),
  /** A7: the learner opened clue `rung` (1–3); the server keeps the deepest one. */
  clue: (sheetId: string, linkId: number, rung: number) =>
    accountApi<SheetReply>(`${base(sheetId)}/links/${linkId}/clue`, { method: "POST", body: { rung } }),
  doubt: (sheetId: string, linkId: number, questionText: string, viaWispr = false, smart = true) =>
    accountApi<{ doubt: DoubtReply; sheet: SheetReply }>(`${base(sheetId)}/links/${linkId}/doubt`, { method: "POST", body: { question_text: questionText, via_wispr: viaWispr, smart } }),
  resume: (sheetId: string, linkId: number) =>
    accountApi<SheetReply>(`${base(sheetId)}/links/${linkId}/resume`, { method: "POST" }),
  draftText: (sheetId: string, linkId: number, text: string) =>
    accountApi<{ saved: boolean }>(`${base(sheetId)}/links/${linkId}/draft-text`, { method: "PUT", body: { text } }),
  draft: (sheetId: string) =>
    accountApi<DraftReply>(`${base(sheetId)}/draft`),
  saveGlossary: (doubtId: string) =>
    accountApi<{ saved: boolean; word_id: string }>(`/api/doubts/${encodeURIComponent(doubtId)}/save-glossary`, { method: "POST" }),
  notebook: () =>
    accountApi<NotebookReply>("/api/notebook"),
};

/** What /api/speak may say (web/app/speak.py SpeakRequest): the server looks the words up itself. */
export interface SpeakRef {
  kind: "question" | "clue" | "own_words" | "link_prompt" | "link_idea" | "link_clue" | "doubt_answer" | "word" | "feedback";
  sheet_id?: string; card_id?: string; link_id?: number; n?: number; doubt_id?: string; word_id?: string;
  with_example?: boolean; lang?: "en" | "hi"; consent_at?: string;
}

/** The live voice's clip for `ref`, as an object URL, or null (signed out, no consent, limit, offline: the
 *  caller then uses the browser's voice). Never throws, except when `signal` aborts it. */
export async function speakClip(ref: SpeakRef, signal: AbortSignal): Promise<{ src: string; release: () => void } | null> {
  if (!account()?.token) return null;
  try {
    const reply = await fetch("/api/speak", { method: "POST", signal, body: JSON.stringify(ref),
      headers: { ...deviceHeaders(), ...bearer(), "content-type": "application/json" } });
    if (!reply.ok) return null;
    const src = URL.createObjectURL(await reply.blob());
    return { src, release: () => URL.revokeObjectURL(src) };
  } catch (error) {
    if ((error as { name?: string })?.name === "AbortError") throw error;
    return null;
  }
}

/** Fire a sheet write for the current sheet; a failure comes back as a status code for calm copy, never a throw. */
export async function sheetWrite<T>(call: (id: string) => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; status: number } | null> {
  const id = currentSheetId();
  if (!id) return null;
  try { return { ok: true, value: await call(id) }; }
  catch (e) { return { ok: false, status: e instanceof ApiError ? e.status : 0 }; }
}
