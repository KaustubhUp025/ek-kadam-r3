"""Is the learner telling the app they are overwhelmed, rather than answering? (B-A5, Gemini Neon, 12 Dec)

Rules only, no model needed. Mirrored in web/frontend/src/data/distress.ts (a test on each side uses the same cases).
Chemistry and biology use words like pressure, stress, loud and disturbance, so a bare word never counts:
- "feel" phrases need a first-person word somewhere in the answer ("my head hurts", "I want to stop");
- sensory, social and Hindi or Hinglish phrases stand on their own;
- a short whole answer such as "stop" counts;
- a phrase that the page's own text uses is ignored (`context`).
Leaning to a false alarm is deliberate: the reply is one calm line with a break the learner chooses, one tap to dismiss.
Also here: `stuck()`, for "I know it but the words won't come": a learner who cannot find the words gets the starter, not "something else".
Nothing here is stored: the result decides one reply and is forgotten.
"""
from __future__ import annotations

from .engine import normalize

_FIRST = {"i", "i'm", "im", "i've", "ive", "my", "me", "myself", "main", "mujhe", "mera", "meri", "mere", "मैं", "मुझे", "मेरा", "मेरी", "मेरे"}

# Need a first-person word as well.
_FEEL = (
    "head hurts", "head hurt", "head is hurting", "head is aching", "ears hurt", "eyes hurt", "brain hurts", "hurts",
    "hurting", "aching", "itchy", "itches", "itching", "feel bad", "feel sick", "feel dizzy", "feel scared",
    "feel tired", "feel awful", "feel angry", "feel sad", "feel upset", "feel hungry", "feel like crying",
    "am scared", "am tired", "am overwhelmed", "am angry", "am frustrated", "am upset", "am sad", "am hungry",
    "am thirsty", "am stupid", "am dumb", "am bad at", "am useless", "scared", "overwhelmed", "want to stop",
    "wanna stop", "need to stop", "have to stop", "can't do this", "cant do this", "can't think", "cant think",
    "can't focus", "cant focus", "need a break", "want a break", "want to cry", "going to cry", "want to leave",
    "want to go home", "go home", "want my mom", "want my mum", "want my mama", "want my dad", "need the toilet",
    "need the bathroom", "need to pee", "need to use the toilet", "need water", "want water", "want some water", "don't want to", "dont want to",
    "do not want to", "give up", "gave up", "hate this", "hate everything", "hate myself", "shutting down",
    "too tired", "too angry",
)
# Stand on their own.
_ALONE = (
    "toilet", "washroom", "bathroom", "टॉयलेट जाना", "बाथरूम जाना", "toilet jana", "washroom jana", "susu",
    "too loud", "too bright", "too noisy", "too much noise", "too many words", "brain is full", "leave me alone",
    "meltdown", "panic attack", "it hurts", "hurts me", "hurting my", "hurts my", "smells bad", "bad smell",
    "too hot in here", "too cold in here", "go away", "stop talking", "shut up", "not listening", "already told you",
    "i did it already", "not fair", "nobody likes me", "no one likes me", "everyone hates me", "बेवकूफ", "अकेला छोड़",
    "नहीं कर सकता", "नहीं कर सकती", "गुस्सा आ", "भूख लगी", "भूख लगा", "घर जाना है", "मुझे घर जाना", "सिर दर्द", "सर दर्द",
    "सिर में दर्द", "बहुत शोर", "तेज़ आवाज़", "तेज आवाज", "रुकना है", "रुक जाना है", "मन नहीं", "डर लग", "तबीयत खराब",
    "ब्रेक चाहिए", "नहीं करना", "थक गया", "थक गई", "थक गयी", "घबरा रहा", "घबरा रही", "घबरा गया", "घबरा गई", "बंद करो", "बस करो", "sir dard", "sar dard",
    "bahut shor", "bohot shor", "rukna hai", "nahi karna", "man nahi", "band karo", "bas karo", "thak gaya",
    "thak gayi", "ghabra", "darr lag", "break chahiye", "tabiyat kharab", "ghar jana hai", "bhookh lagi",
    "bhook lagi", "gussa aa", "nahi kar sakta", "nahi kar sakti", "bewakoof", "akela chhod", "akela chod",
)
# The whole answer, nothing else.
_WHOLE = {"stop", "enough", "no more", "quit", "i can't", "i cant", "can't", "cant", "please stop"}
# A different reply (a fixed calm line with the national helpline), and the text is never kept.
_SAFETY = (
    "kill myself", "want to die", "wanna die", "end my life", "hurt myself", "harm myself", "dont want to live",
    "don't want to live", "do not want to live", "suicide", "मरना चाहता", "मरना चाहती", "जान दे", "खुद को नुकसान",
    "marna chahta", "marna chahti", "mar jana chahta", "mar jana chahti",
)
# Cannot find the words: the same reply as "I don't know" (a starter to fill in), never "something else".
_STUCK = (
    "cannot say it", "can't say it", "cant say it", "words won't come", "words wont come", "words will not come",
    "can't find the words", "cant find the words", "cannot find the words", "don't know how to say",
    "dont know how to say", "can't explain", "cant explain", "cannot explain", "know it but", "too hard",
    "too difficult", "this is hard", "बहुत मुश्किल", "शब्द नहीं मिल", "बोल नहीं पा", "bahut mushkil",
    "shabd nahi mil",
)

DISTRESS = "DISTRESS"
SAFETY = "SAFETY"


def _has(padded: str, phrase: str) -> bool:
    return f" {normalize(phrase)} " in padded


def read(text: str, context: str = "") -> str | None:
    """"SAFETY", "DISTRESS" or None. `context` is the page text of the step: phrases it already contains do not count."""
    said = normalize(text)
    if not said:
        return None
    padded, page = f" {said} ", f" {normalize(context)} "

    def used(phrases: tuple[str, ...]) -> bool:
        return any(_has(padded, p) and not _has(page, p) for p in phrases)

    if used(_SAFETY):
        return SAFETY
    if said in {normalize(w) for w in _WHOLE} or (len(said.split()) >= 3 and set(said.split()) <= {"no", "nope", "nah"}):
        return DISTRESS
    if used(_ALONE):
        return DISTRESS
    if _FIRST & set(said.split()) and used(_FEEL):
        return DISTRESS
    return None


def stuck(text: str, context: str = "") -> bool:
    """"I know it but the words won't come", "it's too hard": no answer yet, and the learner needs a way in."""
    padded, page = f" {normalize(text)} ", f" {normalize(context)} "
    return any(_has(padded, p) and not _has(page, p) for p in _STUCK)
