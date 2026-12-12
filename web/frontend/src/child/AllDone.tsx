// A4 "All done" and A4s "Saved for your grown-up" (r5). Shown on /child when the last question is passed:
// the learner's own words, question by question, and a hand-back line. A question with no answer waits
// ("Pick this up next time. Nothing is lost."): no score, no red, no count of what is missing beyond the words.
import { t } from "../i18n";
import type { Card } from "../lib/storage";
import { BtnLink } from "../ui/kit";
import { IconCheck, IconDoc, IconSpeaker } from "../ui/icons";
import { SafeButton } from "./SafeButton";

export const IconBookmark = ({ size = 20 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"
    strokeLinejoin="round" aria-hidden="true" focusable="false"><path d="M7 4h10v16l-5-4-5 4z" /></svg>
);

const list = (ns: number[]) => ns.map((n) => n + 1).join(` ${t("r5.and")} `);

/** One piece of "Listen to my work": a question (own: false) or the learner's answer to it (own: true). A
 *  waiting line has no index, so it is never sent for the live voice. */
export interface ListenPart { text: string; index?: number; own?: boolean }

export function AllDone({ deck, answers, adult, onListen }: { deck: Card[]; answers: string[]; adult: boolean;
  onListen?: (parts: ListenPart[]) => void }) {
  const waiting = deck.map((_, i) => i).filter((i) => !answers[i]?.trim());
  const done = deck.length - waiting.length;
  const some = waiting.length > 0;
  const said: ListenPart[] = deck.flatMap((c, i) => [
    { text: t("r5.done.qLine", { n: i + 1, q: c.question_literal }), index: i },
    answers[i]?.trim() ? { text: answers[i], index: i, own: true } : { text: t("r5.done.waiting") },
  ]);
  return (
    <div className="desk all-done" data-register={adult ? "older" : "under16"}>
      <nav className="steps" aria-label={t(some ? "r5.done.someN" : "r5.done.allN", { n: deck.length, a: done, w: waiting.length })}>
        <ol className="track" id="track">
          {deck.map((_, i) => (
            <li key={i} className={waiting.includes(i) ? "" : "done"}><b>{i + 1}</b></li>))}
        </ol>
        <p className={`done-count${some ? " some" : ""}`}>{t(some ? "r5.done.someN" : "r5.done.allN", { n: deck.length, a: done, w: waiting.length })}</p>
      </nav>
      <section className="desk-card" aria-labelledby="doneTitle">
        <div className="done-head">
          <span className={`done-mark${some ? " some" : ""}`} aria-hidden="true">{some ? <IconBookmark /> : <IconCheck />}</span>
          <div>
            <h1 id="doneTitle" className="done-title">{t(some ? "r5.done.savedTitle" : "r5.done.title")}</h1>
            <p className="done-sub">{some
              ? t(waiting.length === 1 ? "r5.done.savedSubOne" : "r5.done.savedSubMany", { a: done, n: deck.length, q: list(waiting) })
              : (deck.length === 1 ? t("r5.done.subOne") : t("r5.done.sub", { n: deck.length }))}</p>
          </div>
        </div>
        <h2 className="done-said">{t("r5.done.said")}</h2>
        <ol className="said-list">
          {deck.map((c, i) => (
            <li key={c.card_id ?? i} className={`said ${waiting.includes(i) ? "said-wait" : "said-done"}`}>
              <p className="said-q">{t("r5.done.qLine", { n: i + 1, q: c.question_literal })}</p>
              {answers[i]?.trim()
                ? <p className="said-a">“{answers[i]}”</p>
                : <p className="said-wait-line"><span className="tag tag-clue-outline">{t("r5.done.waiting")}</span>
                  {t("r5.done.waitingNote")}</p>}
            </li>))}
        </ol>
        {onListen ? <div><SafeButton className="tint listen-work" onPress={() => onListen(said)}><IconSpeaker /><span>{t("r5.done.listen")}</span></SafeButton></div> : null}
      </section>
      <p className="hand-back">{t("r5.done.handBack")}</p>
      <div><BtnLink href="/sheet" variant="stone" size="adult" icon={<IconDoc />}>{t("r5.done.sheet")}</BtnLink></div>
    </div>
  );
}
