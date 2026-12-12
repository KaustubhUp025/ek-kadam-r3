// What a 16+ answer meant, for the samples (on this device, no AI). It mirrors web/app/link_ai.py's rules; a
// signed-in learner's own sheet gets the same fields from the server.
import type { Link } from "../lib/workbook";
import { readDistress, readStuck } from "./distress";

export type Intent = "DONT_KNOW" | "PARTIAL" | "OFF_TOPIC" | "QUESTION" | "COMPLETE" | "DISTRESS" | "SAFETY";

/** What the next-step card is filled with. */
export interface AnswerCheck {
  intent: Intent;
  source: "ai" | "rules";
  matched: string[];
  missing: number;
  matchedLabels: string[];
  hint: string;
  starter: string;
  fact: string;
  /** The card's lines as the server wrote them, so the live voice reads exactly these. */
  lines?: string[];
}

const normalize = (text: string) => text.normalize("NFC").replaceAll("’", "'").toLowerCase()
  .replace(/[^\p{L}\p{M}\p{N}' ]/gu, " ").split(/\s+/).filter(Boolean);

const UNSURE = ["i don't know", "i dont know", "i do not know", "don't know", "dont know", "idk", "dunno", "no idea",
  "not sure", "no clue", "i am not sure", "i'm not sure", "पता नहीं", "नहीं पता", "समझ नहीं आया", "समझ नहीं आ रहा",
  "समझ नहीं", "छोड़ो", "pata nahi", "pata nahin", "nahi pata", "nahin pata", "samajh nahi aaya", "samajh nahi", "samjh nahi"]
  .map((p) => normalize(p).join(" ")).sort((a, b) => b.length - a.length);
/** These count only when they are the whole answer. */
const ALONE = new Set(["pass", "skip", "blank", "no", "nothing", "help"]);
const FILLER = new Set(("i i'm am um uh sorry honestly really yet at all about this that it the a an answer one yaar mujhe "
  + "mujhko abhi to toh kuch bhi iska मुझे अभी तो कुछ भी इसका यह ये सॉरी").normalize("NFC").split(" "));
const ASKS = new Set("what why how who when where which meaning क्या क्यों कैसे कौन कब मतलब kya kyon kyun kaise kaun kab matlab"
  .normalize("NFC").split(" "));

function unsure(words: string[]): boolean {
  const said = words.join(" ");
  if (!said || ALONE.has(said)) return true;
  let padded = ` ${said} `;
  for (const phrase of UNSURE) padded = padded.replaceAll(` ${phrase} `, " | ");
  return padded.includes("|") && padded.split(" ").filter((w) => w && w !== "|" && !FILLER.has(w)).length <= 1;
}

const stem = (w: string) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w);
const COMMON = new Set("the a an is are and or of to in on for with it its that this they them their what which when how why do does".split(" "));
const contentOf = (text: string) => normalize(text).filter((w) => w.length > 2 && !COMMON.has(w)).map(stem);

export function checkLinkLocally(link: Link, text: string): AnswerCheck {
  const words = normalize(text);
  const said = ` ${words.map(stem).join(" ")} `;
  const slots = link.expected_slots;
  const matched = slots.filter((s) => s.keywords.some((k) => {
    const needle = normalize(k).map(stem).join(" ");
    return needle !== "" && said.includes(` ${needle} `);
  })).map((s) => s.slot_id);
  const open = slots.filter((s) => s.required !== false && !matched.includes(s.slot_id));
  const asks = words.length > 0 && (text.trim().endsWith("?") || ASKS.has(words[0]) || ["मतलब", "matlab"].includes(words[words.length - 1]));
  const onStep = () => {
    const step = new Set(contentOf(`${link.label} ${link.prompt} ${link.idea_text}`));
    return contentOf(text).some((w) => step.has(w));
  };
  // The learner says they are overwhelmed (or unsafe): never "something else" (B-A5). Decided here, kept nowhere.
  const felt = matched.length ? null : readDistress(text, `${link.label} ${link.prompt} ${link.idea_text}`);
  // The question typed back is on the step but no answer yet: the hint, not "something else".
  const asked = normalize(link.prompt);
  const echo = words.length >= 3 && words.filter((w) => asked.includes(w)).length / words.length >= 0.8;
  const intent: Intent = !open.length && words.length ? "COMPLETE"
    : matched.length ? "PARTIAL"
      : felt ? felt
      : unsure(words) || echo || readStuck(text, `${link.label} ${link.prompt} ${link.idea_text}`) ? "DONT_KNOW"
        : asks ? "QUESTION"
          : onStep() ? "PARTIAL"
            : words.length > 6 ? "OFF_TOPIC" : "DONT_KNOW";
  const first = open[0];
  return {
    intent, source: "rules", matched, missing: intent === "COMPLETE" ? 0 : Math.max(1, open.length),
    matchedLabels: slots.filter((s) => matched.includes(s.slot_id)).map((s) => s.label).filter(Boolean),
    hint: first?.hint || (first ? link.clues[0] ?? "" : ""), starter: first?.starter ?? "", fact: link.quick_fact ?? "",
  };
}
