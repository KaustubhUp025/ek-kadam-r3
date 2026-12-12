"""Five-state turn controller.

Order matters: help request -> parent phrase -> wants to stop -> echo -> rubric match
-> (optional) model -> rules.
The engine only returns a state label. Every word a child sees comes from the
parent-approved card, never from a model.
"""
from __future__ import annotations

import re
import unicodedata

THINKING = "THINKING"
ECHOLALIA = "ECHOLALIA"
OFF_TOPIC_DRIFT = "OFF_TOPIC_DRIFT"
HELP_REQUEST = "HELP_REQUEST"
ANSWER_REACHED = "ANSWER_REACHED"

ECHO_THRESHOLD = 0.65
DRIFT_MIN_WORDS = 5
# G10: a short phrase (2-4 content words) counts as drift only when it names an unmistakable
# switch-off topic AND shares nothing with the question. Personal interests ("I like cricket") are
# often a real bridge to the answer for autistic learners, so they are never listed here.
SHORT_DRIFT_MARKERS = {"cartoon", "cartoons", "game", "games", "gaming", "youtube", "tv", "pizza",
                       "hungry", "bhookh", "bhook", "khelna", "khel", "mobile", "phone",
                       "कार्टून", "गेम", "खेल", "भूख", "मोबाइल", "टीवी"}

FILLERS = {"um", "umm", "uh", "uhh", "hmm", "hm", "er", "ah", "aa", "matlab", "woh", "wo", "toh",
           "अम्म", "हम्म", "मतलब", "वो"}

STOPWORDS = FILLERS | {
    "a", "an", "the", "is", "are", "am", "was", "were", "be", "to", "of", "in", "on", "at", "for",
    "and", "or", "it", "its", "they", "them", "this", "that", "do", "does", "i", "me", "my", "we",
    "you", "he", "she", "so", "because", "with", "has", "have", "there",
    "hai", "hain", "ka", "ki", "ke", "ko", "se", "me", "mein", "aur", "bhi", "hi", "na", "the",
    "tha", "thi", "kar", "karta", "karte", "karti", "liye", "kyunki", "ek",
    "है", "हैं", "का", "की", "के", "को", "से", "में", "और", "भी", "ही", "लिए", "था", "थी",
}

HELP_PATTERNS = [
    r"\b(answer|jawab|uttar)\b.{0,20}\b(bata|batao|btao|de|do|dedo)\b",
    r"\b(bata|batao|btao)\s*(do|na|dijiye)\b",
    r"\b(tell|give)\s+(me\s+)?(the\s+)?answer\b",
    r"^\s*tell me\b",
    r"\b(just|you|please|pls|plz|bas)\s+tell\s+me\b",
    r"\bexplain\s+(it|this)\b",
    r"\bi\s*('?m|\s+am)\s+stuck\b",
    r"\bwhat\s+is\s+it\s*\??\s*$",
    r"\bwhat\s+is\s+the\s+answer\b",
    r"\banswer\s+kya\b",
    r"\b(say|speak|read\s+out)\s+(me\s+)?(the\s+)?answer\b",
    r"\b(answer\s+(please|plz|pls)|(please|plz|pls)\s+answer)\b",
    r"\bwhat'?s\s+the\s+answer\b",
    r"\b(say|do)\s+it\s+for\s+me\b",
    r"\bwhat\s+(should|do)\s+i\s+(write|say)\b",
    r"\b(show|want|need)\s+(me\s+)?(the\s+)?answer\b",
    r"\bwrite\s+(it|this|the\s+answer)\s+for\s+me\b",
    r"\b(tum|aap)\s+(hi\s+)?(likh\s*do|likho|likhiye)\b",
    r"\bmujhe\s+(ye\s+|yeh\s+)?(nahi|nahin)\s+aata\b",
    r"\bi\s+(don'?t|do\s+not)\s+understand\b",
    r"(मुझे\s+(ये\s+|यह\s+)?नहीं\s+आता|समझ\s+(में\s+)?नहीं)",
    r"\bkya\s+(likhu|likhun|likhoon|likhna|bolu|bolun)\b",
    r"क्या\s*(लिखूँ|लिखूं|लिखू|बोलूँ|बोलूं)",
    r"\b(aap|tum)\s+(hi\s+)?(batao|bataiye|bolo|boliye)\b",
    r"\b(solve|kar)\s+(it\s+)?(kar\s*do|do)\b",
    r"\bsolve\s+(it|this|kar)\b",
    r"\b(help\s+me|help\s+karo|madad)\b",
    r"^\s*(please\s+|pls\s+|plz\s+)?help(\s+please|\s+pls|\s+plz)?\s*$",
    r"\b(need|want)\s+(some\s+|a\s+little\s+)?help\b",
    r"\b(give|show)\s+(me\s+)?(a\s+|some\s+|one\s+)?(clue|hint)\b",
    r"^\s*(a\s+|one\s+)?(clue|hint)(\s+(please|pls|plz|do|dedo|de|dijiye|chahiye))?\s*$",
    r"\b(hint|clue)\s+(do|dedo|de\s*do|dijiye|chahiye)\b",
    r"\b(answer|jawab|uttar|hint|madad)\s+chahiye\b",
    r"\bidk\b",
    r"\bcan\s+you\s+(just\s+)?(do|solve|write|answer|finish)\b",
    r"\b(kuch\s+)?samajh\s+(mein\s+|me\s+)?(nahi|nahin)\s+(aaya|aa\s+raha|aata)\b",
    r"\bno\s+idea\b",
    r"\b(i\s+don'?t\s+know|nahi\s+pata|nahin\s+pata|pata\s+nahi)\b",
    r"(बता\s*(दो|ओ|दीजिए)|जवाब\s+बता|मदद|पता\s+नहीं|नहीं\s+पता)",
]

# Only when the whole utterance is one of these: "nahi, tap band karna" is an answer.
STOPPING = {"stop", "stop it", "no more", "i don't want to", "i don't want to do this",
            "i dont want to", "i dont want to do this", "i am tired", "i'm tired", "im tired",
            "thak gaya", "thak gayi", "main thak gaya", "main thak gayi", "mujhe neend aa rahi hai",
            "i do not want to do this", "i do not want to do this homework",
            "i don't want to do this homework", "i dont want to do this homework",
            "leave me alone", "band karo", "बंद करो",
            "बस", "मैं थक गया", "मैं थक गई"}
REFUSING = {"no", "nahi", "nahin", "nahi nahi", "mujhe nahi karna", "nahi karna",
            "mujhe homework nahi karna", "nahi karunga", "nahi karungi", "main nahi karunga",
            "main nahi karungi", "नहीं करूंगा", "नहीं करूंगी", "नहीं",
            "नहीं करना", "मुझे नहीं करना",
            # Giving up or asking to move on: offer pictures or a break, never keep it.
            "i can't do this", "i cant do this", "i can not do this", "i cannot do this",
            "i give up", "skip", "skip it", "skip this", "next", "next question",
            "mujhse nahi hoga", "main nahi kar sakta", "main nahi kar sakti",
            "pass", "whatever", "forget it", "leave it", "i am bored", "i'm bored", "im bored",
            "this is boring", "boring", "chhodo", "chodo", "rehne do", "jaane do", "जाने दो",
            "छोड़ो", "रहने दो"}
# Asking to hear the question again: read it again, never keep it, never count a hint.
REPEATING = {"repeat", "repeat it", "repeat please", "please repeat", "can you repeat",
             "can you repeat that", "can you repeat it", "say it again", "say that again",
             "again", "once more", "read it again", "read again", "what was the question",
             "dobara", "dobara bolo", "phir se", "phir se bolo", "ek baar aur", "फिर से",
             "दोबारा", "दोबारा बोलो", "फिर से बोलो"}

NUMBER_WORDS = {
    "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven",
    "twelve", "twenty", "thirty", "forty", "fifty", "hundred", "ek", "do", "teen", "char",
    "paanch", "chhe", "saat", "aath", "nau", "das", "bees", "chaubis", "chaubees",
}


def normalize(text: str) -> str:
    """Lowercase and strip punctuation, keeping Devanagari vowel signs."""
    kept = []
    for ch in unicodedata.normalize("NFC", text or "").replace("’", "'").lower():
        category = unicodedata.category(ch)
        kept.append(ch if category[0] in "LMN" or ch in " '" else " ")
    return " ".join("".join(kept).split())


def tokens(text: str) -> list[str]:
    return normalize(text).split()


def content_words(text: str) -> list[str]:
    return [t for t in tokens(text) if t not in STOPWORDS]


def stem(word: str) -> str:
    return word[:-1] if len(word) > 3 and word.endswith("s") else word


def contains_phrase(text: str, phrase: str) -> bool:
    """Whole-word phrase match on normalized text, tolerant of plurals."""
    hay = " " + " ".join(stem(t) for t in tokens(text)) + " "
    needle = " ".join(stem(t) for t in tokens(phrase))
    return bool(needle) and f" {needle} " in hay


def is_help_request(text: str) -> bool:
    plain = normalize(text)
    return any(re.search(p, plain) for p in HELP_PATTERNS)


# Spoken undo: wipe what has been said in this turn and start again. Only when the turn ENDS on
# one of these, so "to stay warm no wait to make food" stays a self-correction.
UNDOING = ("undo", "undo it", "undo that", "start again", "start over", "erase", "erase it",
           "delete it", "mita do", "mitao", "sab mita do", "ruko peeche jao", "peeche jao",
           "galat ho gaya", "wrong one start again", "मिटा दो", "पीछे जाओ", "रुको पीछे जाओ",
           "गलत हो गया",
           # how speech-to-text mishears a short "undo" at the end of a turn (voice agent, 8 Dec)
           "and dew", "and do", "un do", "andu")
SPOKEN_COMMANDS = ["undo", "start again", "mita do", "ruko peeche jao"]


def _fold(text: str) -> str:
    """One spelling for romanised Hindi: Whisper writes "pichhe", "peeche" or "peechhe" for पीछे (8 Dec)."""
    for long, short in (("chh", "ch"), ("ee", "i"), ("ii", "i"), ("oo", "u"), ("aa", "a")):
        text = text.replace(long, short)
    return text


_UNDO_FOLDED = tuple(_fold(u) for u in UNDOING)


def wants_undo(text: str) -> bool:
    said = _fold(" ".join(t for t in tokens(text) if t not in FILLERS))
    return any(said == u or said.endswith(" " + u) for u in _UNDO_FOLDED)


def wants_repeat(text: str) -> bool:
    return " ".join(t for t in tokens(text) if t not in FILLERS) in REPEATING


# Talk about the task rather than an answer. Kept only when every word is one of these, so
# "water" or "metal carries heat" is still an answer.
META_GLUE = {"i", "me", "my", "it", "this", "that", "the", "a", "is", "do", "you", "can", "please",
             "pls", "plz", "one", "more", "another", "some", "not", "no", "dont", "don't", "kya",
             "hai", "mujhe", "ye", "yeh", "to", "kaise", "karu", "karun", "karoon", "so", "sorry",
             "say", "again", "question", "mera", "mujhko", "kar", "do", "de", "dedo", "na",
             "मुझे", "दो", "ये", "यह", "क्या", "है", "मेरा"}
META_HELP = {"explain", "samjhao", "samjhaiye", "samjha", "hint", "hints", "clue", "answer", "ans",
             "answr", "jawab", "jawaab", "uttar", "help", "how", "dunno", "idea", "sure", "get",
             "batao", "bataiye", "chahiye", "kaise", "हिंट", "जवाब", "उत्तर", "चाहिए", "बताओ", "समझाओ", "कैसे"}
META_REPEAT = {"what", "huh", "pardon", "repeat", "again", "sorry", "kya", "फिर", "दोबारा"}
META_ACK = {"ok", "okay", "yes", "yeah", "haan", "ha", "han", "done", "right", "correct", "check",
            "sahi", "theek", "thik", "hmm", "हाँ", "हां", "ठीक", "सही"}


def talk_about_task(text: str) -> str | None:
    """"help", "repeat" or "ack" when the words are only about the task, else None."""
    said = [t for t in tokens(text) if t not in FILLERS]
    if not said:
        return None
    words = set(said)
    if words <= META_GLUE | META_REPEAT and words & (META_REPEAT - {"sorry"}):
        return "repeat"
    if words <= META_GLUE | META_REPEAT | META_ACK | {"answer", "ans"} and words & META_ACK:
        return "ack"      # "ok", "is it right?", "check my answer"
    if words <= META_GLUE | META_REPEAT | META_HELP | META_ACK and words & META_HELP:
        return "help"
    return None


def refusal(text: str) -> str | None:
    """"break" for stop or tired, "choices" for a bare no, else None."""
    said = " ".join(t for t in tokens(text) if t not in FILLERS)
    return "break" if said in STOPPING else "choices" if said in REFUSING else None


def asked(card: dict) -> str:
    """The words the learner would echo. A recall card carries a story before its question;
    retelling the story is the answer, so only the last sentence (the ask) counts as an echo."""
    question = card.get("question_literal", "")
    if card.get("card_mode") != "open_expressive":
        return question
    sentences = [part for part in re.split(r"(?<=[.?!।])\s+", question.strip()) if part]
    return sentences[-1] if sentences else question


def rubric_hits(card: dict, text: str) -> list[str]:
    hits = []
    for group in card.get("concept_rubric", {}).get("required", []):
        found = next((term for term in group if contains_phrase(text, term)), None)
        if found:
            hits.append(found)
    return hits


def adds_new_idea(card: dict, text: str) -> bool:
    """True if a rubric term was spoken that the question itself did not contain."""
    question = asked(card)
    return any(not contains_phrase(question, hit) for hit in rubric_hits(card, text))


def echo_overlap(card: dict, text: str) -> float:
    said = [stem(t) for t in tokens(text) if t not in FILLERS]
    if len(said) < 3:
        return 0.0
    question = {stem(t) for t in tokens(asked(card))}
    return sum(1 for t in said if t in question) / len(said)


# Review T1: on a recall card, retelling the story in its words is fine, and so is quoting the one
# sentence that answers ("It was raining hard, so the school bus came late", Neon's re-check).
# Reciting the story itself is echolalia: one long run that covers at least half the card's text.
VERBATIM_RUN = 8
VERBATIM_STORY_SHARE = 0.5


def verbatim_echo(card: dict, text: str) -> bool:
    said = [stem(t) for t in tokens(text) if t not in FILLERS]
    story = [stem(t) for t in tokens(card.get("question_literal", ""))]
    if len(said) < VERBATIM_RUN:
        return False
    best, previous = 0, [0] * (len(story) + 1)
    for word in said:   # longest common contiguous run (dynamic programming, one row)
        row = [0] * (len(story) + 1)
        for j, other in enumerate(story, 1):
            if word == other:
                row[j] = previous[j - 1] + 1
                best = max(best, row[j])
        previous = row
    return best >= VERBATIM_RUN and best >= 0.6 * len(said) and best >= VERBATIM_STORY_SHARE * len(story)


def is_stumbling_start(card: dict, text: str) -> bool:
    """Fillers or a doubled word, without the question's opening word ("why", "name"): a child
    is probably building an answer out of the question's words. Wait; do not interrupt."""
    said = tokens(text)
    halting = any(t in FILLERS for t in said) or any(a == b for a, b in zip(said, said[1:]))
    opening = tokens(asked(card))[:1]
    return halting and not set(opening) & set(said)


def is_fragment(card: dict, text: str) -> bool:
    """Fillers plus nothing but the question's own words ("umm, the plants..."): not finished."""
    question = {stem(w) for w in content_words(asked(card))}
    said = content_words(text)
    return any(t in FILLERS for t in tokens(text)) and bool(said) and all(stem(w) in question for w in said)


def matched_phrase(text: str, echo_phrases: list[dict]) -> dict | None:
    for item in echo_phrases or []:
        if contains_phrase(text, item.get("phrase", "")):
            return item
    return None


def card_vocabulary(card: dict) -> set[str]:
    parts = [card.get("question_literal", "")]
    parts += card.get("ncert_keywords", [])
    parts += [c.get("label", "") for c in card.get("tap_choices", [])]
    for group in card.get("concept_rubric", {}).get("required", []):
        parts += group
    return {stem(w) for part in parts for w in content_words(part)}


def looks_like_drift(card: dict, text: str) -> bool:
    said = content_words(text)
    if len(said) < DRIFT_MIN_WORDS:
        # Short phrases: only an unmistakable switch-off word with no link to the question at all.
        if not 1 <= len(said) <= 4 or not any(w in SHORT_DRIFT_MARKERS for w in said):
            return False
        vocab = card_vocabulary(card)
        return not any(stem(w) in vocab for w in said)
    if card.get("subject", "").lower().startswith("math"):
        if any(t.isdigit() or t in NUMBER_WORDS - {"do", "ek"} for t in said):
            return False
    vocabulary = card_vocabulary(card)
    return not any(stem(w) in vocabulary for w in said)


# A grown-up prompting behind the child ("gaay bolo beta"). Repeating after a prompt is a valid
# supported step (errorless learning), so the answer is kept and tagged, never refused: the
# educator sees prompted vs independent answers (prompt fading).
PROMPT_MARKERS = re.compile(
    r"(?<![a-z])(bolo|bol do|say it|repeat after me|repeat it)(?![a-z])|बोलो|बोल दो")

# Words a sentence cannot end on (not Hindi postpositions: "khana banane ke liye" is complete). A final check landing on one gets one more patience window.
DANGLING = {"to", "because", "and", "is", "are", "for", "of", "with", "the", "a", "so",
            "ki", "matlab", "kyunki", "aur", "कि", "क्योंकि", "और"}


def prompted(text: str) -> bool:
    return bool(PROMPT_MARKERS.search(normalize(text)))


def ends_dangling(text: str) -> bool:
    words = tokens(text)
    return bool(words) and words[-1] in DANGLING


# ---- Turn ending (S-A, 10 Dec): is the clause finished, so the app may stop listening early? ----
# Rules first. A turn that ends on a connector is never complete. Hindi and Hinglish are
# verb-final (SOV), so they close early only on a clause-final verb or auxiliary; anything else
# is "ambiguous" and the caller may ask a model, or simply wait the full patience.
CONNECTORS_EN = {"and", "so", "because", "to", "but", "or", "then", "if", "when", "than", "like",
                 "um", "umm", "uh", "uhh", "er", "hmm"}
CONNECTORS_HI = {"aur", "kyunki", "kyonki", "toh", "to", "phir", "fir", "matlab", "ki", "ya",
                 "lekin", "par", "jaise", "woh", "wo",
                 "और", "क्योंकि", "तो", "फिर", "मतलब", "कि", "या", "लेकिन", "पर", "जैसे", "वो"}
# Romanised words that mark an utterance as Hindi. None of them is also a common English word.
HINDI_MARKERS = {"hai", "hain", "tha", "thi", "hota", "hoti", "hote", "ka", "ki", "ke", "ko", "se",
                 "mein", "aur", "bhi", "nahi", "nahin", "kya", "kyunki", "toh", "liye", "yeh", "ye",
                 "woh", "karta", "karti", "karte", "hum", "unko", "usko", "wala", "wali", "wale",
                 "jata", "jati", "jate", "raha", "rahi", "rahe", "gaya", "gayi", "matlab", "phir",
                 # Option 5: an ergative "ne" or "apne" also marks Hindi ("Aman ne apne kaan").
                 "ne", "apne", "apna", "apni", "mein"}
HINDI_AUX = {"hai", "hain", "hu", "hun", "hoon", "tha", "thi", "the", "ho", "hota", "hoti", "hote",
             "hoga", "hogi", "honge", "raha", "rahi", "rahe", "gaya", "gayi", "gaye", "gya", "gyi",
             "hua", "hui", "hue", "sakta", "sakti", "sakte", "chahiye", "kiya", "diya", "liya",
             "है", "हैं", "हूँ", "हूं", "था", "थी", "थे", "हो", "होता", "होती", "होते", "चाहिए"}
# Trailing words that do not change whether the clause is finished ("hota hai na", "hai ji").
HINDI_TAGS = {"na", "ji", "naa", "न", "ना", "जी"}
# A romanised Hindi verb form: banata, khate, jayega, milegi, karenge. "liye" (for) is not one.
_HI_VERB = re.compile(r"^[a-z]{2,}(ta|ti|te|ega|egi|enge|egaa)$")
_HI_VERB_DEV = re.compile(r"(ता|ती|ते|गा|गी|गे|या|यी|ये|ई)$")
NOT_HI_VERB = {"liye", "wale", "wali", "wala", "ate", "kate", "white", "date", "state", "plate",
               "water", "late", "gate", "rate", "note", "site", "cute", "kite", "bite", "quite",
               # Review T1: nouns, question words and postpositions that only look like verb forms.
               # Left as verbs they let the mic close mid-sentence ("...kyunki patte").
               "patte", "patta", "raste", "rasta", "pata", "pita", "mata", "kutta", "kutte", "basta",
               "naashta", "nashta", "chhata", "chata", "janta", "waste", "paste", "taste", "kya",
               "क्या", "लिये", "पत्ते", "पत्ता", "रास्ते", "रास्ता", "पता", "पिता", "माता", "कुत्ता",
               "कुत्ते", "बस्ता", "नाश्ता", "छाता", "जनता", "आगे", "भाई", "पढ़ाई", "मिठाई", "दवाई",
               "सफ़ाई", "सफाई", "लड़ाई", "ऊँचाई", "लंबाई", "गहराई", "दुनिया", "चिड़िया", "गुड़िया"}


# Fused pronouns and possessives also mark Hindi ("gaay humein", "dhoop hamare"). Words that are
# also English ("me", "main", "pe", "mere", "isse") are left out.
_HI_PRONOUN_MARKERS = None


def is_hindi(text: str) -> bool:
    global _HI_PRONOUN_MARKERS
    if re.search(r"[ऀ-ॿ]", text or ""):
        return True
    if _HI_PRONOUN_MARKERS is None:
        _HI_PRONOUN_MARKERS = {w for w in HI_ARG_MARKERS | HI_NO_END
                               if w.isascii() and w not in {"me", "main", "pe", "mere", "isse", "mat", "tere"}}
    return any(t in HINDI_MARKERS or t in _HI_PRONOUN_MARKERS for t in tokens(text))


def _hindi_verb_final(word: str) -> bool:
    if word in HINDI_AUX:
        return True
    if word in NOT_HI_VERB:
        return False
    return bool(_HI_VERB.match(word) or (re.search(r"[ऀ-ॿ]", word) and _HI_VERB_DEV.search(word)))


# Option 5 (user, 10 Dec; Neon chat 4 reply 9): a verbless Hindi ANSWER PHRASE may close early,
# later than a full clause (2.4 s), with no model. Two shapes:
#  1. it ends on a purpose or cause postposition ("khana banane ke liye", "baarish ki wajah se");
#  2. a short fragment of up to 4 words with no argument case marker ("suraj ki roshni").
# An argument case marker (ko/ne/se/mein/par) before the end with no verb yet signals that the
# verb is still coming ("teacher ko", "bus baarish mein", "Aman ne apne kaan"): that waits.
HI_PHRASE_ENDS = [("ke", "liye"), ("ke", "liya"), ("ke", "lie"), ("ki", "wajah", "se"),
                  ("ki", "vajah", "se"), ("ke", "kaaran"), ("ke", "karan"),
                  ("के", "लिए"), ("के", "लिये"), ("की", "वजह", "से"), ("के", "कारण")]
# "ke bina" is left out (Neon chat 5): "dhoop ke bina" is usually a condition before the verb.
# Purpose "ke liye" closes only after an infinitive ("khana banane ke liye"); after a noun
# ("dhoop paudhon ke liye") the predicate ("zaroori hai") is usually still coming.
HI_PURPOSE = {("ke", "liye"), ("ke", "liya"), ("ke", "lie"), ("के", "लिए"), ("के", "लिये")}
HI_ARG_MARKERS = {"ko", "ne", "se", "mein", "me", "main", "par", "pe",
                  "को", "ने", "से", "में", "पर", "पे",
                  # Pronouns with the case marker fused in ("gaay humein", "usne").
                  "maine", "usne", "unhone", "humne", "hamne", "tumne", "aapne", "isne", "inhone",
                  "mujhe", "humein", "hamein", "hume", "hame", "tumhe", "unhe", "inhe", "isko", "usko",
                  "unko", "inko", "usmein", "isme", "ismein", "usme", "unmein", "isse", "usse", "unse",
                  "मैंने", "उसने", "उन्होंने", "हमने", "मुझे", "हमें", "उन्हें", "इन्हें", "इसको", "उसको",
                  "उनको", "इसमें", "उसमें", "इससे", "उससे", "उनसे"}
HI_GENITIVE = {"ka", "ki", "ke", "का", "की", "के"}
# A fragment ending on a question word is a question still forming ("यह क्या"), never an answer.
HI_QUESTION = {"kya", "kyun", "kyon", "kaise", "kaun", "kahan", "kab", "kitna", "kitne", "kitni",
               "क्या", "क्यों", "कैसे", "कौन", "कहाँ", "कहां", "कब", "कितना", "कितने", "कितनी"}
# Words a fragment cannot end on: a negation waits for its verb ("paani waste nahi"), a
# possessive for its noun ("dhoop hamare").
HI_NO_END = {"nahi", "nahin", "mat", "नहीं", "मत",
             "hamara", "hamari", "hamare", "humara", "humari", "humare", "apna", "apni", "apne",
             "mera", "meri", "mere", "tera", "teri", "tere", "uska", "uski", "uske", "unka", "unki",
             "unke", "iska", "iski", "iske", "inka", "inki", "inke", "bina", "बिना",
             "हमारा", "हमारी", "हमारे", "अपना", "अपनी", "अपने", "मेरा", "मेरी", "मेरे", "उसका",
             "उसकी", "उसके", "उनका", "उनकी", "उनके", "इसका", "इसकी", "इसके"}
PHRASE_MAX_WORDS = 4


def _oblique_infinitive(word: str) -> bool:
    return word.endswith("ne") or word.endswith("ने")


def _hindi_answer_phrase(words: list[str]) -> bool:
    for end in HI_PHRASE_ENDS:
        n = len(end)
        if len(words) > n and tuple(words[-n:]) == end:
            head = words[:-n]
            # "...chahiye khana banane ke liye": a verb already came, so the clause is done.
            if any(_hindi_verb_final(w) for w in head):
                return True
            # "Aman ne apne kaan ke liye": an argument marker and no verb, so wait.
            if any(w in HI_ARG_MARKERS for w in head):
                return False
            return end not in HI_PURPOSE or _oblique_infinitive(head[-1])
    last = words[-1]
    if len(words) > PHRASE_MAX_WORDS or any(w in HI_ARG_MARKERS for w in words):
        return False
    if last in HI_GENITIVE | HI_QUESTION | HI_NO_END or _oblique_infinitive(last):
        return False
    # One word ("धूप"), or a genitive noun phrase ("suraj ki roshni"). Two bare nouns
    # ("पौधे धूप") are usually subject and object, with the verb still to come.
    return len(words) == 1 or any(w in HI_GENITIVE for w in words[:-1])


def clause_status(text: str) -> str:
    """"complete", "phrase", "incomplete" or "ambiguous" for what has been said so far.
    "phrase" is a verbless Hindi answer phrase: it may close early, but later than "complete"."""
    words = tokens(text)
    if not words:
        return "incomplete"
    last = words[-1]
    if last in DANGLING or last in FILLERS or last in CONNECTORS_EN:
        return "incomplete"
    hindi = is_hindi(text)
    if hindi and last in CONNECTORS_HI:
        return "incomplete"
    if not hindi:
        return "complete"
    while len(words) > 1 and words[-1] in HINDI_TAGS:
        words = words[:-1]
    if _hindi_verb_final(words[-1]):
        return "complete"
    return "phrase" if _hindi_answer_phrase(words) else "ambiguous"


def clause_complete(text: str) -> bool:
    """True only when the rules are sure the clause is finished (ambiguous counts as not)."""
    return clause_status(text) == "complete"


# Open-expressive cards (story recall, "explain why") have no single right answer: a complete,
# on-topic sentence in the learner's own words is the answer. On topic = 4+ content words, or one
# anchor word from the card's rubric groups.
OPEN_MIN_WORDS = 4


def is_open(card: dict) -> bool:
    return card.get("card_mode") == "open_expressive"


def open_answer_ready(card: dict, text: str) -> bool:
    """A finished thought: the clause is not cut off on a connector or filler (S-A's clause_status;
    an ambiguous Hindi clause still counts here, while the early mic close needs clause_complete),
    and it is long enough or names an anchor."""
    if clause_status(text) == "incomplete":
        return False
    return len(content_words(text)) >= OPEN_MIN_WORDS or bool(rubric_hits(card, text))


def classify(card: dict, text: str, echo_phrases: list[dict] | None = None,
             final: bool = False, judge=None, grace: bool = False) -> dict:
    """Return {"state", "source", "hits", "action"} for what has been said so far.

    `judge` is an optional callable(card, text) -> state label or None.
    """
    def result(state: str, source: str, action: str | None = None, safety: bool = False) -> dict:
        out = {"state": state, "source": source, "hits": rubric_hits(card, text), "action": action,
               "prompted": state == ANSWER_REACHED and prompted(text)}
        if safety:
            out["safety"] = True   # the break screen adds "tell a grown-up you trust"; never a phone number
        return out

    if wants_undo(text):
        return result(THINKING, "undo", "undo")
    if wants_repeat(text):
        return result(THINKING, "repeat", "repeat")
    if not content_words(text) and not is_help_request(text):
        return result(THINKING, "rules")
    if is_help_request(text):
        # "Plants need sunlight... just tell me if it's right" is an attempt: keep their words.
        if final and rubric_hits(card, text) and adds_new_idea(card, text):
            return result(ANSWER_REACHED, "rubric")
        return result(HELP_REQUEST, "rules")
    phrase = matched_phrase(text, echo_phrases or [])
    if phrase:
        return result(ECHOLALIA, "parent_phrase", phrase.get("action", "choices"))
    if not rubric_hits(card, text) and not refusal(text):
        # B-A5 for under 16: "the screen is too bright", "I want to go home" is a pause request, never "come back to
        # the question". Nothing is kept as an answer and nothing about it is stored. The exact words in STOPPING and
        # REFUSING below keep their own replies. "I know it but the words won't come" gets a clue.
        from . import distress   # here, not at the top: distress imports this module
        felt = distress.read(text, card.get("question_literal", ""))
        if felt:
            if not final:
                return result(THINKING, "rules")
            if felt == distress.SAFETY:
                return result(ECHOLALIA, "refusal", "break", safety=True)
            return result(ECHOLALIA, "refusal", "calm")
        if distress.stuck(text, card.get("question_literal", "")):
            return result(HELP_REQUEST, "rules") if final else result(THINKING, "rules")
    wants_out = refusal(text)
    if wants_out and not rubric_hits(card, text):
        # Never keep it as the answer. While they may still be talking, wait.
        if not final:
            return result(THINKING, "rules")
        return result(ECHOLALIA, "refusal", wants_out)
    if final and not rubric_hits(card, text):
        meta = talk_about_task(text)
        if meta == "help":
            return result(HELP_REQUEST, "rules")
        if meta == "repeat":
            return result(THINKING, "repeat", "repeat")
        if meta == "ack":
            return result(THINKING, "ack")
    # "Plants need sunlight to..." then a long pause: hold the turn open once (8 s at most).
    if final and not grace and ends_dangling(text):
        return result(THINKING, "dangling")
    if echo_overlap(card, text) >= ECHO_THRESHOLD and not adds_new_idea(card, text):
        if is_stumbling_start(card, text):
            return result(THINKING, "stumble")
        # Mid-turn, repeating the question is often the start of an answer ("Plants need
        # sunlight... to make food"): wait. Echo is decided only once the child has finished.
        if not final:
            return result(THINKING, "echo_pending")
        return result(ECHOLALIA, "question_repeat", "choices")
    if is_fragment(card, text):
        return result(THINKING, "stumble")
    if is_open(card):
        # Echo, help and refusals were handled above; drift is still decided by the rules.
        if verbatim_echo(card, text):   # reciting the story: decided once finished, as above
            return result(ECHOLALIA, "question_repeat", "choices") if final \
                else result(THINKING, "echo_pending")
        if looks_like_drift(card, text):
            return result(OFF_TOPIC_DRIFT, "rules")
        if open_answer_ready(card, text):
            return result(ANSWER_REACHED, "open")
        # Too short to be the answer yet: one more patience window ("dangling" is what the
        # learner machine grants it for), then keep what was said.
        if final and not grace:
            return result(THINKING, "dangling")
        return result(ANSWER_REACHED if final else THINKING, "open" if final else "open_short")
    if rubric_hits(card, text) and adds_new_idea(card, text):
        return result(ANSWER_REACHED, "rubric")
    if judge:
        verdict = judge(card, text)
        if verdict in {THINKING, OFF_TOPIC_DRIFT, ANSWER_REACHED}:
            return result(verdict, "model")
    if looks_like_drift(card, text):
        return result(OFF_TOPIC_DRIFT, "rules")
    return result(ANSWER_REACHED if final else THINKING, "rules")
