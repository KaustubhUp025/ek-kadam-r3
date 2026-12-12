// Is the learner telling the app they are overwhelmed, rather than answering? (B-A5, Gemini Neon, 12 Dec)
// Mirrors web/app/distress.py; both sides run the same cases. Bare words like "pressure" or "stress" never count:
// "feel" phrases need a first-person word, sensory, social and Hindi phrases stand alone, a short whole answer such as
// "stop" counts, and a phrase the step's own text uses is ignored. Nothing is stored: the result decides one reply.
const clean = (text: string) => text.normalize("NFC").replaceAll("’", "'").toLowerCase()
  .replace(/[^\p{L}\p{M}\p{N}' ]/gu, " ").split(/\s+/).filter(Boolean).join(" ");

const FIRST = new Set(["i", "i'm", "im", "i've", "ive", "my", "me", "myself", "main", "mujhe", "mera", "meri", "mere", "मैं", "मुझे", "मेरा", "मेरी", "मेरे"]);
const FEEL = [
  "head hurts", "head hurt", "head is hurting", "head is aching", "ears hurt", "eyes hurt", "brain hurts", "hurts",
  "hurting", "aching", "itchy", "itches", "itching", "feel bad", "feel sick", "feel dizzy", "feel scared",
  "feel tired", "feel awful", "feel angry", "feel sad", "feel upset", "feel hungry", "feel like crying", "am scared",
  "am tired", "am overwhelmed", "am angry", "am frustrated", "am upset", "am sad", "am hungry", "am thirsty",
  "am stupid", "am dumb", "am bad at", "am useless", "scared", "overwhelmed", "want to stop", "wanna stop",
  "need to stop", "have to stop", "can't do this", "cant do this", "can't think", "cant think", "can't focus",
  "cant focus", "need a break", "want a break", "want to cry", "going to cry", "want to leave", "want to go home",
  "go home", "want my mom", "want my mum", "want my mama", "want my dad", "need the toilet", "need the bathroom",
  "need to pee", "need to use the toilet", "need water", "want water", "want some water", "don't want to", "dont want to", "do not want to", "give up",
  "gave up", "hate this", "hate everything", "hate myself", "shutting down", "too tired", "too angry",
];
const ALONE = [
  "toilet", "washroom", "bathroom", "टॉयलेट जाना", "बाथरूम जाना", "toilet jana", "washroom jana", "susu",
  "too loud", "too bright", "too noisy", "too much noise", "too many words", "brain is full", "leave me alone",
  "meltdown", "panic attack", "it hurts", "hurts me", "hurting my", "hurts my", "smells bad", "bad smell",
  "too hot in here", "too cold in here", "go away", "stop talking", "shut up", "not listening", "already told you",
  "i did it already", "not fair", "nobody likes me", "no one likes me", "everyone hates me", "बेवकूफ", "अकेला छोड़",
  "नहीं कर सकता", "नहीं कर सकती", "गुस्सा आ", "भूख लगी", "भूख लगा", "घर जाना है", "मुझे घर जाना", "सिर दर्द", "सर दर्द",
  "सिर में दर्द", "बहुत शोर", "तेज़ आवाज़", "तेज आवाज", "रुकना है", "रुक जाना है", "मन नहीं", "डर लग", "तबीयत खराब",
  "ब्रेक चाहिए", "नहीं करना", "थक गया", "थक गई", "थक गयी", "घबरा रहा", "घबरा रही", "घबरा गया", "घबरा गई", "बंद करो", "बस करो", "sir dard", "sar dard",
  "bahut shor", "bohot shor", "rukna hai", "nahi karna", "man nahi", "band karo", "bas karo", "thak gaya",
  "thak gayi", "ghabra", "darr lag", "break chahiye", "tabiyat kharab", "ghar jana hai", "bhookh lagi", "bhook lagi",
  "gussa aa", "nahi kar sakta", "nahi kar sakti", "bewakoof", "akela chhod", "akela chod",
];
const WHOLE = [
  "stop", "enough", "no more", "quit", "i can't", "i cant", "can't", "cant", "please stop",
];
const SAFETY = [
  "kill myself", "want to die", "wanna die", "end my life", "hurt myself", "harm myself", "dont want to live",
  "don't want to live", "do not want to live", "suicide", "मरना चाहता", "मरना चाहती", "जान दे", "खुद को नुकसान",
  "marna chahta", "marna chahti", "mar jana chahta", "mar jana chahti",
];
const STUCK = [
  "cannot say it", "can't say it", "cant say it", "words won't come", "words wont come", "words will not come",
  "can't find the words", "cant find the words", "cannot find the words", "don't know how to say",
  "dont know how to say", "can't explain", "cant explain", "cannot explain", "know it but", "too hard",
  "too difficult", "this is hard", "बहुत मुश्किल", "शब्द नहीं मिल", "बोल नहीं पा", "bahut mushkil", "shabd nahi mil",
];

export type Felt = "DISTRESS" | "SAFETY" | null;

const hasPhrase = (hay: string, phrase: string) => hay.includes(` ${clean(phrase)} `);

/** "SAFETY", "DISTRESS" or null. `context` is the step's page text: phrases it already contains do not count. */
export function readDistress(text: string, context = ""): Felt {
  const said = clean(text);
  if (!said) return null;
  const padded = ` ${said} `, page = ` ${clean(context)} `;
  const used = (phrases: string[]) => phrases.some((p) => hasPhrase(padded, p) && !hasPhrase(page, p));
  const words = said.split(" ");
  if (used(SAFETY)) return "SAFETY";
  if (WHOLE.some((w) => clean(w) === said) || (words.length >= 3 && words.every((w) => ["no", "nope", "nah"].includes(w)))) return "DISTRESS";
  if (used(ALONE)) return "DISTRESS";
  if (words.some((w) => FIRST.has(w)) && used(FEEL)) return "DISTRESS";
  return null;
}

/** "I know it but the words won't come", "it's too hard": no answer yet, and the learner needs a way in. */
export function readStuck(text: string, context = ""): boolean {
  const padded = ` ${clean(text)} `, page = ` ${clean(context)} `;
  return STUCK.some((p) => hasPhrase(padded, p) && !hasPhrase(page, p));
}
