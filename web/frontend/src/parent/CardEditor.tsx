// One question card on A2 parent prep (Penpot page 10, r5). It reads as the learner will see it; the
// edit fields (parent.js cardEditor, every e2e hook kept: details.edit, textarea, .speak-field ×3,
// .badge, the approve checkbox) sit under "Edit with Wispr or typing". Any edit takes the approval away.
import { useEffect, useRef, useState } from "react";
import { ClueRung } from "../ui/kit";
import { IconCheck, IconWave } from "../ui/icons";
import { serverText, t } from "../i18n";
import { routes } from "../lib/api";
import type { Card } from "../lib/storage";
import { armWispr, cameFromWispr, watchForPaste, wisprHow } from "../lib/wispr";

const list = (value: string) => value.split(",").map((s) => s.trim()).filter(Boolean);

/** A field that commits on change (blur), like the vanilla "change" listener. */
function Field({ label, value, onCommit, multiline = false, speak = false, required = false, onWispr }: {
  label: string; value: string; onCommit: (value: string) => void; multiline?: boolean; speak?: boolean; required?: boolean; onWispr?: () => void;
}) {
  const ref = useRef<HTMLTextAreaElement & HTMLInputElement>(null);
  const [state, setState] = useState("");
  const onWisprRef = useRef(onWispr);
  onWisprRef.current = onWispr;
  const watchRef = useRef<ReturnType<typeof watchForPaste> | null>(null);
  useEffect(() => {
    const field = ref.current;
    if (!field || !speak) return;
    // Card edits by voice: a grown-up focuses the field and speaks with Wispr Flow. The page only sees text arriving.
    const watch = watchForPaste(field, () => {
      const wispr = cameFromWispr(field);
      setState(t(wispr ? "parent.fromWispr" : "parent.fromPaste"));
      if (wispr) onWisprRef.current?.();
    });
    watchRef.current = watch;
    return () => { watchRef.current = null; watch.clear(); };
  }, [speak]);
  // Commits on the native "change" event (as parent.js listened) and on blur; the last value sent guards
  // against the two firing for one edit.
  const sent = useRef(value);
  sent.current = value;
  // B7: the paste watcher waits 500 ms for dictated text to settle. A blur inside that wait must still
  // count the edit as Wispr's, so the pending check runs first (onWispr fires before onCommit).
  const commit = () => {
    watchRef.current?.flush();
    const v = ref.current?.value.trim() ?? "";
    // A question cannot be empty (the server refuses it), so leaving it blank puts the last one back.
    if (required && !v) { if (ref.current) ref.current.value = sent.current; return; }
    if (v !== sent.current) { sent.current = v; onCommit(v); }
  };
  const commitRef = useRef(commit);
  commitRef.current = commit;
  useEffect(() => {
    const field = ref.current;
    if (!field) return;
    const onChange = () => commitRef.current();
    field.addEventListener("change", onChange);
    return () => field.removeEventListener("change", onChange);
  }, []);
  const input = multiline
    ? <textarea ref={ref} rows={2} defaultValue={value} onBlur={commit} />
    : <input ref={ref} type="text" defaultValue={value} onBlur={commit} />;
  const labelled = <label>{label}{input}</label>;
  if (!speak) return labelled;
  return (
    <div className="speakable">
      {labelled}
      <div className="row">
        <button type="button" className="speak-field"
          onClick={() => { if (ref.current) { armWispr(ref.current); ref.current.focus(); } setState(wisprHow("parent.speakHow")); }}>
          {t("parent.speakField")}</button>
        <span className="muted" role="status">{state}</span>
      </div>
    </div>
  );
}

export interface CardEditorProps {
  card: Card;
  index: number;
  edited: boolean;
  onApprove: (approved: boolean) => void;
  /** viaWispr: the parent dictated this edit with Wispr Flow (B7: the server records it for A5/A9). */
  onEdit: (change: (card: Card) => void, viaWispr?: boolean) => void;
  /** Absent on a server sheet (the sheet keeps every compiled question; the parent edits instead). */
  onRemove?: () => void;
  /** Word meanings shown to the learner (A3 tap-a-word). */
  meanings?: { term: string }[];
  /** Present when the card has a pre-edit copy to go back to. */
  onUndo?: () => void;
}

/** The three clue rungs as the learner meets them (never the answer). */
export function cluesFor(card: Card): string[] {
  const l = card.scaffolding_ladder;
  const out: string[] = [];
  if (l.rung_1_highlights.length) out.push(t("r5.clue.look", { words: l.rung_1_highlights.join(" · ") }));
  if (l.rung_2_similar_example) out.push(l.rung_2_similar_example);
  if (l.rung_3_cloze_stem) out.push(l.rung_3_cloze_stem);
  else if (l.rung_3_narrow_choices.length >= 2) out.push(t("r5.clue.either", { a: l.rung_3_narrow_choices[0], b: l.rung_3_narrow_choices[1] }));
  return out;
}

/** "Name two ...", "... and why?": two things to say in one answer. A note for the grown-up only. */
export function asksTwoThings(question: string): boolean {
  return /\b(?:name|give|list|write|tell(?: me)?) (?:any )?(?:two|three|four|2|3|4)\b/i.test(question)
    || /\b(?:and|also) (?:why|how)\b/i.test(question);
}

export function CardEditor({ card, index, edited, onApprove, onEdit, onRemove, meanings = [], onUndo }: CardEditorProps) {
  const ladder = card.scaffolding_ladder;
  const [warnings, setWarnings] = useState<string[]>([]);
  const [viaWispr, setViaWispr] = useState(false);
  // G1: after the question changes, its old hints may no longer fit. Offer a one-tap refresh; never do it unasked.
  const [stale, setStale] = useState(false);
  const [refresh, setRefresh] = useState<"idle" | "busy" | "failed">("idle");
  const refreshHints = () => {
    setRefresh("busy");
    routes.refreshHints(card.question_literal, card.subject).then(({ card: fresh }) => {
      onEdit((c) => {
        c.scaffolding_ladder = fresh.scaffolding_ladder;
        c.tap_choices = fresh.tap_choices;
        c.concept_rubric = fresh.concept_rubric;
      });
      setStale(false); setRefresh("idle");
    }).catch(() => setRefresh("failed"));
  };
  // Read at commit time: the state update from onWispr is not visible to a commit in the same event.
  const viaWisprRef = useRef(false);
  const markWispr = () => { viaWisprRef.current = true; setViaWispr(true); };
  useEffect(() => {
    let live = true;
    routes.check(card).then(({ warnings: found }) => { if (live) setWarnings(found); }).catch(() => {});
    return () => { live = false; };
  }, [card]);
  const approved = card.parent_approved === true;
  const state = approved ? "ok" : edited ? "edited" : "draft";
  const clues = cluesFor(card);
  const n = index + 1;

  return (
    <article className={`barcard ${approved ? "bar-done" : "bar-now"} card-item ${state}${approved ? " approved" : ""}`} data-state={state}
      aria-labelledby={`cardQ${n}`}>
      <header className="card-head">
        <span className="card-n" id={`cardN${n}`}>{t("r5.prep.question", { n })}</span>
        {approved
          ? <span className="badge ok tag tag-done"><IconCheck size={18} />{t("parent.badge_ok")}</span>
          : edited
            ? <span className="badge edited tag tag-review">{t("r5.prep.edited")}<span className="sr-only"> {t("r5.prep.needsApproval")}</span></span>
            : <span className="badge draft tag tag-now">{t("r5.tag.needsApproval")}</span>}
      </header>
      <p className="card-q" id={`cardQ${n}`}>{card.question_literal}</p>
      {edited && viaWispr ? <p className="wf-badge via-wispr"><IconWave size={18} />{t("r5.prep.viaWispr")}</p> : null}
      {asksTwoThings(card.question_literal) ? <p className="note two-things">{t("parent.twoThings")}</p> : null}
      {stale ? <div className="note stale-hints" role="status">
        <p>{t("parent.staleHints")}</p>
        <button type="button" className="btn btn-stone btn-adult" onClick={refreshHints} disabled={refresh === "busy"}>
          {t(refresh === "busy" ? "parent.refreshing" : "parent.refreshHints")}</button>
        {refresh === "failed" ? <p className="note">{t("parent.refreshFailed")}</p> : null}
      </div> : null}
      <div className="warnings">{warnings.map((w) => <p key={w} className="note">{serverText(w)}</p>)}</div>
      <footer className="card-foot">
        {/* One checkbox for the whole life of the card. Approved, it is display:none (r5pages.css): the
            "Approved" tag says it, and an edit takes the approval back. */}
        <label className={`approve btn btn-primary btn-adult${approved ? " is-approved" : ""}`}>
          <input type="checkbox" className="approve-box" aria-label={t("parent.checked").trim()} checked={approved}
            onChange={(e) => onApprove(e.currentTarget.checked)} />
          <IconCheck /><span>{t(approved ? "parent.approveSwitch" : "r5.prep.approve")}</span>
        </label>
        {meanings.length && approved ? <span className="meanings">{t("r5.prep.meanings", { terms: meanings.map((m) => m.term).join(", ") })}</span> : null}
        <details className="edit">
          <summary className="btn btn-stone btn-adult">{t("r5.prep.editWith")}</summary>
          <div className="edit-body">
            <Field label={t("parent.fQuestion")} value={card.question_literal} multiline speak required onWispr={markWispr}
              onCommit={(v) => { if (v.trim() !== card.question_literal) setStale(true); onEdit((c) => { c.question_literal = v; }, viaWisprRef.current); }} />
            <div className="grid2">
              <Field label={t("parent.fChoices")} value={card.tap_choices.map((c) => c.label).join(", ")}
                onCommit={(v) => onEdit((c) => {
                  c.tap_choices = list(v).slice(0, 3).map((label) => c.tap_choices.find((x) => x.label === label) || { label, icon: "star" });
                })} />
              {/* Each line is one idea the answer must contain; any word on that line counts for it. */}
              <Field label={t("parent.fWords")} value={card.concept_rubric.required.map((g) => g.join(", ")).join("\n")} multiline speak onWispr={markWispr}
                onCommit={(v) => onEdit((c) => { c.concept_rubric.required = v.split("\n").map(list).filter((g) => g.length).slice(0, 5); }, viaWisprRef.current)} />
              <Field label={t("parent.fExample")} value={ladder.rung_2_similar_example} multiline speak onWispr={markWispr}
                onCommit={(v) => onEdit((c) => { c.scaffolding_ladder.rung_2_similar_example = v; }, viaWisprRef.current)} />
              <Field label={t("parent.fStem")} value={ladder.rung_3_cloze_stem ?? ""} multiline onWispr={markWispr}
                onCommit={(v) => onEdit((c) => { c.scaffolding_ladder.rung_3_cloze_stem = v; }, viaWisprRef.current)} />
              <Field label={t("parent.fNarrow")} value={ladder.rung_3_narrow_choices.join(", ")}
                onCommit={(v) => onEdit((c) => { c.scaffolding_ladder.rung_3_narrow_choices = list(v).slice(0, 2); })} />
            </div>
            {/* Removing is kept away from the everyday controls. */}
            {onRemove ? <div className="remove-row"><button type="button" className="quiet caution" onClick={onRemove}>{t("parent.remove")}</button></div> : null}
          </div>
        </details>
        <details className="clues">
          <summary className="btn btn-stone btn-adult">{t("r5.prep.seeClues", { n: clues.length })}</summary>
          <div className="clue-list">{clues.map((c, i) => <ClueRung key={i} n={i + 1} text={c} />)}</div>
        </details>
        {onUndo && !approved ? <button type="button" className="btn btn-stone btn-adult" onClick={onUndo}>{t("r5.prep.undo")}</button> : null}
      </footer>
    </article>
  );
}
