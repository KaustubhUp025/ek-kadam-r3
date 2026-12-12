---
name: Ek Kadam
description: Kagaz & Slate. Warm notebook paper, one pine action colour, labelled steps, and nothing that moves by itself.
colors:
  bg: "#f8f6f1"
  surface: "#ffffff"
  sunk: "#efece4"
  ink: "#1c2421"
  ink-soft: "#525c57"
  line: "#dfdbd0"
  line-strong: "#8a877d"
  action: "#1f5c4d"
  action-soft: "#e4eeea"
  done-bg: "#e7f2ec"
  done-ink: "#256147"
  now-bg: "#fbf3e4"
  now-ink: "#7a4a10"
  now-line: "#ad7a26"
  margin: "#cfae7a"
typography:
  display-adult: { fontFamily: "Fraunces / Noto Serif Devanagari", fontWeight: 560, lineHeight: 1.1 }
  display-learner: { fontFamily: "Lexend / Noto Sans Devanagari", fontWeight: 600 }
  body: { fontFamily: "Lexend / Noto Sans Devanagari", fontSize: "1.0625rem", fontWeight: 400, lineHeight: 1.6 }
rounded: { s: "10px", m: "14px", l: "18px", pill: "999px" }
spacing: { 1: "4px", 2: "8px", 3: "12px", 4: "16px", 5: "24px", 6: "32px", 7: "48px", 8: "72px" }
---

# Ek Kadam design system: "Kagaz & Slate"

Ek Kadam ("one step") is a voice homework helper for autistic learners of any age. The
look is that of an Indian school notebook (*kagaz*, paper): warm paper, pine ink, an ochre
"now" and a thin margin line. It was chosen over a cooler "Neel & Linen" direction in a
mock-off reviewed by Gemini.

No autistic person has reviewed this design yet. Values live in `web/static/tokens.css`.

## Overview

There are two registers that share one palette:

- **Adult pages** (parent setup, session sheet, educator view, judge page) are editorial and
  calm. They use serif headings, Lexend text, a trust line under the app bar and the margin
  line as the signature.
- **The learner screen** is plain. It has one family (Lexend), one big action, a warm index
  card, no margin line and nothing decorative. Independent mode (16+) keeps the same layout
  with grown-up wording and slightly smaller type.

There is one question at a time. A step's state is shown by colour **and** a word
("Done", or the "Step 2 of 5" line beside it).

## What the design rests on

| Rule | Source | Strength |
|---|---|---|
| No textured backgrounds, moving images or decoration; icons with words; display choices | [Raymaker et al. 2019](https://doi.org/10.1089/aut.2018.0020), co-designed with autistic adults | Strongest web evidence found; one site, US adults |
| User control of movement; nothing flashing or moving unexpectedly; no time limits | [W3C, Making Content Usable](https://www.w3.org/TR/coga-usable/) | Expert consensus |
| Plain, literal wording | Kalandadze et al. 2018 meta-analysis (figurative language is harder for many autistic people) | Moderate; read as a summary |
| Very saturated colour avoided | [Jiang and Liu 2025](https://doi.org/10.1007/s10803-025-07100-7), eye tracking, 34 children aged 6 to 16 | Small, not replicated |
| Busy pages avoided | [Eye-tracking study](https://doi.org/10.1007/s10209-020-00708-9), 19 autistic adults | Small |

We found no evidence that realistic 3D scenery or water calms autistic people on a screen, so
the app has none.

## Colors

| Role | Tokens | Use |
|---|---|---|
| Paper and surfaces | `bg`, `surface`, `sunk`, `line`, `line-strong` | Structure; `line-strong` for control borders (3:1) |
| Text | `ink`, `ink-soft` | AA contrast or better on every surface (`tools/contrast_check.py`, 23 pairs) |
| Action | `action`, `action-deep`, `action-soft` | Buttons, links and the listening state; one action colour only |
| Done | `done-bg`, `done-ink` | Finished steps, always with a word |
| Now | `now-bg`, `now-ink`, `now-line` | The current step and highlighted words in a clue |
| Signature | `margin` | The notebook margin line on adult surfaces; sand, not red |
| Caution | `caution-ink` | Parent-only delete actions; never on the learner screen |

There is no red "wrong" state: an answer is never marked.

## Typography

- **Adult headings:** Fraunces (SOFT 50, weight 560), with Noto Serif Devanagari for Hindi
  mapped into the same family through `unicode-range`.
- **Everything else, and all of the learner screen:** Lexend, with Noto Sans Devanagari for
  Hindi. Lexend's reading benefit is not proven; it is on trial.
- Body text is 17px with a line height of 1.6, and Hindi gets more line height. Labels are
  sentence case and never tracked capitals. Numbers in tiles and tables use tabular figures.
- All fonts are self-hosted and subset; licences are in `web/static/assets/fonts/README.txt`.

## Layout

- Widths: `--page-narrow` (920px) for setup, the learner screen and the sheet;
  `--page-wide` (1160px) for the judge page. Pages never scroll sideways.
- Adult pages share an **app bar** (brand, status, language, Settings), and the parent page
  adds a **trust line** with three promises.
- The **parent page** runs in three steps on a hairline rail: add homework, check cards,
  start together. A sticky start bar holds the one big action. Consent (after the first
  visit) and the family account live in a **Settings sheet**.
- The **learner screen** keeps every control in the same place from question to question.

## Components

| Component | Where | Rule |
|---|---|---|
| App bar + trust line | Adult pages | Brand left; language and Settings right; three plain promises |
| Step rail (`.journey`, `#flowRail`) | Parent, judge | A hairline under each step, number + name + state word; no boxes |
| Card preview (`.card-item`) | Parent step 2 | Question, picture choices as chips, checks until approved; fields inside "Edit card"; an Approved switch |
| Settings sheet (`#settings`) | Parent | Side sheet with a scrim; Esc closes; consent and family account |
| Question card | Learner | Warm index card; "Read to me" / "Read aloud"; one "Need a clue? (1 of 3)" button |
| Clue line (`#clueSteps`) | Learner | "Clue 1 · Clue 2 · Clue 3" as text, current one underlined |
| Listening state (`#done`) | Learner | Light pine fill, 2px pine border: "I'm done / Listening… tap when you finish" |
| Picture choices | Learner | Big tiles; while listening they recede into a quiet tray; rows on phones |
| Summary tiles (`.tiles`) | Sheet | Answered, On their own, With a clue |
| Stacked tables | Sheet, educator | On phones each row becomes a label–value card |
| Proof strip (`.proof`) | Judge | Four built-in facts, each true of the code |
| Button tiers | Everywhere | `primary` (one per view), `tint`, `quiet`, `caution` (parent only); 44px, 48px on the learner screen |

## Motion

Nothing moves by itself. Only these may move, and each only after something happens:

1. the "Now" outline when a step changes (150–250ms ease-out);
2. the decision list lighting in order after a press (judge page);
3. the voice bar while someone speaks.

Freeze motion (remembered across reloads) and the system's reduced-motion setting stop all
of it.

## Content

- Plain, literal words. Name the action on the control.
- Address the learner as "you" (आप in Hindi) and call them "the learner" or विद्यार्थी to
  adults, never "child" when the learner may be 16+.
- Never praise or grade an answer. Claim only what is true of the code: the judge page's
  proof strip and the trust line describe how the code works, nothing more.
- Wispr Flow is named only where it is used. On Android the instructions say "tap the Wispr
  bubble", not a keyboard shortcut.

## Do's and Don'ts

Do:
- use tokens;
- keep one standout action per view;
- test at 1366x768 and 400px, in English and Hindi;
- keep words next to icons;
- keep every element id the e2e agents use.

Don't:
- add scenery, textures or ambient animation, or the margin line on the learner screen;
- load anything from another site;
- use red for an answer;
- add streaks, scores or timers;
- use tracked uppercase labels.

## Governance

A new component or token must be reusable, carry no business logic and follow the motion
rule. Change `tokens.css` and this file together. Design reviews are recorded in
the private project notes. A Hallmark audit (v2.0.0, audit only) was run on the screens.
