# Ek Kadam (one step)

**An ASD-engineered cognitive workspace for dense study and homework.**
Ek Kadam takes a page that feels like a wall (a textbook chapter, an RBI circular, a kinematics problem)
and compiles it into one calm step at a time. The learner thinks aloud, in their own words, with Wispr Flow
or by typing. The workspace never gives away the answer.

Built for the Scaler × Wispr Flow hackathon, "India Runs on Voice", theme: Inclusive education.

| | |
|---|---|
| **Live build** | <https://ek-kadam-r3-7vp5fhpezq-el.a.run.app> (Cloud Run, Mumbai). Everything works without a key; the Google AI features need an access code |
| **Quick start: learners 16+** | <https://youtu.be/G57JUT75uIU>: study a page in your own words with Wispr Flow |
| **Quick start: parents and teachers** | <https://youtu.be/_IF8kwPn-oE>: set up tonight's homework with Wispr Flow |
| **Pitch** | <https://youtu.be/V_sK3iH2MAA> |
| **Narrated tour** | `/judge` on the live build or on your own copy: a simulated child, every verdict from the real rules engine |
| **Round 2 demo video** | <https://youtu.be/8KCxfsvC1L4> (2 min 54 s; the earlier build) |
| **Finale deck** | [`docs/Ek-Kadam-Finale.pptx`](docs/Ek-Kadam-Finale.pptx) (PowerPoint, with speaker notes) and [`docs/Ek-Kadam-Finale.pdf`](docs/Ek-Kadam-Finale.pdf) |
| **Earlier pitch deck** | [`docs/Ek-Kadam-pitch-deck.pdf`](docs/Ek-Kadam-pitch-deck.pdf) |
| **Run it yourself** | `UI=react docker compose up --build`, then <http://localhost:8080> (no keys needed) |

> The diagrams below are drawn by GitHub from the text in this file. Hover over one to zoom, pan or open it full screen.

## The idea

Most study tools hand over the answer, which defeats the point. A dense page has a second problem for many
autistic learners: everything arrives at once. Ek Kadam works as a **cognitive workspace**. It compiles the
page into a few small steps, shows one at a time, and keeps the learner's own words at the centre. When they
are stuck it gives **one more small step**, never the answer.

It is built around how some autistic learners work: no timers, no red "wrong" marks, nothing that moves by
itself, one question at a time, long pauses allowed, and a quiet break always one tap away.

```mermaid
flowchart LR
    A["A dense page<br/>text, photo or PDF"] --> B["Compile<br/>Gemini reads it, rules check it"]
    B --> C["One small step<br/>on screen at a time"]
    C --> D["The learner thinks aloud<br/>Wispr Flow or typing"]
    D --> E{"Stuck?"}
    E -- "yes" --> F["One more rung of help<br/>never the answer"]
    F --> D
    E -- "no" --> G["Their own words,<br/>kept and stitched"]
    G --> H["Session sheet or draft<br/>and the notebook"]
    D -. "too loud, need a break" .-> Q["Quiet break<br/>one tap away"]
    Q -.-> C
```

## What the workspace does

**Two tracks, chosen by who is learning**

```mermaid
flowchart TB
    S(["Who is learning?"]) --> U["Under 16"]
    S --> O["16 and over"]
    subgraph Child["Under 16: a parent sets it up"]
        U --> U1["Parent adds the homework<br/>and approves every card"]
        U1 --> U2["Child answers one card at a time<br/>the app's own speech service, never Wispr Flow"]
        U2 --> U3["Three hint rungs, picture choices"]
        U3 --> U4["Session sheet for the parent"]
    end
    subgraph Adult["16 and over: the learner's own workspace"]
        O --> O1["Learner pastes a page<br/>or uploads a photo or PDF"]
        O1 --> O2["Compiled into 3 to 4 links<br/>the ideas in the page"]
        O2 --> O3["Answer each link aloud with Wispr Flow<br/>clues, doubt box, starters"]
        O3 --> O4["Your draft: their own words<br/>stitched across the links"]
    end
```

| | Under 16 | 16 and over |
|---|---|---|
| Who sets it up | A parent adds the homework and approves every card | The learner pastes a page, or uploads a photo or PDF |
| What the learner sees | Only approved cards, fixed replies, and their own words | Their own sheet: 3-4 "links" (ideas) compiled from the page |
| Voice | The app's own speech service, never Wispr Flow | Wispr Flow, the browser's speech service, or the app's own |
| Help | Three hint rungs: highlight the key words, a similar everyday example, two choices | Clues, a "stuck on a word" doubt box, a starter for each answer |
| Result | A session sheet for the parent | "Your draft": the learner's own words, stitched across links |

**Across both**

- **Help, never the answer.** Asking "just tell me" gives the next rung, not the answer. A leak guard
  rejects any model output that contains an answer key.
- **A turn is never ended by a pause.** Thinking, fillers, repeating the question (echo), drifting
  off topic and asking for help are told apart by plain rules, not by a chatbot.
- **A calm response to distress.** "I need the toilet", "it is too loud", "I give up" get a quiet card:
  take a break, stop for today, or keep going. Nothing is filed as an answer.
  If a **16+** learner writes self-harm words, the card shows Tele-MANAS (14416, free, 24x7).
  If an **under-16** child does, the app opens the quiet break screen with "Tell a grown-up you
  trust right now", and no phone number. The text is not stored.
- **Family accounts.** A family code plus a 6-digit PIN, or Google sign-in. Sheets live on the server,
  and a parent can delete a session. A teacher link gives read-only progress.
- **Notebook.** Finished sheets, a revisit list and "words I cleared".
- **Voice commands for 16+ with Wispr Flow.** Say "give me a clue", "read that again", "save partial" or
  "next link"; each asks for a tap to confirm where it changes anything, and a full answer sentence that
  merely contains one of those words does nothing. One switch (`VOICE_COMMANDS_ON` in
  `web/frontend/src/study/voiceCommands.ts`) turns them off.
- **Idea chips and two-part questions.** After an answer the app shows which ideas were reached, partly
  reached or different, without giving the answer; a parent is told when one card asks two things.
- **Hindi and English.** The whole interface, with everyday Hindi rather than formal words.
- **Works offline.** A service worker keeps the samples and the learner's page usable; the app says
  plainly what needs the network.
- **Accessibility.** React Aria, 48 px touch targets for under-16 and 44 px otherwise, a 500 ms
  tap shield against motor double-taps, WCAG AA contrast, two themes (warm paper, calm slate).

### The help ladder (under 16)

```mermaid
flowchart LR
    Q["The question"] --> R1["Rung 1<br/>highlight the key words"]
    R1 --> R2["Rung 2<br/>a similar everyday example"]
    R2 --> R3["Rung 3<br/>two choices to pick from"]
    R1 -. "an answer at any rung" .-> A["Answer captured<br/>in the child's own words"]
    R2 -.-> A
    R3 -.-> A
```

"Answer bata do" (tell me the answer) only ever moves one rung down this ladder.

## Quick start (no keys, no model downloads)

```bash
UI=react docker compose up --build
```

Open <http://localhost:8080> in Chrome. Without `UI=react` you get the earlier plain-HTML
interface, which is kept as a fallback.

Then try:

1. `/judge`: press **Play the narrated tour** (under two minutes, with sound).
2. On `/`, load a sample, choose who will speak and start a session. Say or type "answer bata do":
   you get a hint, never the answer.
3. Sign in with a family code, paste a paragraph on the 16+ side, and see it compiled into links
   (needs the AI service; without it a rules fallback makes the links).

## How a turn is decided

Every turn goes through plain rules, not a chatbot, so the same words always get the same response.

```mermaid
stateDiagram-v2
    direction LR
    [*] --> Listening
    Listening --> Distress: too loud, I give up, self-harm words
    Listening --> Help: asks for the answer
    Listening --> Echo: repeats the question or a known phrase
    Listening --> Drift: talk unrelated to the card
    Listening --> Thinking: silence or fillers
    Listening --> Captured: an attempt, right or not
    Distress --> QuietCard: break, stop or keep going
    Help --> NextRung: one more rung of hints
    Echo --> Pictures: picture choices, or a break
    Drift --> Pointer: a quiet pointer back
    Thinking --> Listening: nothing changes
    NextRung --> Listening
    Pictures --> Listening
    Pointer --> Listening
    QuietCard --> Listening
    Captured --> [*]
```

| State | When | What the learner sees |
|---|---|---|
| Help request | asks for the answer | one more rung of hints |
| Echo | repeats the question or a known phrase | picture choices, or a break |
| Answer reached | an attempt is made, right or not | "Answer captured" |
| Off-topic drift | talk unrelated to the card | a quiet pointer back to the question |
| Thinking | silence or fillers | nothing changes |

A bare "stop", "nahi" or "I am tired" is never kept as an answer: it opens pictures or a break.

## Who speaks: two modes

[Wispr Flow's terms](https://wisprflow.ai/terms-of-service) require users outside the US to be at
least 16, so the app asks who is speaking. Under 16, Wispr Flow is for grown-ups only (reading the
school diary) and is hidden on the learner screen. At 16+ (or with permission, after a ticked
confirmation) the learner can answer with Wispr Flow. In Wispr answer mode press Ctrl + Win + Space
to start and again to finish. On Android, tap the Wispr bubble.

```mermaid
flowchart LR
    W(["Who is speaking?"]) --> K["A child under 16"]
    W --> G["16+, or a grown-up<br/>after a ticked confirmation"]
    K --> K1["The app's own speech service<br/>audio not saved"]
    K --> K2["Wispr Flow hidden<br/>on the learner screen"]
    G --> G1["Wispr Flow<br/>Ctrl + Win + Space, or the Android bubble"]
    G --> G2["The browser's speech service<br/>or typing"]
```

## Architecture

```mermaid
flowchart TB
    B["Browser<br/>React + TypeScript + React Aria, built by Vite<br/>Wispr Flow types into the page"] --> W["web/: FastAPI on Cloud Run<br/>rules engine, cards, sheets, accounts, safety"]
    W --> F[("Firestore<br/>family accounts and sheets")]
    W --> G["Vertex AI Gemini<br/>page reading, 16+ links, smart check,<br/>doubts, voice clips"]
    W -. "optional, off unless BRAIN_URL is set" .-> R["brain/: GPU service<br/>faster-whisper large-v3-turbo<br/>+ Qwen 2.5 VL"]
    W --> L["Leak guard on AI output<br/>PII scrub on stored text"]
```

For local runs `ACCOUNTS=memory` replaces Firestore.

| Path | What is in it |
|---|---|
| `web/app/` | FastAPI app: `engine.py` (turn rules), `distress.py`, `link_ai.py`, `sheets.py`, `accounts.py`, `store.py`, `leak_guard.py`, `pii.py` |
| `web/frontend/` | The React frontend; the learner's state machine is in `src/learner/machine.ts` |
| `web/static/` | The earlier plain-HTML interface, audio clips, fonts, icons, the service worker |
| `web/samples/` | Sample decks (EVS, Maths, NIOS) |
| `brain/` | The optional speech and vision service |
| `deploy/` | Cloud Build and Cloud Run scripts |
| `tests/` | `unit/` (pytest), `e2e/` (Playwright agents), `eval/` |
| `DESIGN.md` | The design system, "Kagaz & Slate" |

## Configuration

Every variable is optional; the app starts without a `.env` (see `.env.example`).

| Variable | What it does |
|---|---|
| `UI` | `react` serves the React frontend. Unset serves the plain-HTML fallback |
| `ACCESS_CODE` | Required before any AI use, so a visitor cannot spend your quota |
| `GCP_PROJECT` | Turns on Gemini through Vertex AI (page reading, 16+ links, doubts) |
| `ACCOUNTS` | `firestore` for real accounts; `memory` for local runs |
| `GOOGLE_CLIENT_ID`, `GOOGLE_ID_PEPPER` | "Continue with Google" |
| `BRAIN_URL`, `BRAIN_ENABLED` | Your own deployment of `brain/` for speech to text |
| `RATE_PER_MINUTE`, `DAILY_AI_CALLS`, `COMPILE_BUDGET` | Request and spend limits |
| `TRUST_PROXY` | `1` only behind a proxy that sets `X-Forwarded-For` (Cloud Run) |

## Deploy your own

You need a Google Cloud project; AI features cost money while used.

```bash
PROJECT=my-project ./deploy/deploy_r3.sh build-brain   # optional GPU speech service
PROJECT=my-project ./deploy/deploy_r3.sh brain
PROJECT=my-project ACCESS_CODE=choose-a-code ./deploy/deploy_r3.sh web
PROJECT=my-project ./deploy/deploy_r4.sh build && PROJECT=my-project ./deploy/deploy_r4.sh tag   # React build, no traffic
```

`deploy_r4.sh tag` deploys the React build as a tagged revision with no traffic. Send traffic to it
only after you have checked it on the tag URL:
`gcloud run services update-traffic ek-kadam-r3 --to-revisions <revision>=100`.

## Tests

```bash
pip install -r web/requirements.txt pytest && pytest tests/unit        # backend
cd web/frontend && npm ci && npm test && npm run typecheck && npm run lint && npm run check:contract
```

Browser agents (they launch system Chrome) run against a local server:

```bash
cd web && UI=react ACCOUNTS=memory python -m uvicorn app.main:app --port 8093
node tests/e2e/consent_agent.mjs --url http://127.0.0.1:8093     # also slice5, account, i18n
```

At the last release: backend and frontend suites green, consent 14/14, slice5 34/34, account 41/41, i18n 16/16, and a
manual pass on a Pixel 8 and on Windows Chrome with the AI on, including the 16-17 consent gates. The Firestore tests need the Firestore
emulator and fail without it.

## What we have and have not tested

- Tested end to end by the builder, on Windows Chrome and an Android phone: both tracks, distress
  responses, Hindi and English, stop and resume, doubts, and the draft. One autistic adult has
  used an earlier build to finish one assignment. One user and one assignment is a start, not evidence.
- Real Wispr Flow on Windows was recorded in the Round 2 demo. The voices in that video are
  synthetic (Gemini TTS) played into the microphone, so Wispr's transcription is real.
- **Not yet:** a supervised session with an autistic child. Real speech recognition (Wispr Flow and the
  browser's) and the 16+ voice commands were only tested by the builder in short sessions, and a camera photo
  upload was not part of the last manual pass. Nothing about learning outcomes has been measured.
- Tested with computer-generated voices, not children. Photo reading was tried on a few web images:
  a tilted exam paper was reported unreadable. Always compare the "What the AI read" box with the page.

## Privacy and safety

- In under-16 mode the child's audio goes to this app's own speech service and is not saved by our
  code. Wispr Flow and the browser's speech service send audio to their makers. A parent should agree
  before any child uses voice.
- Photos, PDFs and pasted 16+ pages go to Google's AI only where the family agreed: 18+, or 16-17 with the
  guardian's agreement to the text that names it. Otherwise the app uses plain rules and asks for text.
  Photos are read briefly by Google's AI (possibly outside India). Distress and self-harm text is not stored.
- This is a prototype. It has no verifiable parental consent step, which India's DPDP Act will
  require before a real launch.
- The session sheet records how a learner worked. It is not an assessment or a diagnosis.
- Do not treat the distress card as crisis support. If someone is unsafe, contact a trusted adult or
  Tele-MANAS (14416).

## Credits

- Fonts: Fraunces, Lexend, Noto Sans Devanagari and Noto Serif Devanagari, SIL Open Font License,
  self-hosted and subset (`web/static/assets/fonts/README.txt`).
- Design system "Kagaz & Slate" in `DESIGN.md`; audited with [Hallmark](https://github.com/Nutlope/hallmark) (MIT).
- Icons and picture cards are drawn for this project in SVG.
- Voice clips were made once with Gemini TTS and committed in `web/static/audio/`; the running app
  calls no voice service to play them.

## Licence

Ek Kadam is **source-available, not open source**, under the [PolyForm Strict License 1.0.0](LICENSE).

- You may read the code and run it for noncommercial purposes: evaluation (for example by hackathon judges),
  personal study and testing, teaching, and use by schools, charities and research bodies.
- You may **not** copy it into another project, change it, publish or redistribute it (modified or not), or use
  it commercially, without the author's written permission.
- Third-party parts keep their own licences: the fonts are under the SIL Open Font License, and the
  dependencies under theirs.

To ask for permission, open an issue on this repository.
