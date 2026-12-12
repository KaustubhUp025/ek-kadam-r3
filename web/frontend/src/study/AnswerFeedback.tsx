// The next step after "Check my update": fixed lines only, chosen by what the answer meant (Neon, 12 Dec).
// Listen reads exactly the lines on the card: in Gemini's voice for a learner's own sheet (if they said yes to Google
// at the start), from a recorded clip on the samples, else in the browser's voice.
import { useEffect, useState } from "react";
import type { AnswerCheck } from "../data/answers";
import type { SpeakRef } from "../lib/sheets";
import { IDEA_VOICE } from "./ideaSpeech";
import { useSpeech } from "../hooks/useSpeech";
import { t } from "../i18n";
import { saveSettings, settings } from "../lib/storage";
import { Btn } from "../ui/kit";
import { IconSpeaker } from "../ui/icons";

export function feedbackLines(check: AnswerCheck, step: string): string[] {
  const hint = check.hint ? t("r5.fb.hint", { hint: check.hint }) : "";
  const [a, b] = check.matchedLabels;
  const lines = {
    DONT_KNOW: [t("r5.fb.dontKnow"), hint, check.starter ? t("r5.fb.starter", { starter: check.starter }) : ""],
    PARTIAL: [a ? t("r5.fb.partial", { label: check.matchedLabels.join(", ") }) : t("r5.fb.partialPlain"), hint],
    OFF_TOPIC: [t("r5.fb.offTopic", { step }), hint],
    // One calm line: no hint, no starter, no question. What to do next is the buttons' job (Neon, 12 Dec).
    DISTRESS: [t("r5.fb.distress")],
    SAFETY: [t("r5.fb.safety")],
    QUESTION: [check.fact ? t("r5.fb.fact", { fact: check.fact }) : t("r5.fb.question"), hint],
    COMPLETE: [b ? t("r5.fb.done2", { a, b }) : a ? t("r5.fb.done1", { a }) : t("r5.fb.done")],
  }[check.intent];
  return lines.filter(Boolean);
}

export function AnswerFeedback({ check, step, voice, last, onStarter, onAdd, onClear, onBack, onAskDoubt, onShowStep, onNext, onBreak, onStop, onKeep }: {
  check: AnswerCheck; step: string; voice?: SpeakRef; /** this was the last link: "next" leads to the draft */ last?: boolean;
  onStarter: (starter: string) => void; onAdd: () => void; onClear: () => void;
  onBack: () => void; onAskDoubt?: () => void; onShowStep: () => void; onNext: () => void;
  onBreak?: () => void; onStop?: () => void; onKeep?: () => void }) {
  const speaker = useSpeech();
  const [auto, setAuto] = useState(() => settings().readReplies === true);
  const lines = check.lines?.length ? check.lines : feedbackLines(check, step);
  const spoken = lines.join(" ");
  const listen = () => void speaker.play(spoken, { who: IDEA_VOICE, ref: voice });

  // Never on its own unless the learner asked for it, and never on a line about feeling overwhelmed.
  const calm = check.intent === "DISTRESS" || check.intent === "SAFETY";
  useEffect(() => { if (auto && !calm) listen(); return () => speaker.stop(); }, [check]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const at = e.target as HTMLElement;
      if (e.key.toLowerCase() !== "r" || e.ctrlKey || e.metaKey || e.altKey || at.closest?.("input, textarea, [contenteditable]")) return;
      listen();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [speaker, spoken]);

  const toggleAuto = () => { saveSettings({ readReplies: !auto }); setAuto(!auto); if (auto) speaker.stop(); };

  return (
    <div className={`barcard reflection fb ${check.intent === "COMPLETE" ? "bar-done refl-ok" : "bar-now refl-missing"}`} role="status" data-intent={check.intent}>
      {lines.map((line, i) => <p key={i} className={i ? "fb-line" : "refl-head fb-head"}>{line}</p>)}
      <div className="row fb-actions">
        {check.intent === "DONT_KNOW" && check.starter
          ? <Btn variant="primary" onPress={() => onStarter(check.starter)}>{t("r5.fb.useStarter")}</Btn> : null}
        {check.intent === "DONT_KNOW" ? <Btn variant="outline" onPress={onShowStep}>{t("r5.fb.showStep")}</Btn> : null}
        {check.intent === "PARTIAL" ? <Btn variant="primary" onPress={onAdd}>{t("r5.fb.add")}</Btn> : null}
        {check.intent === "OFF_TOPIC" ? <Btn variant="primary" onPress={onClear}>{t("r5.fb.clear")}</Btn> : null}
        {check.intent === "QUESTION" && onAskDoubt
          ? <Btn variant="primary" onPress={onAskDoubt}>{t("r5.fb.askDoubt")}</Btn> : null}
        {check.intent === "QUESTION" || (check.intent === "DONT_KNOW" && !check.starter)
          ? <Btn variant="outline" onPress={onBack}>{t("r5.fb.back")}</Btn> : null}
        {calm ? <>
          {onBreak ? <Btn variant="primary" onPress={onBreak}>{t("r5.child.break")}</Btn> : null}
          {onStop ? <Btn variant="outline" onPress={onStop}>{t("r5.fb.stopToday")}</Btn> : null}
          {onKeep ? <Btn variant="link" onPress={onKeep}>{t("r5.fb.keepGoing")}</Btn> : null}
        </> : null}
        {check.intent === "COMPLETE" ? <>
          <Btn variant="primary" onPress={onNext}>{t(last ? "r5.fb.toDraft" : "r5.fb.next")}</Btn>
          <Btn variant="outline" onPress={onShowStep}>{t("r5.fb.showStep")}</Btn>
        </> : null}
        <Btn variant="outline" icon={<IconSpeaker />} onPress={listen}>{t("r5.fb.listen")}</Btn>
      </div>
      <label className="fb-auto"><input type="checkbox" checked={auto} onChange={toggleAuto} /> {t("r5.fb.auto")}</label>
    </div>
  );
}
