// "/prep", A2 parent prep (r5, Penpot page 10): the uploaded page beside the questions as the learner
// will see them, per-question Approve, and a start bar that stays locked until every question is
// approved. The logic is the r4 parent page (parent.js, journey.js) with every e2e id and copy hook:
// ingest (#file, #ingestStatus, #readBox), #cards, #approveAll, the age choice (#under16, #older,
// #confirmed, #loadNios), consent (#consent, #consentBox, #voiceOff, #deleteAll) and #startSession.
// The start bar sits at the end of the page, not fixed (r4: a fixed bar covers the cards at rest).
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { serverText, subjectLabel, t } from "../i18n";
import { routes, type AiState, type CompileReply, type SampleDeck } from "../lib/api";
import { account, childBrowserSpeechAllowed, saveSettings, settings, store, thirdPartyVoiceAllowed, type Card, type EchoPhrase,
  type Settings } from "../lib/storage";
import { currentSheetId, setCurrentSheet, sheets, sheetWrite, type CardAction } from "../lib/sheets";
import { shortcutName, watchForPaste, wisprHow } from "../lib/wispr";
import { useShell } from "../shell/ShellContext";
import { CardEditor } from "./CardEditor";
import { getPrepSource, glossaryFor } from "../data";
import { Btn, Tag, WisprField } from "../ui/kit";
import { IconEye, IconLock, IconMic } from "../ui/icons";
import { Consent } from "./Consent";

const hasBrowserSpeech = (): boolean => {
  const w = globalThis as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown };
  return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
};

/** Paint the top strip of a photo black on this phone, so the name never leaves it (D33). */
const TOP_STRIP = 0.15;
async function hideTopStrip(file: File): Promise<File | null> {
  if (!file.type.startsWith("image/")) return null;
  let bitmap: ImageBitmap;
  try { bitmap = await createImageBitmap(file); } catch { return null; }
  const scale = Math.min(1, 3000 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const pen = canvas.getContext("2d");
  if (!pen) return null;
  pen.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  pen.fillStyle = "black";
  pen.fillRect(0, 0, canvas.width, Math.ceil(canvas.height * TOP_STRIP));
  bitmap.close?.();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
  return blob ? new File([blob], "homework.jpg", { type: "image/jpeg" }) : null;
}

const readEcho = (text: string): EchoPhrase[] => text.split(/\r?\n/).flatMap((line) => {
  const [phrase, action] = line.split("=").map((x) => x.trim());
  return phrase ? [{ phrase, action: action === "break" ? "break" : "choices" }] : [];
});

const echoText = (phrases: EchoPhrase[]) => phrases.map((p) => (p.action === "break" ? `${p.phrase} = break` : p.phrase)).join("\n");

type Step = "done" | "now" | "next";
type StepId = "add" | "check" | "learner";
type PracticeTab = "worksheet" | "skill";
const PRACTICE_TABS: PracticeTab[] = ["worksheet", "skill"];

export function ParentPage() {
  const { lang } = useShell();
  const [deck, setDeckState] = useState<Card[]>(() => {
    const d = store.get("deck", []);
    return Array.isArray(d) ? (d as Card[]) : [];
  });
  const [edited, setEdited] = useState<Set<number>>(new Set());
  const [ingest, setIngest] = useState("");
  const [read, setRead] = useState<string[]>([]);
  const [sentPhoto, setSentPhoto] = useState("");
  const [dictateReady, setDictateReady] = useState(false);
  const [samples, setSamples] = useState<SampleDeck[]>([]);
  // Step 1 tab. Not saved: every visit opens on Worksheet (the e2e agents and the homework flow start there).
  const [practice, setPractice] = useState<PracticeTab>("worksheet");
  const [ai, setAi] = useState<AiState | "unreachable" | "">("");
  const [aiText, setAiText] = useState("");
  const [needsCode, setNeedsCode] = useState(false);
  const [voiceOwn, setVoiceOwn] = useState(true);
  const [form, setForm] = useState(() => {
    const s = settings();
    // A 16-17 tick from before the text named Google does not cover doubts or the voice: the parent ticks again (user, 11 Dec).
    const agreed1617 = s.agreed1617 === true;
    return { speaker: s.speaker === "older" ? "older" as const : "under16" as const, agreed1617,
      confirmed: s.confirmed && (s.ageBand !== "1617" || agreed1617), wispr: s.wispr,
      browserSpeech: s.browserSpeech, echo: echoText(s.echoPhrases), code: s.code, hideTop: s.hideTop, ageBand: s.ageBand ?? "" };
  });
  const [consentAt, setConsentAt] = useState(settings().consentAt || "");
  const [startStatus, setStartStatus] = useState("");
  const [lastSheet, setLastSheet] = useState(() => (store.get("session", []) as unknown[]).length > 0);
  const [wisprResult, setWisprResult] = useState("");
  // r5: which sample the deck came from, the pre-edit copies for Undo, the add panel and today's note.
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const [source, setSource] = useState<string>(() => String(store.get("deckSource", "")));
  const [originals, setOriginals] = useState<Record<string, Card>>(() => store.get("cardOriginals", {}) as Record<string, Card>);
  const [addOpen, setAddOpen] = useState(() => params.has("add") || !(store.get("deck", []) as Card[]).length);
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState("");
  const [wordStatus, setWordStatus] = useState("");
  // r5 U2 (user, 11 Dec): samples stay on this device; your own page needs a family sign-in and becomes a server sheet.
  const [accountsOn, setAccountsOn] = useState(false);
  const [signedIn, setSignedIn] = useState(() => Boolean(account()));
  const [ownSkipped, setOwnSkipped] = useState<{ q_num: number; reason: string }[]>([]);
  useEffect(() => {
    routes.accounts().then((r) => setAccountsOn(Boolean(r.accounts))).catch(() => {});
    const changed = () => setSignedIn(Boolean(account()));
    window.addEventListener("ek:accountChanged", changed);
    return () => window.removeEventListener("ek:accountChanged", changed);
  }, []);
  const needSignIn = accountsOn && !signedIn;
  /** A card change on the server sheet; the page already shows it, so a failure only says so, calmly. */
  const syncCard = (card: Card, body: CardAction) => {
    if (!card.card_id) return;
    void sheetWrite((id) => sheets.card(id, card.card_id, body)).then((r) => {
      if (r && !r.ok) setStartStatus(t(r.status === 409 ? "r5.sync.locked" : "r5.sync.failed"));
    });
  };
  const text = useRef<HTMLTextAreaElement>(null);
  const wisprTest = useRef<HTMLTextAreaElement>(null);
  const sentCode = useRef(settings().code);
  const statusTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // Fold on finish (user's pick A, 9 Dec): every step is open on load; a step folds into its one-line
  // summary only when the parent finishes it during this visit, and the next step's heading takes focus.
  // Exception (user, 9 Dec): Step 1 loads folded when cards already exist; "Change" reopens it.
  // Polish pass (user, 9 Dec): Step 3 loads folded until Steps 1 and 2 are done, opens itself once they are,
  // and never folds again in the visit (a card edit mid-visit must not hide the controls the parent is using).
  const [, setFolded] = useState<Set<StepId>>(() => new Set<StepId>([
    ...(deck.length ? ["add" as const] : []),
    // Phones only (user, 9 Dec, Neon polish 1): with every card approved, Step 2 loads folded too, so Start is in reach.
    ...(deck.length && deck.every((c) => c.parent_approved === true) && window.matchMedia?.("(max-width: 640px)").matches === true
      ? ["check" as const] : []),
    ...(deck.length && deck.every((c) => c.parent_approved === true) ? [] : ["learner" as const])]));
  const fold = (id: StepId, next: StepId) => {
    setFolded((prev) => new Set(prev).add(id));
    requestAnimationFrame(() => document.getElementById({ add: "addTitle", check: "seeTitle", learner: "learnerTitle" }[next])?.focus());
  };
  const unfold = (id: StepId) => setFolded((prev) => { const n = new Set(prev); n.delete(id); return n; });
  const persist = (cards: Card[]) => {
    store.set("deck", cards);
    setDeckState(cards);
    if (!cards.length || cards.some((c) => c.parent_approved !== true)) unfold("check");
    else unfold("learner");
  };
  const approveDeck = (cards: Card[]) => {
    const wasAll = deck.length > 0 && deck.every((c) => c.parent_approved === true);
    persist(cards);
    if (!wasAll && cards.length > 0 && cards.every((c) => c.parent_approved === true)) fold("check", "learner");
  };
  const keepOriginals = (next: Record<string, Card>) => { store.set("cardOriginals", next); setOriginals(next); };
  const setDeck = (cards: Card[], message: string, from = "") => {
    persist(cards); setEdited(new Set()); setIngest(message);
    store.set("deckSource", from); setSource(from); keepOriginals({});
    setCurrentSheet(""); setOwnSkipped([]);   // a sample (or a new page) starts without a server sheet; compile sets it after
    if (cards.length) { fold("add", "check"); setAddOpen(false); }
  };

  // keepSettings (parent.js): the age choice gates the 16+ boxes; the parent's own fields are saved at once.
  const keep = useCallback((patch: Partial<typeof form>) => {
    setForm((prev) => {
      const next = { ...prev, ...patch };
      if (patch.confirmed !== undefined) next.agreed1617 = patch.confirmed && next.ageBand === "1617";
      if (next.speaker !== "older" || (next.ageBand === "1617" && !next.agreed1617)) next.confirmed = false;
      if (!thirdPartyVoiceAllowed(next)) next.wispr = false;
      const save: Partial<Settings> = { browserSpeech: next.browserSpeech, speaker: next.speaker, confirmed: next.confirmed, agreed1617: next.agreed1617,
        wispr: next.wispr, echoPhrases: readEcho(next.echo), code: next.code, hideTop: next.hideTop, ageBand: next.ageBand };
      saveSettings(save);
      if (patch.ageBand && account()) void sheets.age(patch.ageBand).catch(() => {});
      return next;
    });
  }, []);

  // The 16-17 agreement goes to the family account as it is ticked, and its withdrawal as it is unticked.
  const tickAgreement = (given: boolean) => {
    keep({ confirmed: given });
    if (form.ageBand === "1617" && account()) void sheets.guardian(lang, given).catch(() => {});
  };

  const showStatus = useCallback(async () => {
    clearTimeout(statusTimer.current);
    const words: Record<AiState, string> = { ready: t("parent.aiReady"), waking: t("parent.aiWaking"), locked: t("parent.aiLocked"),
      not_configured: t("parent.aiOff") };
    try {
      const status = await routes.status();
      setAi(status.ai);
      setAiText(words[status.ai]);
      setVoiceOwn(status.hears_with !== "gemini");   // bake-off mode sends speech to Gemini
      if (status.ai === "locked" && settings().code) saveSettings({ codeRejected: true });
      setNeedsCode(Boolean(status.needs_code) || status.ai === "locked");
      if (status.ai === "waking") statusTimer.current = setTimeout(() => void showStatus(), 10000);
    } catch (error) {
      setAi("unreachable");
      setAiText((error as Error)?.message ? serverText((error as Error).message) : t("parent.unreachable"));
      statusTimer.current = setTimeout(() => void showStatus(), 15000);
    }
  }, []);

  useEffect(() => {
    void showStatus();
    routes.samples().then(setSamples).catch(() => {});
    const gone = () => setLastSheet(false);
    window.addEventListener("ek:sessionDeleted", gone);
    // The access code was entered in Settings: take it here, so this page does not save an older one back.
    const codeChanged = () => { sentCode.current = settings().code; setForm((f) => ({ ...f, code: settings().code })); void showStatus(); };
    window.addEventListener("ek:code", codeChanged);
    return () => { clearTimeout(statusTimer.current); window.removeEventListener("ek:sessionDeleted", gone); window.removeEventListener("ek:code", codeChanged); };
  }, [showStatus]);
  useEffect(() => { void showStatus(); }, [lang, showStatus]);

  // The Wispr test box: text arriving at once is Wispr (or a paste); it counts only for a confirmed 16+ speaker.
  useEffect(() => {
    const field = wisprTest.current;
    if (!field) return;
    const watch = watchForPaste(field, () => {
      if (!thirdPartyVoiceAllowed(settings())) { setWisprResult(t("parent.wisprWorksU16")); return; }
      setWisprResult(t("parent.wisprArrived"));
      keep({ wispr: true });
    });
    return () => watch.clear();
  }, [keep]);

  // Can the learner speak? Ours when ready; Chrome's only where the parent has allowed it (parent.js voiceReady).
  const voiceReady = useMemo(() => {
    if (!consentAt) return false;   // no voice of any kind before the parent agrees
    if (ai === "ready" || (thirdPartyVoiceAllowed(form) && form.wispr)) return true;
    return hasBrowserSpeech() && (thirdPartyVoiceAllowed(form) || childBrowserSpeechAllowed(form));
  }, [consentAt, ai, form]);

  const voiceNote = (() => {
    if (form.speaker !== "under16" || !ai || ai === "ready") return "";
    const why = t(ai === "waking" ? "parent.whyWaking" : ai === "unreachable" ? "parent.whyUnreachable"
      : settings().codeRejected ? "parent.whyRejected" : ai === "locked" ? "parent.whyLocked" : "parent.whyOff");
    if (form.browserSpeech && !hasBrowserSpeech()) return t("parent.noBrowserSpeech", { why });
    return form.browserSpeech ? t("parent.untilReady", { why }) : t("parent.cannotSpeak", { why });
  })();

  const compile = async (request: () => Promise<CompileReply>) => {
    setIngest(t("parent.making"));
    try {
      const result = await request();
      const made = { model: t("parent.madeModel"), page: t("parent.madePage"), rules: t("parent.madeRules") }[result.engine] ?? "";
      if (!result.cards.length) { setIngest(t("parent.noQuestions")); return; }
      setDeck(result.cards, made + (result.dropped ? t("parent.dropped", { n: result.dropped }) : ""));
      setCurrentSheet(result.sheet_id ?? "");   // signed in: the server sheet; otherwise this device only
      setOwnSkipped(result.skipped_items ?? []);
      setRead(result.transcript ?? []);   // what was read from a photo, so a parent can spot a wrong reading
    } catch (error) {
      setIngest(serverText((error as Error).message));
    }
  };

  // B5: a signed-in 16+ learner's page becomes their own 16+ sheet; it is started at once (their own work needs no
  // parent approval) and opens in /study. The under-16 path above is unchanged.
  const compile16 = async (file?: File) => {
    if (!form.ageBand) { setIngest(t("r5.age.need")); return; }
    if (form.ageBand === "1617" && !form.confirmed) { setIngest(t("parent.needAge")); return; }
    setIngest(t("r5.prep.making16"));
    try {
      // The server makes a 16+ sheet only for a known age, and at 16-17 only with the parent's agreement. Both are
      // sent again here: the parent may have signed in after choosing.
      await sheets.age(form.ageBand as "1617" | "18");
      if (form.ageBand === "1617") await sheets.guardian(lang);
      const made = file ? await sheets.compile16File(file, "", lang) : await sheets.compile16(text.current?.value ?? "", "", lang);
      await sheets.start(made.sheet_id);
      location.assign(`/study?sheet=${encodeURIComponent(made.sheet_id)}&view=brief`);
    } catch (error) {
      setIngest(serverText((error as Error).message));
    }
  };

  const onFile = async (input: HTMLInputElement) => {
    if (!input.files?.length) return;
    let file: File = input.files[0];
    setSentPhoto("");
    if (form.hideTop) {
      const masked = await hideTopStrip(file);
      if (!masked) {   // never send the unmasked page when the parent asked for the strip hidden
        setIngest(t("parent.cannotMask"));
        input.value = "";
        return;
      }
      file = masked;
      setSentPhoto(URL.createObjectURL(masked));
    }
    // A signed-in 16+ learner's upload makes a 16+ sheet, as a pasted page does; everyone else gets question cards.
    if (form.speaker === "older" && account()) void compile16(file);
    else void compile(() => routes.compileFile(file, lang));
  };

  const sampleName = (s: SampleDeck) => { const key = `sample.${s.id}`; const name = t(key); return name === key ? s.title : name; };
  const loadSample = (s: SampleDeck) => setDeck(s.cards, t("parent.loaded", { title: sampleName(s) })
    + (s.id === "nios-secondary" && form.speaker === "under16" ? t("parent.olderSample") : ""), s.id);
  // A1 "Open parent prep" (?sample=…) loads that sample once the list arrives; ?add=… opens the add panel.
  const sampleAsked = useRef(params.get("sample"));
  useEffect(() => {
    const id = sampleAsked.current;
    const found = id ? samples.find((x) => x.id === id) : undefined;
    if (!found) return;
    sampleAsked.current = null;
    loadSample(found);
  }, [samples]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const want = params.get("add");
    if (want) requestAnimationFrame(() => document.getElementById(want === "text" ? "text" : "file")?.focus());
  }, [params]);
  const nios = samples.find((s) => s.id === "nios-secondary");
  const worksheets = samples.filter((s) => s.kind !== "skill");
  const skillPacks = samples.filter((s) => s.kind === "skill");
  const tabKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    const i = PRACTICE_TABS.indexOf(practice);
    const next = e.key === "ArrowRight" ? (i + 1) % PRACTICE_TABS.length : e.key === "ArrowLeft"
      ? (i + PRACTICE_TABS.length - 1) % PRACTICE_TABS.length : e.key === "Home" ? 0 : e.key === "End" ? PRACTICE_TABS.length - 1 : -1;
    if (next < 0) return;
    e.preventDefault();
    setPractice(PRACTICE_TABS[next]);
    document.getElementById(`tab-${PRACTICE_TABS[next]}`)?.focus();
  };

  const start = async () => {
    if (!deck.length) setStartStatus(t("parent.needDeck"));
    else if (deck.some((c) => !c.parent_approved)) setStartStatus(t("parent.needApprove"));
    else if (form.speaker === "older" && !form.ageBand) setStartStatus(t("r5.age.need"));
    else if (form.speaker === "older" && !form.confirmed) setStartStatus(t("parent.needAge"));
    else {
      if (currentSheetId()) {
        const r = await sheetWrite((id) => sheets.start(id));
        if (r && !r.ok && r.status === 409) { setStartStatus(t("r5.sync.locked")); return; }
      }
      if (account() && form.speaker === "older" && form.ageBand === "1617") void sheets.guardian(lang).catch(() => {});
      for (const key of ["session", "sessionNotes", "sessionMeta", "grownupFlags"] as const) store.remove(key);   // a new session id and start time
      if (note.trim()) store.set("sessionNotes", { text: note.trim(), wispr: false, savedAt: new Date().toISOString() });
      window.location.assign("/child");
    }
  };

  const allApproved = deck.length > 0 && deck.every((c) => c.parent_approved === true);
  const approvedCount = deck.filter((c) => c.parent_approved === true).length;
  const status: Record<StepId, Step> = {
    add: deck.length ? "done" : "now",
    check: allApproved ? "done" : deck.length ? "now" : "next",
    learner: allApproved ? "now" : "next",
  };
  const older = form.speaker === "older";
  const allowed = thirdPartyVoiceAllowed(form);
  const [dangerEl, setDangerEl] = useState<HTMLElement | null>(null);

  const mode = ({ id: value, name, text, lines, extra }: { id: "under16" | "older"; name: string; text: string;
    lines: [string, boolean][]; extra: ReactNode }) => {
    const chosen = form.speaker === value;
    return (
      <div className={`safety${chosen ? " chosen" : ""}`}>
        <label className="mode">
          <span className="mode-top">
            <input type="radio" name="speaker" value={value} id={value} checked={chosen} onChange={() => keep({ speaker: value })} />
            <b>{name}</b>
            {chosen ? <span className="tag chosen">{t("safe.chosen")}</span> : null}
          </span>
          <span className="mode-text">{text}</span>
          <ul className="guards">
            {lines.map(([line, on]) => (
              <li key={line} className={on ? "on" : "off"}>
                <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">{on ? <path d="m5 12.5 4.5 4.5L19 7.5" /> : <path d="M6 12h12" />}</svg>
                <span>{line}</span></li>
            ))}
          </ul>
        </label>
        <div className="mode-extra">{extra}</div>
      </div>
    );
  };

  const firstLocked = deck.findIndex((c) => c.parent_approved !== true);
  const lockText = !deck.length ? t("r5.prep.lockNone")
    : firstLocked < 0 ? t("r5.prep.ready")
      : deck.length - approvedCount === 1 ? t("r5.prep.lockOne", { n: firstLocked + 1 }) : t("r5.prep.lockMany", { n: deck.length - approvedCount });
  const prepSource = getPrepSource(source, lang);
  const stepState = (id: StepId): Step => status[id];
  const stepWord = (s: Step) => t(`step.${s}`);
  const subject = deck[0]?.subject ? subjectLabel(deck[0].subject) : "";
  const sampleTitle = samples.find((x) => x.id === source);

  return (
    <div className="parent prep">
      <header className="prep-head">
        <div>
          <p className="eyebrow">{t("r5.prep.kicker", { subject: prepSource?.subject ?? (sampleTitle ? sampleName(sampleTitle).split("(")[0].trim() : subject) })}</p>
          <h1 id="prepTitle" tabIndex={-1}>{t("r5.prep.title")}</h1>
        </div>
        <ol className="prep-stepper" aria-label={t("r5.prep.steps")}>
          {(["add", "check", "learner"] as StepId[]).map((id, i) => (
            <li key={id} className={`ps-item st-${stepState(id)}`} aria-current={stepState(id) === "now" ? "step" : undefined}>
              <span className="spine-num">{String(i + 1).padStart(2, "0")}</span>
              <span className="ps-label">{t(id === "add" ? "r5.prep.s1" : id === "check" ? "r5.prep.s2" : "r5.prep.s3")}</span>
              <span className={`spine-state st-${stepState(id)}`}>{stepWord(stepState(id))}</span>
            </li>
          ))}
        </ol>
      </header>
      <p className="ai-line"><span className="sr-only">{t("parent.aiLabel")} </span>
        <span id="aiStatus" className={`ai-chip ${ai === "ready" ? "ok" : ai && ai !== "not_configured" ? "wait" : ""}`} hidden={!aiText}>{aiText}</span></p>

      <section className="info-card prep-add" id="add" aria-labelledby="addTitle" hidden={!addOpen}>
        <h2 id="addTitle">{t("r5.prep.addTitle")}</h2>
        <div className="practice-tabs" role="tablist" aria-label={t("parent.practiceKind")}>
          {PRACTICE_TABS.map((k) => (
            <button key={k} type="button" role="tab" id={`tab-${k}`} aria-controls={`panel-${k}`}
              aria-selected={practice === k} tabIndex={practice === k ? 0 : -1}
              onClick={() => setPractice(k)} onKeyDown={tabKey}>
              {t(k === "worksheet" ? "parent.tabWorksheet" : "parent.tabSkill")}</button>))}
        </div>
        <div role="tabpanel" id="panel-worksheet" aria-labelledby="tab-worksheet" hidden={practice !== "worksheet"}>
          {needSignIn ? (
            <div className="signin-gate barcard bar-now" id="signinGate">
              <h3>{t("r5.gate.title")}</h3>
              <p>{t("r5.gate.text")}</p>
              <button type="button" className="btn btn-primary btn-adult"
                onClick={() => document.getElementById("openSettings")?.click()}>{t("r5.gate.button")}</button>
              <p className="muted">{t("r5.gate.samples")}</p>
            </div>
          ) : (
          <div className="ways">
            <div className="way">
              <label className="drop" htmlFor="file">
                <span className="way-icon"><svg className="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4Z" /><circle cx="12" cy="13" r="3.5" /></svg></span>
                <b>{t("parent.upload")}</b>
                <span className="muted">{t("parent.uploadHow")}</span>
                <input type="file" id="file" accept="image/*,application/pdf" onChange={(e) => void onFile(e.currentTarget)} />
              </label>
              <p className="muted">{t("parent.nudge")}</p>
              <p><label className="check"><input type="checkbox" id="hideTop" checked={form.hideTop}
                onChange={(e) => keep({ hideTop: e.currentTarget.checked })} /> <span>{t("parent.hideTop")}</span></label></p>
              <details id="sentBox" hidden={!sentPhoto}>
                <summary>{t("parent.sent")}</summary>
                <img id="sentPhoto" className="sent-photo" alt={t("parent.sentAlt")} src={sentPhoto || undefined} />
              </details>
            </div>
            <div className="way">
              <label htmlFor="text" className="way-label"><span className="way-icon"><IconMic /></span>
                <span>{t("parent.textLabel")}</span></label>
              <textarea id="text" rows={5} ref={text} className={dictateReady ? "wispr-ready" : undefined}
                placeholder={t("parent.textPlaceholder")} onBlur={() => setDictateReady(false)} />
              <div className="row">
                <button type="button" className="tint" id="dictate"
                  onClick={() => { setDictateReady(true); text.current?.focus(); setIngest(wisprHow("parent.dictateHow")); }}>
                  <IconMic /><span>{t("parent.dictate")}</span></button>
                <button type="button" className="primary" id="compile"
                  onClick={() => void (older && account() ? compile16() : compile(() => routes.compileText(text.current?.value ?? "", lang)))}>
                  {t("parent.make")}</button>
              </div>
              <p className="muted">{t("parent.wisprPill")}</p>
            </div>
          </div>
          )}
          <div className="samples">
            <p className="muted">{t("parent.samplesLead")}</p>
            <div className="row" id="samples">
              {worksheets.map((s) => <button key={s.id} type="button" onClick={() => loadSample(s)}>{t("parent.load", { title: sampleName(s) })}</button>)}
            </div>
          </div>
        </div>
        <div role="tabpanel" id="panel-skill" aria-labelledby="tab-skill" hidden={practice !== "skill"}>
          <p className="muted">{t("parent.skillLead")}</p>
          <div className="row skill-packs">
            {skillPacks.map((s) => <button key={s.id} type="button" onClick={() => loadSample(s)}>{t("parent.load", { title: sampleName(s) })}</button>)}
          </div>
        </div>
        <details className="fineprint">
          <summary>{t("parent.howHandled")}</summary>
          <p className="muted">{t("parent.privacy")}</p>
          <p className="muted" id="voiceOwn" hidden={!voiceOwn}>{t("parent.voiceOwn")}</p>
        </details>
      </section>
      <div className="step-after">
        <p id="ingestStatus" className="status-line" role="status">{ingest}</p>
        {ownSkipped.length ? (
          <ul className="skipped-list" id="skippedItems">
            {ownSkipped.map((x) => <li key={`${x.q_num}:${x.reason}`}>{t(x.reason === "over_limit" ? "r5.skip.over_limit" : "r5.skip.personal_details", { n: x.q_num })}</li>)}
          </ul>) : null}
        <details id="readBox" hidden={!read.length} open>
          <summary>{t("parent.readWhat")}</summary>
          <pre id="readText">{read.join("\n")}</pre>
        </details>
      </div>

      <div className="prep-cols">
        <div className="prep-left">
          <section className="orig-tray" aria-labelledby="origTitle">
            <p className="eyebrow" id="origTitle">{t("r5.prep.uploaded")}</p>
            <div className="orig-paper">
              <p className="orig-title">{prepSource?.title ?? t("r5.prep.yourPage")}</p>
              <p className="orig-name">{t("r5.prep.name")} <span className="name-hidden">{t("r5.prep.nameHidden")}</span></p>
              <ol className="orig-list">
                {deck.map((c, i) => <li key={i}><span className="orig-n">{i + 1}</span><span>{`Q${i + 1}. ${c.question_literal}`}</span></li>)}
                {prepSource?.skipped.map((x) => <li key={x.q} className="skipped"><span className="orig-skip">{t("r5.prep.skipped")}</span><span>{`${x.q}. ${x.text}`}</span></li>)}
              </ol>
            </div>
            {prepSource ? <p className="orig-note">{prepSource.note}</p> : null}
            <Btn variant="link" onPress={() => { setAddOpen(true); requestAnimationFrame(() => document.getElementById("addTitle")?.scrollIntoView()); }}>{t("r5.prep.addOther")}</Btn>
          </section>
          <section className="info-card finish" aria-labelledby="finishTitle">
            <h2 id="finishTitle">{t("r5.prep.finishTitle")}</h2>
            <ul>
              <li>{t("r5.prep.f1", { n: deck.length || 3 })}</li>
              <li>{t("r5.prep.f2", { s: settings().patience ?? 5 })}</li>
              <li>{t("r5.prep.f3")}</li>
              <li>{t("r5.prep.f4")}</li>
              <li>{t("r5.prep.f5")}</li>
            </ul>
          </section>
        </div>

        <section className="prep-right" id="preview" aria-labelledby="seeTitle">
          <div className="see-head">
            <h2 id="seeTitle" tabIndex={-1}>{t("r5.prep.see")}</h2>
            {deck.length ? <Tag tone="next">{t("ws.approved", { n: approvedCount, total: deck.length })}</Tag> : null}
            <span className="see-gap" />
            <button type="button" id="approveAll" className="btn btn-tint btn-adult" hidden={!deck.length || allApproved}
              onClick={() => {
                deck.filter((c) => !c.parent_approved).forEach((c) => syncCard(c, { action: "approve" }));
                approveDeck(deck.map((c) => ({ ...c, parent_approved: true }))); setEdited(new Set()); keepOriginals({});
              }}>
              <svg className="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
              <span>{t("parent.approveAll")}</span></button>
          </div>
          <p id="noCards" className="empty" hidden={deck.length > 0}>{t("parent.noCards")}</p>
          <div id="cards" className="cards">
            {deck.map((card, i) => {
              const key = `${i}`;
              return (
                <CardEditor key={`${i}:${card.card_id}`} card={card} index={i} edited={edited.has(i)}
                  meanings={glossaryFor(card as Card & { glossary_terms?: { term: string; gloss: string }[] }, source, lang)}
                  onApprove={(ok) => {
                    if (ok) syncCard(card, { action: "approve" });
                    approveDeck(deck.map((c, j) => (j === i ? { ...c, parent_approved: ok } : c)));
                    if (ok) {
                      setEdited((prev) => { const next = new Set(prev); next.delete(i); return next; });
                      const { [key]: _drop, ...rest } = originals; void _drop; keepOriginals(rest);
                    }
                  }}
                  onUndo={originals[key] ? () => {
                    const before = originals[key];
                    // B6: the server sends an edited card back to pending, and Undo alone does not change that.
                    // The parent approved this exact wording before the edit, so approve it again, in order.
                    void sheetWrite(async (id) => {
                      await sheets.card(id, card.card_id, { action: "undo_edit" });
                      if (before.parent_approved) await sheets.card(id, card.card_id, { action: "approve" });
                    }).then((r) => {
                      if (r && !r.ok) {
                        setStartStatus(t(r.status === 409 ? "r5.sync.locked" : "r5.sync.failed"));
                        persist((store.get("deck", []) as Card[]).map((c, j) => (j === i ? { ...c, parent_approved: false } : c)));
                      }
                    });
                    persist(deck.map((c, j) => (j === i ? before : c)));
                    setEdited((prev) => { const next = new Set(prev); next.delete(i); return next; });
                    const { [key]: _drop, ...rest } = originals; void _drop; keepOriginals(rest);
                  } : undefined}
                  onEdit={(change, viaWispr) => {
                    const copy = structuredClone(card);
                    change(copy);
                    if (card.parent_approved) {
                      setEdited((prev) => new Set(prev).add(i));
                      if (!originals[key]) keepOriginals({ ...originals, [key]: card });
                    }
                    copy.parent_approved = false;
                    syncCard(card, { action: "edit", prompt: copy.question_literal, via_wispr: viaWispr === true });
                    persist(deck.map((c, j) => (j === i ? copy : c)));
                  }}
                  onRemove={currentSheetId() ? undefined : () => { persist(deck.filter((_, j) => j !== i)); setEdited(new Set()); keepOriginals({}); }} />
              );
            })}
          </div>
        </section>
      </div>

      <section className="info-card prep-learner" id="child" aria-labelledby="learnerTitle">
        <h2 id="learnerTitle" tabIndex={-1}>{t("r5.prep.who")}</h2>
        <fieldset className="modes">
          <legend className="sr-only">{t("parent.who")}</legend>
          <div className="safety-pair">
            {mode({ id: "under16", name: t("parent.under16"), text: t("parent.under16Text"),
              lines: [[t("safe.u1"), true], [t("safe.u2"), true], [t("safe.u3"), false]],
              extra: <label className="check" hidden={older}><input type="checkbox" id="browserSpeech" checked={form.browserSpeech} disabled={older}
                onChange={(e) => keep({ browserSpeech: e.currentTarget.checked })} /> <span>{t("parent.browserSpeech")}</span></label> })}
            {mode({ id: "older", name: t("parent.older"), text: t("parent.olderText"),
              lines: [[t("safe.o1"), true], [t("safe.o2"), true], [t("safe.o3"), true]],
              extra: <>
                <fieldset className="age-band" hidden={!older}>
                  <legend>{t("r5.age.legend")}</legend>
                  <div className="row">
                    {(["1617", "18"] as const).map((band) => (
                      <label key={band} className="check age-opt"><input type="radio" name="ageBand" id={`age${band}`} value={band}
                        checked={form.ageBand === band} disabled={!older} onChange={() => keep({ ageBand: band })} />
                        <span>{t(band === "1617" ? "r5.age.1617" : "r5.age.18")}</span></label>))}
                  </div>
                  {form.ageBand ? <p className="muted age-note">{t(form.ageBand === "1617" ? "r5.age.1617Note" : "r5.age.18Note")}</p> : null}
                  {form.ageBand === "1617" ? <p className="muted age-note" id="voiceNote1617">{t("r5.consent.voice")}</p> : null}
                </fieldset>
                <label className="check" hidden={!older}><input type="checkbox" id="confirmed" checked={form.confirmed} disabled={!older}
                  onChange={(e) => tickAgreement(e.currentTarget.checked)} /> <span>{t("parent.confirmed")}</span></label>
                <label className="check" hidden={!older}><input type="checkbox" id="wispr" checked={form.wispr} disabled={!allowed}
                  onChange={(e) => keep({ wispr: e.currentTarget.checked })} />
                  <span><span>{t("parent.wisprAnswers")}</span> (<span id="shortcut">{shortcutName()}</span>)</span></label>
                <p><button type="button" id="loadNios" hidden={!nios} onClick={() => nios && loadSample(nios)}>{t("parent.loadNios")}</button></p>
              </> })}
          </div>
        </fieldset>
        <p className="note" id="voiceNote" hidden={!voiceNote}>{voiceNote}</p>
        <Consent onChange={setConsentAt} older={older} deleteTarget={dangerEl} />
        <details className="more">
          <summary>{t("parent.more")}</summary>
          <div className="more-body">
            <label htmlFor="echo">{t("parent.echoLabel")}</label>
            <textarea id="echo" rows={3} placeholder="Chhota Bheem time = break" value={form.echo}
              onChange={(e) => keep({ echo: e.currentTarget.value })} />
            <p className="muted">{t("parent.patienceWhere")}</p>
            <div id="codeRow" hidden={!needsCode}>
              <label htmlFor="code">{t("parent.codeLabel")}</label>
              <input type="password" id="code" autoComplete="off" value={form.code}
                onChange={(e) => keep({ code: e.currentTarget.value })}
                onBlur={(e) => {   // not on every keystroke: half-typed codes would count as wrong guesses
                  if (e.currentTarget.value === sentCode.current) return;
                  sentCode.current = e.currentTarget.value;
                  saveSettings({ codeRejected: false });
                  void showStatus();
                }} />
            </div>
            <label htmlFor="wisprTest">{t("parent.wisprTest")}</label>
            <textarea id="wisprTest" rows={2} ref={wisprTest} />
            <p id="wisprResult" role="status">{wisprResult}</p>
            <p className="muted">{t("parent.meeting")}</p>
            <p><button type="button" id="wordlist" onClick={async () => {
              const words = [...new Set(deck.flatMap((c) => c.ncert_keywords))].join(", ");
              if (!words) { setWordStatus(t("parent.addFirst")); return; }
              try { await navigator.clipboard.writeText(words); setWordStatus(t("parent.copied", { words })); } catch { setWordStatus(words); }
            }}>{t("parent.wordlist")}</button></p>
            <p id="wordStatus" role="status">{wordStatus}</p>
          </div>
        </details>
        <p className="muted">{t("parent.thirdParty")}</p>
        <div className="danger" ref={setDangerEl} />
      </section>

      {noteOpen ? (
        <div className="prep-note">
          <WisprField id="prepNote" state={note ? "filled" : "empty"} value={note} onChange={setNote} label={t("r5.prep.notesLabel")} rows={2} />
        </div>
      ) : null}
      <div className="prep-bar">
        <p className={`lock-line${allApproved ? " ready" : ""}`}>{allApproved ? null : <IconLock />}<span>{lockText}</span></p>
        <p id="startStatus" role="status">{startStatus}</p>
        {/* Without the code the learner's microphone is not offered, so say it here, before Start and Preview. */}
        <p className="note code-note" id="codeNote" hidden={ai !== "locked"}>
          {ai !== "locked" ? null : `${settings().codeRejected ? `${t("parent.whyRejected")} ` : ""}${t("parent.whyLocked")}`}</p>
        <span className="see-gap" />
        <a className="btn btn-quiet btn-adult" id="lastSheet" href="/sheet" hidden={!lastSheet}>{t("parent.lastSheet")}</a>
        <Btn variant="stone" icon={<IconMic />} aria-expanded={noteOpen} onPress={() => setNoteOpen((o) => !o)}>{t("r5.prep.notes")}</Btn>
        <a className="btn btn-quiet btn-adult" href="/child?preview" hidden={!deck.length}><IconEye /><span className="btn-label">{t("r5.prep.preview")}</span></a>
        <button type="button" className={`btn btn-primary btn-adult${allApproved ? "" : " locked"}`} id="startSession" aria-describedby="startStatus" onClick={() => void start()}>
          {allApproved ? null : <IconLock />}<span className="btn-label">{t(voiceReady ? "parent.start" : "parent.startTap")}</span></button>
      </div>
    </div>
  );
}
