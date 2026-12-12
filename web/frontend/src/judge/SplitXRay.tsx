// A9 "Guided child: split X-Ray" (r5). Left: the child's screen exactly as A3b draws it (a picture, inert).
// Right: what happened underneath, read only from JudgeTelemetry (GET /judge/telemetry/{id}, Part 2).
// Without data the pane says so; the A9 example numbers appear only under ?demo and are captioned as an example.
import { useEffect, useState } from "react";
import { t } from "../i18n";
import { isDemo, loadJudgeTelemetry } from "../data";
import type { JudgeTelemetry } from "../lib/workbook";
import { PauseMeter } from "../ui/kit";
import { IconCheck, IconSpeaker, IconWave } from "../ui/icons";

const kind = (rung: number) => t(rung <= 1 ? "r5.clue.kind1" : rung === 2 ? "r5.clue.kind2" : "r5.clue.kind3");

export function xrayRows(d: JudgeTelemetry, demo: boolean = isDemo()): { title: string; sub: string; value: string }[] {
  return [
    { title: t("r5.xray.original"), sub: t(demo ? "r5.xray.originalSub" : "r5.xray.originalSubLive"), value: t(d.name_hidden ? "r5.xray.nameHidden" : "r5.xray.nameShown") },
    { title: t("r5.xray.contract"), sub: t("r5.xray.contractSub"), value: d.question_count === 1 ? t("r5.xray.questionsOne") : t("r5.xray.questions", { n: d.question_count }) },
    { title: t("r5.xray.silence"), sub: t("r5.xray.silenceSub"), value: t("r5.xray.seconds", { s: (d.max_silence_ms / 1000).toFixed(1) }) },
    { title: t("r5.xray.leak"), sub: d.leak_blocks ? t("r5.xray.leakSubHeld", { n: d.leak_blocks }) : t("r5.xray.leakSub"),
      value: t("r5.xray.checks", { n: d.leak_checks }) },
    { title: t("r5.xray.rung"), sub: d.max_clue_rung ? kind(d.max_clue_rung) : t("r5.xray.rungNoneSub"),
      value: d.max_clue_rung ? t("r5.tag.clueOf", { n: d.max_clue_rung, of: 3 }) : t("r5.xray.rungNone") },
    { title: t("r5.xray.audio"), sub: t("r5.xray.audioSub"),
      value: t(d.audio_deleted === null ? "r5.xray.audioNone" : d.audio_deleted ? "r5.xray.audioDeleted" : "r5.xray.audioKept") },
  ];
}

export function SplitXRay() {
  const [data, setData] = useState<JudgeTelemetry | null>(null);
  useEffect(() => { let on = true; void loadJudgeTelemetry().then((d) => { if (on) setData(d); }); return () => { on = false; }; }, []);
  // B12: the picture follows the deepest clue the real session reached, and says it is an example screen.
  const rung = Math.min(3, Math.max(1, data?.max_clue_rung ?? 1));
  const [qBefore, qAfter] = t("r5.xray.sampleQ").split("{word}");
  return (
    <div className="xray-split">
      <section className="xray-child" aria-labelledby="xrayChildTitle">
        <h2 id="xrayChildTitle" className="xray-label">{t("r5.xray.childSees")}</h2>
        <p className="xray-caption">{t("r5.xray.exampleScreen")}</p>
        {/* A still picture of A3b: nothing in it can be pressed. */}
        <div className="xray-frame" inert>
          <ol className="xray-steps" aria-hidden="true">
            <li className="now"><b>1</b> · {t("step.now")}</li><li><b>2</b> · {t("r5.tag.next")}</li><li><b>3</b> · {t("r5.child.last")}</li>
          </ol>
          <div className="desk-card">
            <p className="question">{qBefore}<u>{t("r5.xray.sampleWord")}</u>{qAfter}</p>
            <div className="row tools"><span className="btn btn-outline btn-learner"><IconSpeaker /><span>{t("child.read")}</span></span>
              <span className="tools-help">{t("r5.child.tapWords")}</span></div>
            <div className="clue-callout" data-rung={rung}>
              <p className="clue-head"><span className="tag tag-clue-outline">{t("r5.tag.clueOf", { n: rung, of: 3 })}</span><span className="clue-kind">{kind(rung)}</span></p>
              <p>{rung === 1 ? t("r5.clue.look", { words: t("r5.xray.sampleMarks") }) : t("child.hint2Default")}</p>
            </div>
            <div className="paper xray-words">
              <div className="paper-head"><span>{t("child.yourWords")}</span>
                <span className="state-word listening-badge"><IconWave size={18} />{t("r5.child.listeningPrivate")}</span></div>
              <p className="xray-said">{t("r5.xray.sampleSaid")}</p>
            </div>
            <p className="pause-line"><PauseMeter ticks={3} />{t("r5.voice.listenHelp")}</p>
            <span className="btn btn-primary btn-learner"><IconCheck /><span>{t("r5.child.saveAnswer")}</span></span>
          </div>
        </div>
      </section>
      <section className="xray-under" aria-labelledby="xrayUnderTitle">
        <h2 id="xrayUnderTitle" className="xray-label">{t("r5.xray.underneath")}</h2>
        {data ? <>
          {isDemo() ? <p className="xray-caption">{t("r5.xray.demoCaption")}</p> : null}
          <ul className="xray-rows">
            {xrayRows(data).map((r) => (
              <li key={r.title} className="xray-row"><div><p className="xray-title">{r.title}</p><p className="xray-sub">{r.sub}</p></div>
                <p className="xray-value">{r.value}</p></li>))}
          </ul>
        </> : <p className="xray-empty">{t("r5.xray.empty")}</p>}
      </section>
    </div>
  );
}
