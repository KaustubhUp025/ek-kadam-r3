"""Rules-only personal-data scrubber for homework text, run before a sheet is stored.

A worksheet's header often carries the child's name, roll number, school, teacher, and
sometimes a parent's phone number or email. Without a model we cannot tell a name from any
other word, so we remove what a page *labels* as personal ("Name: ...", "नाम: ...") and
anything shaped like a phone number or an email address. The questions themselves stay.
"""
from __future__ import annotations

import re

HIDDEN = "[hidden]"

# A label, an optional separator, then the value up to the end of the line (or the next
# label on the same line, as in "Name: Asha   Roll no: 12").
_LABELS = (
    r"name|student(?:'s)?\s+name|child(?:'s)?\s+name|roll\s*(?:no|number|num)\.?|"
    r"admission\s*(?:no|number)\.?|school(?:\s+name)?|class\s+teacher|teacher(?:'s)?\s+name|"
    r"father(?:'s)?\s+name|mother(?:'s)?\s+name|parent(?:'s)?\s+name|guardian|"
    r"phone|mobile|contact|address|"
    r"नाम|छात्र\s*का\s*नाम|विद्यार्थी\s*का\s*नाम|रोल\s*(?:नं\.?|नंबर|संख्या)|अनुक्रमांक|"
    r"विद्यालय(?:\s*का\s*नाम)?|स्कूल(?:\s*का\s*नाम)?|कक्षा\s*अध्यापक|अध्यापक\s*का\s*नाम|"
    r"पिता\s*का\s*नाम|माता\s*का\s*नाम|अभिभावक|फ़ोन|फोन|मोबाइल|पता"
)
_LABELLED = re.compile(
    rf"(?im)(?<![\wऀ-ॿ])({_LABELS})(\s*[:：\-–]\s*|\s*_{{2,}}\s*)"
    rf"((?:(?!\s{{2,}}|\s*(?:{_LABELS})\s*[:：]).)+)")
_EMAIL = re.compile(r"[\w.+-]{1,64}@[\w-]{1,63}(?:\.[\w-]{1,63})+")
# Indian mobiles (+91, 0 or bare; spaces or dashes inside) and landlines with an STD code.
_PHONE = re.compile(r"(?<!\d)(?:\+?91[\s-]?|0)?[6-9]\d(?:[\s-]?\d){8}(?!\d)"
                    r"|(?<!\d)0\d{2,4}[\s-]\d{6,8}(?!\d)")


# A numbered question ("1.", "Q2", "प्रश्न 3") is never scrubbed for labels: "1. Name: three
# animals" is homework. Every other line is, wherever it sits on the page.
_NUMBERED = re.compile(r"(?i)^\s*(?:\(?\d{1,2}[.)]|q\s*\d|question\s*\d|प्रश्न\s*\d)")


def _header_fields(line: str) -> str:
    return _LABELLED.sub(lambda m: m.group(1) + m.group(2) + HIDDEN
                         if m.group(3).strip(" _.") else m.group(0), line)


def redact(text: str) -> tuple[str, bool]:
    """(text with labelled personal fields, emails and phone numbers replaced, changed?).
    Labelled fields are scrubbed on every line except a numbered question, so
    "1. Name: three animals that live in water" stays whole."""
    if not text:
        return text, False
    out = "\n".join(line if _NUMBERED.match(line) else _header_fields(line)
                    for line in text.split("\n"))
    out = _EMAIL.sub(HIDDEN, out)
    out = _PHONE.sub(HIDDEN, out)
    return out, out != text


def only_personal(line: str) -> bool:
    """True for a line that held nothing but labelled personal fields (now hidden)."""
    if HIDDEN not in line:
        return False
    rest = _LABELLED.sub(" ", line).replace(HIDDEN, " ")
    return not re.search(r"[^\W\d_]{2,}", rest)


# ---------- A learner's own typed or spoken words ----------
# People name themselves and others here without a label ("my name is Asha", "Ravi sir said").
# This is kept apart from redact(): on a page, "My name is Rahul" is often the passage itself.
# Only phrases that introduce a real person near the learner count, so "Who was Mr Nehru?" stays.
# Every repeat is bounded.
_CAP = r"[A-Z][\w'’.]{0,30}"
_WORD = r"[^\W\d_][\w'’ऀ-ॿ]{1,30}"
_HI = r"[ऀ-ॿ]{2,30}"
# Everyday words that follow these phrases without being a name. Learners often type in lowercase.
_NOT_NAME = (r"(?!(?i:not|the|a|an|in|on|of|and|or|but|so|is|was|are|written|missing|wrong|spelled|called|"
             r"to|for|from|with|it|this|that|i|you|we|he|she|they|what|why|how|who|when|where|which|can|"
             r"could|please|explain|also|always|often|just|never|then|dear|yes|no|ok|okay|thanks|thank|hello|hi|"
             r"sorry|good|morning|afternoon|evening|respected|my|our|your|his|her|word|teacher|does|did|do|"
             r"home|school|college|night|"
             r"kya|nahi|hai|aur|main|mujhe|क्या|नहीं|है|हैं|और|में|का|की|के|से|को|ने)"
             r"(?![\wऀ-ॿ]))")   # \b does not end a Devanagari word
# A short list for capitalised words, so real names such as "Good Shepherd" or "Our Lady" still count.
_NOT_CAP = (r"(?!(?i:not|the|a|an|in|on|of|and|or|but|so|is|was|are|to|for|from|with|it|this|that|i|you|we|he|she|"
            r"they|what|why|how|who|when|where|which|can|could|please|also|just|then|yes|no|ok|okay)(?![\wऀ-ॿ]))")
_SAYS = r"(?=\s(?i:says|said|told|tells|asked|asks|thinks|explained|ne|bola|boli)\b)"
_NEAR = (r"friend|best\ friend|brother|sister|cousin|classmate|teacher|tutor|uncle|aunt|aunty|father|"
         r"mother|dad|mom|papa|mummy|principal")
_NEAR_HI = r"दोस्त|सहेली|भाई|बहन|दीदी|भैया|टीचर|अध्यापक|अध्यापिका|चाचा|मामा|पिता|माँ|पापा|मम्मी"
_OWN = [re.compile(p) for p in (
    # my name is asha verma · mera naam asha hai · मेरा नाम आशा वर्मा है
    rf"(?P<keep>\b(?i:my\ name\ is|my\ name's|name\ is|mera\ naam|mera\ nam)\s{{1,3}}){_NOT_NAME}{_WORD}(?:\s(?:{_NOT_CAP}{_CAP}|{_NOT_NAME}{_WORD})){{0,3}}",
    rf"(?P<keep>(?:मेरा|उसका|इसका)\s{{1,3}}नाम\s{{1,3}}){_NOT_NAME}{_HI}(?:\s(?!है|हैं|था|थी|और){_HI}){{0,2}}(?=\s(?:है|हैं|था|थी))",
    # I am Asha from class 10 · this is Asha Verma from ...
    rf"(?P<keep>\b(?i:i\ am|i'm|this\ is)\s{{1,3}}){_CAP}(?:\s{_CAP}){{0,2}}(?=,?\s(?:from|of|in)\s(?i:class|grade|std|section|school)\b)",
    rf"(?P<keep>\b(?i:i\ am|i'm|this\ is)\s{{1,3}}){_NOT_NAME}{_WORD}(?:\s{_NOT_NAME}{_WORD})?(?=\s(?i:from|of)\s(?i:class|grade|std|school)\b)",
    # my friend Riya · my teacher Mrs Gupta · मेरी दोस्त रिया ने
    rf"(?P<keep>\b(?i:my)\s(?i:{_NEAR}),?\s{{1,3}}){_CAP}(?:\s{_CAP}){{0,2}}",
    rf"(?P<keep>\b(?i:my)\s(?i:{_NEAR}),?\s{{1,3}}){_NOT_NAME}{_WORD}(?:\s{_NOT_NAME}{_WORD})?{_SAYS}",
    rf"(?P<keep>(?:मेरी|मेरा|मेरे|हमारी|हमारे)\s{{1,3}}(?:{_NEAR_HI})\s{{1,3}}){_NOT_NAME}{_HI}(?=\sने(?:\s|$))",
    # Ravi sir said · Gupta ma'am · Sunita madam (not "Dear Sir", "Yes sir")
    rf"(?P<keep>)\b(?!(?:Dear|Yes|No|Ok|Okay|Thank|Thanks|Hello|Hi|Sorry|Please|Respected|Good|Morning|The|My|Our|But|And|So|You|Is|Was|Why|What|How|When|Did|Does)\b){_CAP}(?=\s(?:sir|ma'am|ma’am|maam|mam|madam)\b)",
    rf"(?P<keep>)\b{_NOT_NAME}{_WORD}(?=\s(?i:sir|ma'am|ma’am|maam|mam|madam)\s(?i:says|said|told|asked|explained|ne)\b)",
    # रवि सर ने कहा · गुप्ता मैडम बोलीं (not "मेरे सर ने")
    rf"(?P<keep>)(?<![ऀ-ॿ])(?!(?:मेरे|मेरी|हमारे|हमारी|आपके|आपकी|उनके|उनकी|इनके|उन|इन|ये|वो|सब|हमें|हम)(?![ऀ-ॿ])){_HI}(?=\s(?:सर|मैडम|मैम)(?:\sजी)?\s(?:ने|बोले|बोलीं|बोली|कहते|कहती|कहा|बताया|बोलते)(?![ऀ-ॿ]))",
    # I study at DPS Rohini · Good Shepherd School · Our Lady of Fatima School · I live in Sector 9 Rohini
    rf"(?P<keep>\b(?i:i\ study|i\ read|i\ live|we\ live|my\ school\ is|my\ house\ is)\s(?:(?:in|at|on|near)\s)?){_NOT_CAP}{_CAP}(?:\s(?:{_CAP}|of(?=\s[A-Z])|\d{{1,5}})){{0,4}}",
    rf"(?P<keep>\b(?i:i\ study|i\ read|my\ school\ is)\s(?:(?i:in|at)\s)?){_NOT_NAME}{_WORD}(?:\s{_WORD}){{0,3}}?(?=\s(?i:school|college|academy|vidyalaya)\b)",
    # an Aadhaar-shaped number
    r"(?P<keep>)(?<!\d)\d{4}[\s-]{0,3}\d{4}[\s-]{0,3}\d{4}(?!\d)",
)]


def redact_own_words(text: str) -> tuple[str, bool]:
    """redact(), and also names the learner introduces without a label. For text a learner typed or
    said that is about to leave the server. It cannot know a bare name ("Riya told me")."""
    out, _ = redact(text)
    for pattern in _OWN:
        out = pattern.sub(lambda m: m.group("keep") + HIDDEN, out)
    return out, out != text


def redact_deep(value):
    """(value with every string inside it redacted, changed?) for a card's nested fields."""
    if isinstance(value, str):
        return redact(value)
    if isinstance(value, list):
        pairs = [redact_deep(v) for v in value]
        return [v for v, _ in pairs], any(c for _, c in pairs)
    if isinstance(value, dict):
        pairs = {k: redact_deep(v) for k, v in value.items()}
        return {k: v for k, (v, _) in pairs.items()}, any(c for _, c in pairs.values())
    return value, False
