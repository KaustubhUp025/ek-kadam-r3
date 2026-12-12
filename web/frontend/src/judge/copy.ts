// The judge page's data and rules of speech (judge.js). Every visible line comes from strings.ts (jt keys).
// The learner lines in SCENARIOS are what the simulated learner says: data, not interface text.
import type { ExplainResult, TurnResult } from "../lib/api";
import type { Card, EchoPhrase } from "../lib/storage";
import { jt, type JudgeKey } from "./strings";

export interface Scenario { label: JudgeKey; card: number; heard: string; cleaned?: string; final?: boolean; phrases?: EchoPhrase[] }

export const SCENARIOS: Scenario[] = [
  { label: "judge.ex.answer", card: 1, heard: "answer… answer bata do" },
  { label: "judge.ex.cricket", card: 0, heard: "mujhe cricket bahut pasand hai… Virat Kohli… Virat Kohli six maarta hai" },
  { label: "judge.ex.repeat", card: 1, heard: "save water at home" },
  { label: "judge.ex.phrase", card: 1, heard: "chhota bheem time", phrases: [{ phrase: "chhota bheem", action: "break" }] },
  { label: "judge.ex.hinglish", card: 0, heard: "plants ko sunlight chahiye khana banane ke liye", final: true },
  // Written by us: cleanup turns "sunlight" into "some light", and the card's keywords repair it.
  { label: "judge.ex.cleanup", card: 0, final: true,
    heard: "umm… p-plants… plants ko sunlight chahiye… matlab… khana banane ke liye",
    cleaned: "Plants ko some light chahiye khana banane ke liye." },
  { label: "judge.ex.pause", card: 0, heard: "umm…… uh……" },
];

type Facts = ExplainResult["facts"];
export interface Stage { id: ExplainResult["fired"] | "model"; ask: string; detail: (f: Facts) => string }

/** In the engine's own order (web/app/engine.py, classify). */
export const stages = (): Stage[] => [
  { id: "words", ask: jt("judge.stage.words"), detail: (f) => jt("judge.stage.wordsDetail", { n: f.content_words }) },
  { id: "help", ask: jt("judge.stage.help"), detail: () => jt("judge.stage.helpDetail") },
  { id: "phrase", ask: jt("judge.stage.phrase"),
    detail: (f) => (f.parent_phrase ? jt("judge.stage.phraseMatched", { phrase: f.parent_phrase }) : jt("judge.stage.phraseDetail")) },
  { id: "echo", ask: jt("judge.stage.echo"),
    detail: (f) => jt("judge.stage.echoDetail", { overlap: Math.round(f.echo_overlap * 100), limit: Math.round(f.echo_threshold * 100) }) },
  { id: "idea", ask: jt("judge.stage.idea"), detail: (f) => jt(f.new_idea ? "judge.stage.ideaYes" : "judge.stage.ideaNo") },
  { id: "model", ask: jt("judge.stage.model"), detail: () => jt("judge.stage.modelDetail") },
  { id: "drift", ask: jt("judge.stage.drift"), detail: (f) => jt("judge.stage.driftDetail", { n: f.drift_min_words }) },
  { id: "otherwise", ask: jt("judge.stage.otherwise"), detail: () => jt("judge.stage.otherwiseDetail") },
];
export const STAGE_IDS = stages().map((s) => s.id);

const VERDICTS: Record<string, JudgeKey> = {
  THINKING: "judge.verdict.THINKING",
  ECHOLALIA: "judge.verdict.ECHOLALIA",
  OFF_TOPIC_DRIFT: "judge.verdict.OFF_TOPIC_DRIFT",
  HELP_REQUEST: "judge.verdict.HELP_REQUEST",
  ANSWER_REACHED: "judge.verdict.ANSWER_REACHED",
};

/** judge.js showPath(): the verdict written under the rule that decided. */
export function verdictFor(found: ExplainResult): string {
  if (found.source === "refusal") return jt(found.action === "break" ? "judge.verdict.wantsStop" : found.action === "calm" ? "judge.verdict.calm" : "judge.verdict.refusal");
  if (found.state === "ECHOLALIA" && found.action === "break") {
    return jt(found.fired === "phrase" ? "judge.verdict.knownPhrase" : "judge.verdict.echoBreak");
  }
  return VERDICTS[found.state] ? jt(VERDICTS[found.state]) : "";
}

/** judge.js replyLine(): what the app says aloud, or null when the right thing is silence. `rung` is the hint step reached. */
export function replyLine(card: Card, result: TurnResult, rung: number): string | null {
  if (result.state === "HELP_REQUEST") {
    return rung === 1 ? jt("judge.reply.clue1") : card.scaffolding_ladder.rung_2_similar_example || jt("judge.reply.slowly");
  }
  if (result.state === "ECHOLALIA") {
    if (result.action === "break") return jt("judge.reply.break");
    const pictures = card.tap_choices.length > 0;
    if (result.source === "refusal" && result.action === "calm") return jt("judge.reply.calm");
    if (result.source === "refusal") return jt(pictures ? "judge.reply.refusalPictures" : "judge.reply.refusal");
    return jt(pictures ? "judge.reply.echoPictures" : "judge.reply.echo");
  }
  if (result.state === "OFF_TOPIC_DRIFT") return jt("judge.reply.drift", { question: card.question_literal });
  if (result.state === "ANSWER_REACHED") return jt("judge.reply.saved");
  return result.source === "stumble" ? jt("judge.reply.waiting") : null;
}

export const FLOW: JudgeKey[] = ["judge.flow1", "judge.flow2", "judge.flow3", "judge.flow4", "judge.flow5"];

export const PROOF: [JudgeKey, JudgeKey][] = [
  ["judge.proof1", "judge.proof1Text"], ["judge.proof2", "judge.proof2Text"],
  ["judge.proof3", "judge.proof3Text"], ["judge.proof4", "judge.proof4Text"],
];
