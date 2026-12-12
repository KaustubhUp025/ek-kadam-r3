// What "Listen" on a 16+ idea card reads, and in whose voice. tools/make_audio.py imports this file with node
// (with fixtures.ts) to record the sample sheets, so the recorded text is the text the screen speaks.
import type { Link } from "../lib/workbook";

/** The 16+ idea voice: a calm adult study partner (manifest key "parent", Gemini's Sulafat). */
export const IDEA_VOICE = "parent";

/** The idea, then its example when it is shown and the link has one. */
export function ideaSpeech(link: Pick<Link, "idea_text" | "idea_example">, withExample: boolean): string {
  return withExample && link.idea_example ? `${link.idea_text} ${link.idea_example}` : link.idea_text;
}
