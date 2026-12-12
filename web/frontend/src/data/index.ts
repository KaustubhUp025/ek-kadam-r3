// The one data module for the round-5 screens (UI_PLAN_r5 U1 step 3). In U1 every read comes from
// typed fixtures; U2 and U3 swap these functions for the Part 2 and Part 3 APIs and nothing else.
// Rule: the A9 numbers come only from real SessionLog rows; fixtures are used for them only under ?demo.
// U3: signed-in sheets use the Part 3 API; signed-out samples stay on-device.
import { ApiError } from "../lib/api";
import { currentSheetId, links, sheets } from "../lib/sheets";
import { account, settings, store, type Card } from "../lib/storage";
import type { GlossaryWord, JudgeTelemetry, Link, Sheet, WorkbookLang } from "../lib/workbook";
import { checkLinkLocally, type AnswerCheck } from "./answers";
import { EVS_SOURCE, GLOSSARY, JUDGE_DEMO, kinematicsSheet, rbiSheet, REVISIT, type PrepSource } from "./fixtures";

/** `?demo` (any value) turns on the example data that has no real source yet. */
export const isDemo = (search: string = typeof location === "undefined" ? "" : location.search): boolean =>
  new URLSearchParams(search).has("demo");

export type Resume =
  | { kind: "under16"; subject: string; total: number; left: number; answered: number }
  | { kind: "16plus"; sheet: Sheet; link: Link; lastWords: string; savedOn: string; doneLinks: number[] };

/** A1r: what to resume. Under 16 comes from the saved deck; a 16+ sheet comes from the notebook (fixture under ?demo). */
export function getResume(lang: WorkbookLang, search?: string): Resume | null {
  if (isDemo(search)) {
    const sheet = rbiSheet(lang);
    const link = sheet.links[sheet.active_link_idx];
    return { kind: "16plus", sheet, link, lastWords: link.spoken_text, savedOn: lang === "hi" ? "8 दिसंबर" : "8 Dec",
      doneLinks: sheet.links.filter((l) => l.status === "done").map((l) => l.link_id) };
  }
  const deck = store.get("deck", []) as Card[];
  if (!Array.isArray(deck) || !deck.length) return null;
  const log = store.get("session", []);
  const answered = Array.isArray(log) ? log.filter((e) => Boolean(e && (e as { answer?: string }).answer)).length : 0;
  return { kind: "under16", subject: deck[0].subject || "", total: deck.length, left: deck.filter((c) => c.parent_approved !== true).length, answered };
}

/** A1r async: check for an in-progress 16+ sheet from the server. */
export async function getResumeAsync(lang: WorkbookLang, search?: string): Promise<Resume | null> {
  const local = getResume(lang, search);
  // A signed-in 16+ learner's own sheet on the server comes first: a question deck left on this device is under-16 work.
  const preferSheet = !!account() && settings().speaker === "older" && !isDemo(search);
  if (local && !preferSheet) return local;
  if (!account()) return null;
  try {
    const nb = await links.notebook();
    if (nb.resume_sheet) {
      const s = nb.resume_sheet as unknown as Sheet;
      const link = s.links?.[s.active_link_idx];
      if (!link) return null;
      return { kind: "16plus", sheet: s, link, lastWords: link.spoken_text || "",
        savedOn: new Date(s.updated_at).toLocaleDateString(lang === "hi" ? "hi-IN" : "en-IN", { day: "numeric", month: "short" }),
        doneLinks: s.links.filter((l) => l.status === "done").map((l) => l.link_id) };
    }
  } catch { /* fall through */ }
  return local;
}

/** Neon (11 Dec): the A1r button follows the deck. Cards to approve open /prep; a locked deck continues on /child. */
export function resumeAction(r: Extract<Resume, { kind: "under16" }>): { href: string; key: "r5.home.reviewLeft" | "r5.home.continue" | "r5.home.seeSheet"; n: number } {
  if (r.left === 0 && r.total > 0 && r.answered >= r.total) return { href: "/sheet", key: "r5.home.seeSheet", n: 0 };
  return r.left > 0 ? { href: "/prep", key: "r5.home.reviewLeft", n: r.left } : { href: "/child", key: "r5.home.continue", n: 0 };
}

export { checkLinkLocally, type AnswerCheck } from "./answers";

export const SAMPLE_IDS = { evs: "class4-evs", rbi: "rbi-repo", kinematics: "kinematics" } as const;

export const isSample = (id: string | null): boolean => id === SAMPLE_IDS.rbi || id === SAMPLE_IDS.kinematics || id === SAMPLE_IDS.evs;

/** /study?sheet=… — samples stay on-device; signed-in sheets hit GET /api/sheets/{id}. */
/** A fetch that never reached the server (offline). A server answer is an ApiError instead. */
export class OfflineError extends Error { constructor() { super("offline"); this.name = "OfflineError"; } }

export function getStudySheet(id: string | null, lang: WorkbookLang): Sheet | null {
  if (id === SAMPLE_IDS.rbi) return rbiSheet(lang);
  if (id === SAMPLE_IDS.kinematics) return kinematicsSheet(lang);
  return null;
}

export async function getStudySheetAsync(id: string | null, lang: WorkbookLang): Promise<Sheet | null> {
  const local = getStudySheet(id, lang);
  if (local) return local;
  if (!id || !account()) return null;
  try { return await sheets.get(id); } catch (error) {
    if (!(error instanceof ApiError)) throw new OfflineError();
    // Too many requests or a server fault says nothing about the sheet, so it must not look like "no sheet".
    if (error.status === 429 || error.status >= 500) throw error;
    return null;
  }
}

export interface NotebookData { sheets: Sheet[]; revisit: { sheet: Sheet; link: Link }[]; glossary: GlossaryWord[] }

/** A9 right pane, live (r5 U2): ?demo keeps the fixture; otherwise the sheet this device just played, read with the
 *  family's token from GET /judge/telemetry/{id}. No sheet or no sign-in → null, and the pane says so. */
export async function loadJudgeTelemetry(search?: string): Promise<JudgeTelemetry | null> {
  if (isDemo(search)) return JUDGE_DEMO;
  const id = currentSheetId();
  if (!id) return null;
  try { return await sheets.telemetry(id); } catch { return null; }
}

/** N1–N3 — signed-in uses GET /api/notebook; signed-out stays on fixture data. */
export function getNotebook(lang: WorkbookLang): NotebookData {
  const rbi = rbiSheet(lang);
  const kin = kinematicsSheet(lang, true);
  return { sheets: [rbi, kin], revisit: REVISIT(rbi, kin), glossary: GLOSSARY(lang) };
}

export async function getNotebookAsync(lang: WorkbookLang): Promise<NotebookData> {
  if (!account()) return getNotebook(lang);
  try {
    const nb = await links.notebook();
    return {
      sheets: nb.sheets,
      revisit: nb.revisit_links.map((r) => ({
        sheet: { sheet_id: r.sheet_id, title: r.title } as unknown as Sheet,
        link: { link_id: r.link_id, label: r.label, spoken_text: r.spoken_text } as unknown as Link,
      })),
      glossary: nb.glossary_words.map((g) => ({ ...g, family_id: "", created_at: "", expires_at: null } as unknown as GlossaryWord)),
    };
  } catch (error) {
    // Signed in: a server error must never show the sample as the learner's own notebook.
    if (error instanceof ApiError) return { sheets: [], revisit: [], glossary: [] };
    throw new OfflineError();
  }
}

/** A9 right pane. Without ?demo there is no store in U1, so the pane says so instead of inventing numbers. */
export function getJudgeTelemetry(search?: string): JudgeTelemetry | null {
  return isDemo(search) ? JUDGE_DEMO : null;
}

/** A2: the uploaded page as the parent sent it. Only the EVS sample has one in U1 (Part 2: compile → skipped_items). */
export function getPrepSource(sampleId: string, lang: WorkbookLang): PrepSource | null {
  return sampleId === SAMPLE_IDS.evs ? EVS_SOURCE(lang) : null;
}

/** Word meanings for a question (WorkbookCard.glossary_terms in Part 2; the EVS fixture in U1). */
export function glossaryFor(card: { card_id: string; glossary_terms?: { term: string; gloss: string }[] }, sampleId: string, lang: WorkbookLang): { term: string; gloss: string; example?: string }[] {
  if (card.glossary_terms?.length) return card.glossary_terms;
  return getPrepSource(sampleId, lang)?.glossary[card.card_id] ?? [];
}

/** A7 "Check my update" via the Part 3 API for signed-in sheets; samples check on the device.
 *  A network failure (offline) throws OfflineError, so the page says it could not check: a server sheet has no
 *  answer key on the device (B11). A server answer such as 409 (link not active, doubt open) or 5xx is thrown
 *  too, so the page says it was not saved and never fakes a result. */
export async function checkLinkAsync(sheetId: string, link: Link, text: string, inputSource = "typed", smart = false, lang = "en"): Promise<AnswerCheck> {
  if (isSample(sheetId)) return checkLinkLocally(link, text);
  // A server sheet has no answer key on the device: signed out (e.g. a 401 dropped the account), never fake a verdict.
  if (!account()) throw new ApiError("signed out", 401);
  try {
    const { match: m } = await links.attempt(sheetId, link.link_id, text, inputSource, smart, lang);
    const intent = m.intent ?? (m.missing_count ? "PARTIAL" : "COMPLETE");
    return { intent, source: m.source ?? "rules", matched: m.matched, missing: m.missing_count, matchedLabels: m.matched_labels ?? [],
      hint: m.hint ?? "", starter: m.starter ?? "", fact: m.fact ?? "", lines: m.lines };
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new OfflineError();
  }
}
