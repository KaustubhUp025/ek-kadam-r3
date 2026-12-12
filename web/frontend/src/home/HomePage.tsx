// A1 Home and A1r Home · returning (Penpot page 10). A1r shows when there is something to resume:
// an under-16 deck on this device (Neon, 11 Dec: the button follows the deck) or, under ?demo, the
// RBI sheet at Link 3 (U3 reads GET /api/notebook → resume_sheet instead).
import { useEffect, useState, type ReactNode } from "react";
import { subjectLabel, t } from "../i18n";
import { getResume, getResumeAsync, resumeAction, SAMPLE_IDS, type Resume } from "../data";
import { useShell } from "../shell/ShellContext";
import { account } from "../lib/storage";
import { Dashboard } from "./Dashboard";
import { BtnLink, Tag } from "../ui/kit";
import { IconCamera, IconCheck, IconDoc, IconUpload, IconWave } from "../ui/icons";

function Hero() {
  return (
    <section className="home-hero" aria-labelledby="homeTitle">
      <div className="hero-copy">
        <p className="kicker">{t("r5.home.kicker")}</p>
        <h1 id="homeTitle">{t("r5.home.title")}</h1>
        <p className="lead">{t("r5.home.lead")}</p>
        <div className="row">
          <BtnLink href="#samplesTitle" variant="primary">{t("r5.home.trySample")}</BtnLink>
          <BtnLink href="/prep?add=file" variant="quiet" icon={<IconUpload />}>{t("r5.home.bringOwn")}</BtnLink>
        </div>
      </div>
      <figure className="hero-preview" aria-label={t("r5.home.previewBecomes")}>
        <div className="hp-source">
          <p className="eyebrow">{t("r5.home.previewSource")}</p>
          <p className="hp-text">{t("r5.home.previewText")}</p>
        </div>
        <p className="hp-becomes"><span aria-hidden="true" className="hp-tick" />{t("r5.home.previewBecomes")}<span aria-hidden="true" className="hp-tick" /></p>
        <div className="barcard bar-now hp-step">
          <div className="row hp-tags">
            <Tag tone="now">{t("r5.tag.linkOfNow", { n: 1, of: 4 })}</Tag>
            <span className="wf-badge"><IconWave size={18} />{t("r5.tag.wisprActive")}</span>
          </div>
          <p className="hp-q">{t("r5.home.previewQ")}</p>
          <p className="hp-typed">{t("r5.home.previewTyped")}<span className="hp-caret" aria-hidden="true" /></p>
        </div>
      </figure>
    </section>
  );
}

function SampleCard({ head, track, title, text, action, tag }: { head: ReactNode; track: string; title: string; text: string; action: ReactNode; tag?: ReactNode }) {
  return (
    <article className="sample-card">
      <div className="sc-head">{head}</div>
      <div className="sc-body">
        {tag}
        <p className="eyebrow sc-track">{track}</p>
        <h3>{title}</h3>
        <p className="sc-text">{text}</p>
        <div className="sc-action">{action}</div>
      </div>
    </article>
  );
}

function Samples({ rbiInProgress }: { rbiInProgress?: number }) {
  return (
    <div className="sample-grid">
      <SampleCard head={<><img className="sc-art" src="/static/assets/pictures/leaf.svg" alt="" width={36} height={36} /><span className="eyebrow">{t("r5.home.evsMeta")}</span></>}
        track={t("r5.home.evsTrack")} title={t("r5.home.evsTitle")} text={t("r5.home.evsText")}
        action={<BtnLink href={`/prep?sample=${SAMPLE_IDS.evs}`}>{t("r5.home.evsOpen")}</BtnLink>} />
      <SampleCard head={<ol className="sc-rail" aria-hidden="true">{["01", "02", "03", "04"].map((n, i) => <li key={n} className={i === 0 ? "on" : ""}>{n}</li>)}</ol>}
        tag={rbiInProgress ? <Tag tone="now">{t("r5.tag.inProgressLink", { n: rbiInProgress })}</Tag> : undefined}
        track={t("r5.home.rbiTrack")} title={t("r5.home.rbiTitle")} text={t("r5.home.rbiText")}
        action={<BtnLink href={`/study?sheet=${SAMPLE_IDS.rbi}${rbiInProgress ? "" : "&view=brief"}`}>{rbiInProgress ? t("r5.home.resumeLink", { n: rbiInProgress }) : t("r5.home.startBrief")}</BtnLink>} />
      <SampleCard head={<><span className="sc-math">𝑣 = 𝑢 + 𝑎𝑡</span><span className="eyebrow">{t("r5.home.kinMeta")}</span></>}
        track={t("r5.home.kinTrack")} title={t("r5.home.kinTitle")} text={t("r5.home.kinText")}
        action={<BtnLink href={`/study?sheet=${SAMPLE_IDS.kinematics}&view=brief`}>{t("r5.home.startBrief")}</BtnLink>} />
    </div>
  );
}

function ResumeCard({ r }: { r: Resume }) {
  if (r.kind === "under16") {
    const act = resumeAction(r);
    const finished = act.key === "r5.home.seeSheet";
    return (
      <section className={`barcard ${finished ? "bar-done" : "bar-now"} resume-card`} aria-labelledby="resumeTitle">
        <div className="rc-copy">
          {finished ? <Tag tone="done">{t("step.done")}</Tag> : <Tag tone="now">{t("r5.tag.inProgress")}</Tag>}
          <p className="rc-welcome">{t("r5.home.welcome")}</p>
          <h1 id="resumeTitle" className="rc-title">{t(finished ? "r5.home.u16Finished" : "r5.home.u16Resume", { title: r.subject ? subjectLabel(r.subject) : t("r5.home.evsTrack"), n: r.total })}</h1>
          <p className="muted">{t(finished ? "r5.home.u16FinishedLine" : "r5.home.u16Line")}</p>
        </div>
        <BtnLink href={act.href} variant="primary" id="resumeAction">{t(act.key, { n: act.n })}</BtnLink>
      </section>
    );
  }
  const n = r.link.link_id;
  return (
    <section className="barcard bar-now resume-card" aria-labelledby="resumeTitle">
      <div className="rc-copy">
        <Tag tone="now">{t("r5.tag.inProgress")}</Tag>
        <p className="rc-welcome">{t("r5.home.welcome")}</p>
        <h1 id="resumeTitle" className="rc-title">{t("r5.home.resumeTitle", { title: r.sheet.title.split(",")[0], n, of: r.sheet.links.length, label: r.link.label })}</h1>
        {r.lastWords ? <p className="rc-last"><span className="muted">{t("r5.home.lastWords")}</span> <q>{r.lastWords}</q></p> : null}
        <p className="muted rc-saved">{t("r5.home.savedLine", { date: r.savedOn, done: r.doneLinks.length > 1 ? `${r.doneLinks.slice(0, -1).join(", ")} ${t("r5.and")} ${r.doneLinks[r.doneLinks.length - 1]}` : r.doneLinks.join("") })}</p>
      </div>
      <BtnLink href={`/study?sheet=${r.sheet.sheet_id}`} variant="primary" id="resumeAction">{t("r5.home.resumeLink", { n })}</BtnLink>
    </section>
  );
}

export function HomePage() {
  const { lang } = useShell();
  // First paint uses what is on the device; a signed-in 16+ sheet then comes from the server (B4).
  const [resume, setResume] = useState<Resume | null>(() => getResume(lang));
  useEffect(() => {
    let live = true;
    const local = getResume(lang);
    setResume(local);
    // Signed in, the server may hold a newer 16+ sheet than the deck on this device: ask it either way.
    if (!local || account()) void getResumeAsync(lang).then((r) => { if (live && r) setResume(r); });
    return () => { live = false; };
  }, [lang]);
  const signedIn = Boolean(account());
  const rbiAt = resume?.kind === "16plus" && resume.sheet.sheet_id === SAMPLE_IDS.rbi ? resume.link.link_id : undefined;
  return (
    <div className="home">
      {signedIn ? <Dashboard /> : null}
      {resume ? <ResumeCard r={resume} /> : signedIn ? null : <Hero />}
      <section className="home-samples" aria-labelledby="samplesTitle">
        <h2 id="samplesTitle" tabIndex={-1}>{resume ? t("r5.home.orNew") : t("r5.home.samplesTitle")}</h2>
        <Samples rbiInProgress={rbiAt} />
      </section>
      {(
        <div className="home-pair">
          <section className="info-card" aria-labelledby="ownTitle">
            <h2 id="ownTitle">{t("r5.home.ownTitle")}</h2>
            <p className="muted">{t("r5.home.ownText")}</p>
            <div className="row">
              <BtnLink href="/prep?add=photo" variant="quiet" icon={<IconCamera />}>{t("r5.home.photo")}</BtnLink>
              <BtnLink href="/prep?add=file" variant="quiet" icon={<IconUpload />}>{t("r5.home.upload")}</BtnLink>
              <BtnLink href="/prep?add=text" variant="quiet" icon={<IconDoc />}>{t("r5.home.paste")}</BtnLink>
            </div>
          </section>
          <section className="info-card" aria-labelledby="waysTitle">
            <h2 id="waysTitle">{t("r5.home.waysTitle")}</h2>
            <h3>{t("r5.home.wayU16")}</h3>
            <p className="muted">{t("r5.home.wayU16Text")}</p>
            <h3>{t("r5.home.way16")}</h3>
            <p className="muted">{t("r5.home.way16Text")}</p>
          </section>
        </div>
      )}
      {(
        <ul className="home-promises">
          {([["r5.home.p1", "r5.home.p1Text"], ["r5.home.p2", "r5.home.p2Text"], ["r5.home.p3", "r5.home.p3Text"]] as const).map(([h, p]) => (
            <li key={h}><IconCheck /><div><b>{t(h)}</b><p className="muted">{t(p)}</p></div></li>
          ))}
        </ul>
      )}
    </div>
  );
}
