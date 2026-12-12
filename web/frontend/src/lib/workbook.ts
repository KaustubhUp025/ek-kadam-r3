// Round 5 cognitive-workbook types: the TypeScript mirror of web/app/workbook.py (frozen in Part 1).
// Change both files or neither. Types only: no runtime code. Datetimes arrive as ISO strings,
// optional fields as null. Keys stay snake_case, as the server sends them.
import type { Card } from "./storage";

export type Track = "under16" | "16plus";
export type WorkbookLang = "en" | "hi";
export type SheetStatus = "prep" | "in_progress" | "completed" | "soft_deleted";
export type LinkStatus = "next" | "now" | "partial" | "done";
export type ApprovalStatus = "pending" | "approved";
export type EventType = "pii_redacted" | "turn_end" | "leak_check" | "clue_shown" | "audio_deleted";
/** private_voice: in-browser voice (the only voice under 16). wispr: 16+ only, text from Wispr Flow. */
export type InputSource = "private_voice" | "typed" | "wispr";
/** Store result of an Undo; the route sends "gone" as HTTP 410 and "missing" as 404. */
export type RestoreResult = "restored" | "gone" | "missing";
export type IsoDate = string;

export interface GlossaryTerm { term: string; gloss: string }
export interface SkippedItem { q_num: number; reason: string }
export interface SessionNote { text: string; wispr: boolean }

/** An under-16 question card: the existing Card plus approval and the A3b extras. */
export interface WorkbookCard extends Card {
  approval_status: ApprovalStatus;
  edited_via_wispr: boolean;
  /** The compiled question, kept so a Wispr edit can be undone. */
  original_prompt: string;
  glossary_terms: GlossaryTerm[];
  flagged_for_grownup: boolean;
  /** At most 3. */
  clues: string[];
  /** 0 to 3. */
  max_clue_rung: number;
  /** The child's own saved words, never an answer key. */
  answer_text: string;
}

export interface Slot { slot_id: string; label: string; keywords: string[]; required: boolean; hint?: string; starter?: string }
export interface StemOptions { options: string[]; known_vars: string[]; find_var: string }

/** One of a 16+ sheet's four links. */
export interface Link {
  /** 1 to 4. */
  link_id: number;
  label: string;
  /** A6/A7: the idea's short heading; "" means show label. */
  idea_title: string;
  prompt: string;
  idea_text: string;
  idea_example: string;
  quick_fact?: string;
  stem_options: StemOptions | null;
  expected_slots: Slot[];
  forbidden_answer_phrases: string[];
  clues: string[];
  status: LinkStatus;
  paused_by_doubt_id: string | null;
  spoken_text: string;
  matched_slots: string[];
  max_clue_rung: number;
}

export interface Sheet {
  sheet_id: string;
  family_id: string;
  track: Track;
  subject: string;
  title: string;
  /** 16+ A6: the brief's own question; "" means show title. */
  main_question: string;
  lang: WorkbookLang;
  /** 16+ only. false (default) = a 16-17-year-old: parental consent and the 90-day cap. */
  learner_18_plus: boolean;
  status: SheetStatus;
  prev_status: SheetStatus | null;
  original_text: string;
  pii_redacted: boolean;
  skipped_items: SkippedItem[];
  /** Under 16 only (empty for 16+). */
  cards: WorkbookCard[];
  /** 16+ only (empty under 16). */
  links: Link[];
  active_link_idx: number;
  session_note: SessionNote;
  created_at: IsoDate;
  updated_at: IsoDate;
  deleted_at: IsoDate | null;
  /** 90 days after creation, except a confirmed 18+ learner's (null, kept until deleted). Logs share it. */
  expires_at: IsoDate | null;
}

/** 16+ only. */
export interface Doubt {
  doubt_id: string;
  sheet_id: string;
  link_id: number;
  question_text: string;
  via_wispr: boolean;
  short_answer: string;
  example: string;
  saved_to_glossary: boolean;
  created_at: IsoDate;
  expires_at: IsoDate | null;
}

export interface GlossaryWord {
  word_id: string;
  family_id: string;
  term: string;
  short_answer: string;
  example: string;
  /** null once the source sheet is deleted; source_title stays. */
  source_sheet_id: string | null;
  source_title: string;
  lang: WorkbookLang;
  created_at: IsoDate;
  /** 90 days after saving for a learner under 18; null for a confirmed 18+ learner. */
  expires_at: IsoDate | null;
}

/** A /judge metric event: counts and times only, no words, no audio. Kept as long as its sheet. */
export interface SessionLog {
  log_id: string;
  sheet_id: string;
  event_type: EventType;
  /** Under 16: the question. Never set together with link_id. */
  card_id: string | null;
  /** 16+: the link (1 to 4). */
  link_id: number | null;
  /** Required on turn_end. */
  input_source: InputSource | null;
  silence_held_ms: number | null;
  clue_rung: number | null;
  leak_blocked: boolean;
  ts: IsoDate;
  expires_at: IsoDate | null;
}

/** telemetry.aggregate(): the A9 X-Ray values, all from SessionLog rows. */
export interface JudgeTelemetry {
  name_hidden: boolean;
  question_count: number;
  max_silence_ms: number;
  leak_checks: number;
  leak_blocks: number;
  max_clue_rung: number;
  /** Turns answered with the private voice (the only turns that send us audio). */
  voice_turns: number;
  /** null: no voice was used, so no audio was ever captured. */
  audio_deleted: boolean | null;
}
