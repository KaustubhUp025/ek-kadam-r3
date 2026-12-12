// Round-5 design system (Penpot page 02 "Components"). Small, stateless parts; pages own the state.
// Constitution: colour always comes with a word, no red, no motion beyond a 150 ms state swap,
// adult targets 44 px and learner targets 56 px (floor 48). Styles live in styles/ui.css.
import type { ReactNode } from "react";
import { Button as AriaButton } from "react-aria-components";
import { SafeButton } from "../child/SafeButton";
import { t } from "../i18n";
import { IconCheck, IconPause, IconWave } from "./icons";

export type BtnVariant = "primary" | "tint" | "quiet" | "stone" | "link" | "outline";
export type BtnSize = "adult" | "learner";

export interface BtnProps {
  variant?: BtnVariant;
  size?: BtnSize;
  icon?: ReactNode;
  children: ReactNode;
  onPress?: () => void;
  /** Learner actions go through the 500 ms tap shield (CLAUDE.md 3.5). */
  safe?: boolean;
  id?: string;
  className?: string;
  disabled?: boolean;
  full?: boolean;
  keepFocus?: boolean;
  "aria-describedby"?: string;
  "aria-pressed"?: boolean;
  "aria-expanded"?: boolean;
  "aria-controls"?: string;
}

const btnClass = (v: BtnVariant, s: BtnSize, full?: boolean, extra?: string) =>
  ["btn", `btn-${v}`, `btn-${s}`, full ? "btn-full" : "", extra ?? ""].filter(Boolean).join(" ");

export function Btn({ variant = "primary", size = "adult", icon, children, onPress, safe, id, className, disabled, full, keepFocus, ...aria }: BtnProps) {
  const cls = btnClass(variant, size, full, className);
  const body = <>{icon}<span className="btn-label">{children}</span></>;
  if (safe) return <SafeButton id={id} className={cls} disabled={disabled} keepFocus={keepFocus} onPress={() => onPress?.()} {...aria}>{body}</SafeButton>;
  return <AriaButton id={id} className={cls} isDisabled={disabled} onPress={() => onPress?.()} {...aria}>{body}</AriaButton>;
}

/** A link that looks like a button (navigation between routes). */
export function BtnLink({ href, variant = "outline", size = "adult", icon, children, id }: { href: string; variant?: BtnVariant; size?: BtnSize; icon?: ReactNode; children: ReactNode; id?: string }) {
  return <a id={id} href={href} className={btnClass(variant, size)}>{icon}<span className="btn-label">{children}</span></a>;
}

export type Tone = "done" | "now" | "next" | "clue" | "review" | "doubt";

/** A status word in a pill. The tone colours it; the word carries the meaning. */
export function Tag({ tone, children, check }: { tone: Tone; children: ReactNode; check?: boolean }) {
  return <span className={`tag tag-${tone}`}>{(check ?? tone === "done") ? <IconCheck size={18} /> : null}<span>{children}</span></span>;
}

export type Bar = "done" | "now" | "doubt" | "none";

/** The margin-bar card: green = done or coach, amber = now / clue / review, slate = doubt answers only, none = info (hairline). */
export function BarCard({ bar = "none", children, className, as = "section", labelledBy, id }: { bar?: Bar; children: ReactNode; className?: string; as?: "section" | "div" | "article" | "li"; labelledBy?: string; id?: string }) {
  const Tag_ = as;
  return <Tag_ id={id} className={`barcard bar-${bar}${className ? " " + className : ""}`} aria-labelledby={labelledBy}>{children}</Tag_>;
}

/** English | हिन्दी segmented toggle (adult app bar). Keeps the .lang class the e2e contract needs. */
export function LangToggle({ lang, onChange }: { lang: "en" | "hi"; onChange: (l: "en" | "hi") => void }) {
  return (
    <div className="seg lang" role="group" aria-label={t("r5.lang.label")}>
      <AriaButton className="seg-opt" lang="en" aria-pressed={lang === "en"} onPress={() => onChange("en")}>{t("r5.lang.en")}</AriaButton>
      <AriaButton className="seg-opt" lang="hi" aria-pressed={lang === "hi"} onPress={() => onChange("hi")}>{t("r5.lang.hi")}</AriaButton>
    </div>
  );
}

/** Clue n of 3, with its kind ("Look here", "Choose one", "Finish the sentence"). Never the answer. */
export function ClueRung({ n, of = 3, text }: { n: number; of?: number; text: string }) {
  const kind = n === 1 ? t("r5.clue.kind1") : n === 2 ? t("r5.clue.kind2") : t("r5.clue.kind3");
  return (
    <div className="barcard bar-now clue-rung" role="note">
      <p className="clue-head"><span className="tag tag-clue-outline">{t("r5.tag.clueOf", { n, of })}</span><span className="clue-kind">{kind}</span></p>
      <p className="clue-text">{text}</p>
    </div>
  );
}

/** The coach's reflection on a 16+ attempt: what was explained, or the one part still missing. */
export function Reflection({ state, quote, note }: { state: "ok" | "missing"; quote: string; note: string }) {
  return (
    <div className={`barcard bar-done reflection refl-${state}`} role="status">
      <p className="refl-head">{state === "ok" ? <><IconCheck size={18} />{t("r5.refl.ok")}</> : t("r5.refl.missing")}</p>
      <p className="refl-quote">“{quote}”</p>
      <p className="refl-note">{note}</p>
    </div>
  );
}

/** A doubt answer (slate bar). The reply has passed the leak guard before it reaches here. */
export function DoubtCard({ question, answer, example, children }: { question: string; answer: string; example?: string; children?: ReactNode }) {
  return (
    <div className="barcard bar-doubt doubt-card">
      <p className="eyebrow">{t("r5.doubt.your")}</p>
      <p className="doubt-q">{question}</p>
      <p className="doubt-a">{answer}</p>
      {example ? <p className="doubt-ex">{t("r5.doubt.example", { text: example })}</p> : null}
      {children}
    </div>
  );
}

/** Tap-a-word meaning (A3, A6). */
export function TermGloss({ term, gloss, example, onListen, onClose, size = "adult", id }: { term: string; gloss: string; example?: string; onListen?: () => void; onClose: () => void; size?: BtnSize; id?: string }) {
  return (
    <div className="barcard bar-done term-gloss" role="dialog" aria-label={term} id={id}>
      <p className="gloss-term">{term}</p>
      <p className="gloss-text">{gloss}</p>
      {example ? <p className="gloss-ex">{example}</p> : null}
      <div className="row">
        {onListen ? <Btn variant="quiet" size={size} safe={size === "learner"} icon={<IconSpeakerSmall />} onPress={onListen}>{t("r5.gloss.listen")}</Btn> : null}
        <Btn variant="link" size={size} safe={size === "learner"} onPress={onClose}>{t("r5.gloss.close")}</Btn>
      </div>
    </div>
  );
}
const IconSpeakerSmall = () => <svg className="icon" width={20} height={20} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 10v4h4l5 4V6L8 10ZM16 9a4 4 0 0 1 0 6M19 6a8 8 0 0 1 0 12" /></svg>;

/** A word the learner can tap for its meaning (underlined). */
export function TermButton({ term, onPress, open, controls, size = "adult" }: { term: string; onPress: () => void; open: boolean; controls?: string; size?: BtnSize }) {
  const Comp = size === "learner" ? SafeButton : "button";
  const props = size === "learner" ? { onPress } : { onClick: onPress, type: "button" as const };
  return <Comp className="term" aria-expanded={open} aria-controls={controls} {...(props as { onPress: () => void })}>{term}</Comp>;
}

export type StepState = "done" | "now" | "next" | "partial";
export const stateWord = (s: StepState) => t(s === "done" ? "r5.tag.done" : s === "now" ? "r5.tag.now" : s === "partial" ? "r5.draft.partial" : "r5.tag.next");

/** "Your plan: 01 Policy move · Done — 02 … · Now — …" (A6, A7). */
export function SpineStrip({ steps, label }: { steps: { label: string; state: StepState }[]; label?: string }) {
  return (
    <nav className="spine-strip" aria-label={label ?? t("r5.plan.your")}>
      <span className="spine-lead" aria-hidden="true">{label ?? t("r5.plan.your")}</span>
      <ol>
        {steps.map((s, i) => (
          <li key={i} className={`spine-item st-${s.state}`} aria-current={s.state === "now" ? "step" : undefined}>
            <span className="spine-num">{String(i + 1).padStart(2, "0")}</span>
            <span className="spine-label">{s.label}</span>
            <span className={`spine-state st-${s.state}`}>{stateWord(s.state)}</span>
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** Steps "1 · Now — 2 — 3" with the link bar "Link 3 of 4 · Now". Keeps the .steps class. */
export function Progress({ states, caption, id, ariaLabel }: { states: StepState[]; caption?: string; id?: string; ariaLabel?: string }) {
  return (
    <div className="progress">
      <ol className="steps progress-steps" id={id} aria-label={ariaLabel}>
        {states.map((s, i) => (
          <li key={i} className={`prog-step ${s}`} aria-current={s === "now" ? "step" : undefined}>
            <span className="prog-num">{i + 1}</span>{s === "now" ? <span className="prog-word"> · {stateWord(s)}</span> : <span className="sr-only"> · {stateWord(s)}</span>}
          </li>
        ))}
      </ol>
      {caption ? <div className="prog-bar"><p className="prog-caption">{caption}</p>
        <div className="prog-segs" aria-hidden="true">{states.map((s, i) => <span key={i} className={`seg-${s}`} />)}</div></div> : null}
    </div>
  );
}

/** A step tab: a top rule plus "1 · Name" and its state word. */
export function StepTab({ n, name, state }: { n: number; name: string; state: StepState }) {
  return <div className={`step-tab st-${state}`} aria-current={state === "now" ? "step" : undefined}><span>{n} · {name}</span><Tag tone={state === "done" ? "done" : state === "now" ? "now" : "next"} check={false}>{stateWord(state)}</Tag></div>;
}

/** "Idea 1 of 4" read-first card (A6). */
export function IdeaCard({ n, of, children, actions }: { n: number; of: number; children: ReactNode; actions?: ReactNode }) {
  return (
    <div className="barcard bar-none idea-card">
      <p className="eyebrow">{t("r5.idea.of", { n, of })}</p>
      <div className="idea-text">{children}</div>
      {actions ? <div className="row">{actions}</div> : null}
    </div>
  );
}

/** "From step 1" / "From Link 2" source badge (A8). */
export function SourceBadge({ children }: { children: ReactNode }) {
  return <span className="source-badge">{children}</span>;
}

/** Two-way segmented switch (Ek Kadam map | Original page). */
export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string; icon?: ReactNode }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="seg seg-xray" role="group" aria-label={label}>
      {options.map((o) => (
        <AriaButton key={o.value} className="seg-opt" aria-pressed={value === o.value} onPress={() => onChange(o.value)}>{o.icon}{o.label}</AriaButton>
      ))}
    </div>
  );
}

export type WisprState = "empty" | "active" | "filled" | "paused";

/** The 16+ / grown-up dictation field. Ruled lines; the line being dictated is tinted. */
/** `wisprOff`: a 16–17 learner (Wispr Flow is 18+): the Wispr help is greyed with that note; typing works as usual. */
export function WisprField({ state, value, onChange, onUseMic, id, label, rows = 3, placeholder, wisprOff = false, autoFocus }: { state: WisprState; value: string; onChange: (v: string) => void; onUseMic?: () => void; id: string; label?: string; rows?: number; placeholder?: string; wisprOff?: boolean; autoFocus?: boolean }) {
  const help = `${id}-help`;
  return (
    <div className={`wispr-field wf-${state}`}>
      <div className="wf-head">
        <label htmlFor={id} className="eyebrow">{label ?? t("r5.wispr.label")}</label>
        {state === "active" ? <span className="wf-badge"><IconWave size={18} />{t("r5.tag.wisprActive")}</span> : null}
        {state === "paused" ? <span className="wf-badge wf-paused"><IconPause size={16} />{t("r5.wispr.paused")}</span> : null}
      </div>
      <textarea id={id} className="wf-input" autoFocus={autoFocus} rows={rows} value={value} readOnly={state === "paused"} aria-describedby={help}
        placeholder={placeholder ?? t(wisprOff ? "child.typeLabel" : "r5.wispr.placeholder")} onChange={(e) => onChange(e.target.value)} />
      <div className="wf-foot">
        {wisprOff
          ? <p id={help} className="wf-help">{t("r5.study.wispr18")}</p>
          : <p id={help} className="wf-help">{t("r5.wispr.help")}</p>}
        {onUseMic ? <Btn variant="link" onPress={onUseMic}>{t("r5.wispr.useMic")}</Btn> : null}
      </div>
    </div>
  );
}

/** The 8-tick pause meter: how long the pause has been, never a countdown. */
export function PauseMeter({ ticks, of = 8 }: { ticks: number; of?: number }) {
  return (
    <span className="pause-meter" role="img" aria-label={t("r5.voice.pauseMeter", { n: ticks, of })}>
      {Array.from({ length: of }, (_, i) => <span key={i} className={i < ticks ? "on" : ""} />)}
    </span>
  );
}
