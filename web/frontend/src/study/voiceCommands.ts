// 16+ hands-free commands. Wispr Flow only types words into the answer box, so a command is a dictation that
// arrives in one piece and says one of these phrases and nothing else. Rules only, no model. Anything longer
// or unclear stays where it is, as the learner's answer. Every phrase is at least two words: typing, swipe
// keyboards and word suggestions add one word at a time.

export type VoiceCommand =
  | { kind: "clue" } | { kind: "read" } | { kind: "partial" } | { kind: "next" }
  | { kind: "doubt"; question: string };

const PHRASES: Record<"clue" | "read" | "partial" | "next", string[]> = {
  clue: ["give me a clue", "give me a hint", "give me one clue", "i need a clue", "i need a hint", "clue please",
    "hint please", "hint do", "clue do", "ek hint do", "ek clue do", "mujhe hint do", "mujhe hint chahiye",
    "हिंट दो", "क्लू दो", "हिंट दीजिए", "क्लू दीजिए", "संकेत दीजिए", "एक संकेत दीजिए"],
  read: ["read that again", "read it again", "read this again", "read the idea again", "read it to me",
    "phir se padho", "fir se padho", "dobara padho", "phir se padhiye", "फिर से पढ़ो", "फिर से पढ़िए", "दोबारा पढ़िए"],
  partial: ["save partial", "save as partial", "save it as partial", "save this part", "itna save karo",
    "इतना सेव करो", "इतना सेव कीजिए"],
  next: ["next link", "next step", "go to next link", "go to the next link", "agla link", "अगला लिंक", "अगला कदम"],
};

const DOUBT = [
  /^(?:i have a doubt|ask a doubt|i want to ask a doubt)(?: about (.+))?$/u,
  /^mujhe (?:ek )?doubt hai(?: (.+))?$/u,
  /^मुझे (?:एक )?(?:सवाल|शंका) पूछन[ाी] है()$/u,
];
const MAX_DOUBT_WORDS = 20;

const clean = (s: string) => s.normalize("NFC").toLowerCase().replace(/\s+/g, " ")
  .replace(/^[\s.,!?;:।"'“”‘’-]+|[\s.,!?;:।"'“”‘’-]+$/g, "");
const SAME = new Map(Object.entries(PHRASES).flatMap(([kind, list]) => list.map((p) => [clean(p), kind] as const)));

export function matchCommand(heard: string): VoiceCommand | null {
  const said = clean(heard);
  if (!said) return null;
  const kind = SAME.get(said) ?? SAME.get(said.replace(/^please | please$/g, ""));
  if (kind) return { kind: kind as "clue" | "read" | "partial" | "next" };
  for (const rule of DOUBT) {
    const found = rule.exec(said);
    if (!found) continue;
    const question = (found[1] ?? "").trim();
    return question.split(" ").length > MAX_DOUBT_WORDS ? null : { kind: "doubt", question };
  }
  return null;
}

/** The block of text that one change added to `before` to make `after` ("" when nothing was added). */
export function insertedText(before: string, after: string): string {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start += 1;
  let end = 0;
  while (end < before.length - start && end < after.length - start
    && before[before.length - 1 - end] === after[after.length - 1 - end]) end += 1;
  return after.slice(start, after.length - end);
}

/** The command one change carried. The added block must be the phrase and nothing else; a missing space before
 *  it does not matter, as the words that were there before are restored. */
export function commandIn(before: string, after: string): { command: VoiceCommand; words: string } | null {
  const added = insertedText(before, after);
  const command = matchCommand(added);
  return command ? { command, words: added.trim() } : null;
}

/** Only spaces or a full stop followed the dictation: still the same command. */
export const onlyPunctuation = (before: string, after: string): boolean =>
  after.startsWith(before) && /^[\s.!?।]*$/.test(after.slice(before.length));

/** One switch for the whole feature (spoken commands and their help line). If a phone test shows a false fire, set it to false and rebuild. */
export const VOICE_COMMANDS_ON = true;
