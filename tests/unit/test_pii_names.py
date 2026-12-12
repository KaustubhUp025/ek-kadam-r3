"""Gap 2: names a learner introduces without a label, in their own typed words (pii.redact_own_words)."""
from __future__ import annotations

import time

import pytest

from app import pii


@pytest.mark.parametrize("text, hidden", [
    ("my name is asha and I don't get repo rate", ["asha"]),
    ("My name is Asha Verma, what is EMI", ["Asha", "Verma"]),
    ("mera naam rohan hai, repo rate kya hai", ["rohan"]),
    ("मेरा नाम आशा वर्मा है, त्वरण क्या है", ["आशा", "वर्मा"]),
    ("I am Asha Verma from class 11, what is lag", ["Asha", "Verma"]),
    ("my friend Riya says demand means need", ["Riya"]),
    ("my teacher Mrs Gupta said reset date", ["Gupta"]),
    ("Ravi sir said committee, what is that", ["Ravi"]),
    ("Gupta ma'am told us about inflation", ["Gupta"]),
    ("मेरी दोस्त रिया ने कहा वेग मतलब चाल", ["रिया"]),
    ("I study at Delhi Public School Rohini, what is GDP", ["Delhi", "Rohini"]),
    ("my aadhaar is 1234 5678 9012", ["1234", "9012"]),
    ("Name: Asha, what is EMI", ["Asha"]),
    # all lowercase, as learners type
    ("my name is asha verma what is emi", ["asha", "verma"]),
    ("mera naam rohan sharma hai", ["rohan", "sharma"]),
    ("my friend riya says demand is need", ["riya"]),
    ("ravi sir said committee", ["ravi"]),
    ("gupta ma'am told us about inflation", ["gupta"]),
    ("i am asha verma from class 11", ["asha", "verma"]),
    ("i study at delhi public school, what is gdp", ["delhi"]),
    ("my aadhaar is 123456789012", ["123456789012"]),
    ("my aadhaar is 1234  5678  9012", ["5678"]),
    # a middle initial, capitalised names that start with an everyday word, a Hindi "sir"
    ("My name is Asha K. Verma, what is EMI", ["Asha", "Verma"]),
    ("my name is Asha K Verma", ["Asha", "Verma"]),
    ("I study at Good Shepherd School, what is GDP", ["Good", "Shepherd"]),
    ("my school is Our Lady of Fatima School", ["Lady", "Fatima"]),
    ("I study in Home Valley Academy", ["Home", "Valley"]),
    ("रवि सर ने कहा वेग मतलब चाल", ["रवि"]),
    ("गुप्ता मैडम बोलीं त्वरण पढ़ो", ["गुप्ता"]),
])
def test_names_the_learner_introduces_are_hidden(text, hidden):
    out, changed = pii.redact_own_words(text)
    assert changed and pii.HIDDEN in out and not any(name in out for name in hidden)


@pytest.mark.parametrize("text", [
    "What is repo rate?", "Who was Mr Nehru?", "What did Dr. Ambedkar write?", "Dear Sir, what does this mean",
    "Yes sir means what", "What is Newton's second law", "the name is missing in this line",
    "what does my name is not clear mean", "I am Indian, does RBI cover me", "my teacher said use Ohm's law",
    "Sir C.V. Raman effect", "नाम किसे कहते हैं", "इसका नाम क्या है", "मेरा भाई घर से आया मतलब",
    "I read that Banks pay more", "I live in a city, what is urban", "Our mother Earth",
    "my teacher said use this formula", "what does sir mean", "the word sir said here", "my teacher also said demand",
    "i study at night", "i study in a school", "I am weak in class 10 maths", "this is part of section 2",
    "my sister city means what", "what does my school is mean",
    "My name is Asha I don't get it".replace("Asha", "the word"), "मेरे सर ने कहा वेग पढ़ो", "हमारे सर बोले यह ज़रूरी है",
    "I study at a good school", "I study in The School of Life",
])
def test_ordinary_questions_are_left_alone(text):
    assert pii.redact_own_words(text) == (text, False)


def test_a_page_keeps_its_passage():
    """redact() runs on homework pages, where this sentence is the question's own text."""
    assert pii.redact("My name is Rahul. I live in Pune.") == ("My name is Rahul. I live in Pune.", False)


@pytest.mark.parametrize("piece", ["my name is ", "A", "Aa ", "मेरा नाम ", "आ", "1234 ", "my friend Aa ", "my name is Aa K. ", "I study at Aa ", "रवि ", "रवि सर "])
def test_long_input_stays_fast(piece):
    start = time.perf_counter()
    pii.redact_own_words(piece * 4000)
    assert time.perf_counter() - start < 2
