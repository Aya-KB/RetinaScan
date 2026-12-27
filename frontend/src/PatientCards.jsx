// Blocs du dossier du patient, utilisés dans les conversations : examen, comparaison, évolution, résumé, contrôle.
// Une image envoyée par le patient montre le résultat de l'IA, toujours présenté comme non vérifié tant que le médecin n'a pas répondu.
import { useState } from "react";
import { GRADES, api } from "./shared.js";
import { Evolution, dFr, evolution, finalOf } from "./Doctor.jsx";
import { buildReport } from "./report.js";
import { ask, getLang, tr } from "./lang.js";
import { Icon, Severity } from "./ui.jsx";

const MEANING = [
  "Le médecin n'a pas vu de signe de la maladie sur cette image.",
  "Les petits vaisseaux de la rétine montrent de premiers signes discrets.",
  "Plusieurs petits vaisseaux de la rétine sont abîmés.",
  "Beaucoup de vaisseaux sont abîmés : la rétine reçoit moins bien le sang.",
  "De nouveaux vaisseaux fragiles se forment dans l'œil et peuvent saigner.",
];
const NEXT = [
  "Continuez les contrôles réguliers, même si vous voyez bien.",
  "Parlez-en à votre médecin et respectez la date du prochain contrôle.",
  "Une consultation chez l'ophtalmologue est recommandée.",
  "Prenez rapidement rendez-vous chez l'ophtalmologue.",
  "Consultez l'ophtalmologue en urgence.",
];
// Le patient connaît le résultat : avis du médecin, ou résultat de l'IA pour une image qu'il a envoyée
export const hasResult = (e) => e.status !== "pending" || e.ai_detected != null;
export const verdictOf = (e) => {
  const f = finalOf(e);
  if (!f.reviewed && e.ai_discordant) return tr("Résultat incertain");
  return `${tr(f.detected ? "Signes de rétinopathie" : "Pas de signe de rétinopathie")}${f.grade ? ` · ${tr(GRADES[f.grade].name)}` : ""}`;
};
// Dossier et examens réunis : un examen vérifié garde aussi les messages et le nom du médecin
export async function loadRecord() {
  const [record, timeline] = await Promise.all([api("/portal/record"), api("/portal/timeline")]);
  return { record, exams: timeline.map((e) => ({ messages: [], ...e, ...record.exams.find((x) => x.id === e.id) })) };
}
const num = (v) => (getLang() === "fr" ? String(v).replace(".", ",") : String(v));

// Le navigateur ouvre sa fenêtre d'impression, où « Enregistrer au format PDF » crée le fichier
export async function printReport(exam, record) {
  const html = await buildReport({ ...exam, patient: record.patient, clinic: record.clinic, reviews: [], comments: exam.messages.map((m) => ({ doctor: m.doctor, created_at: m.created_at, text: m.text })), ai: {} }, true);
  document.getElementById("report-print")?.remove();
  const f = document.createElement("iframe");
  f.id = "report-print"; f.title = "PDF"; f.setAttribute("aria-hidden", "true"); f.srcdoc = html;
  f.onload = () => { f.contentWindow.focus(); f.contentWindow.print(); };
  document.body.appendChild(f);
}

export function DoctorNotes({ list }) {
  if (!list?.length) return null;
  return <div className="doc-note">{list.map((m, i) => <p key={i} translate="no"><b>{m.doctor} :</b> {m.text}</p>)}</div>;
}

// Vérification par le médecin : facultative, demandée par le patient, annulable tant que le médecin n'a pas répondu
export function AskDoctor({ e, onChange }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  if (e.status !== "pending" || !e.mine) return null;
  const send = async (on) => {
    if (!on && !ask("Annuler la demande ? Le résultat de l'IA reste dans votre dossier.")) return;
    setBusy(true); setErr(null);
    try { await api(`/portal/timeline/${e.id}/ask`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ on }) }); await onChange?.(); }
    catch (x) { setErr(x.message); } finally { setBusy(false); }
  };
  return (
    <div className="ask-doc">
      {e.asked ? (
        <><p><Icon name="check" /><b>Demande envoyée au médecin</b></p><p className="muted small">Son avis s'affichera ici dès qu'il aura répondu.</p><button className="link" disabled={busy} onClick={() => send(false)}>Annuler la demande</button></>
      ) : (
        <><button className="primary auto" disabled={busy} onClick={() => send(true)}>Demander la vérification du médecin</button><p className="muted small">C'est facultatif. Votre médecin voit aussi cette image dans votre dossier, mais il ne la vérifie que si vous le demandez.</p></>
      )}
      {err && <p className="error" role="alert">{err}</p>}
    </div>
  );
}

export function ExamCard({ id, data, onChange }) {
  const [view, setView] = useState("image");
  const [err, setErr] = useState(false);
  const e = data.exams.find((x) => x.id === id);
  if (!e) return <p className="muted">Cet examen n'est plus disponible dans votre dossier.</p>;
  const shown = hasResult(e), f = finalOf(e), ai = !f.reviewed, unsure = ai && (e.ai_discordant || e.unsure);
  const pdf = () => { setErr(false); printReport(e, data.record).catch(() => setErr(true)); };
  return (
    <article className="xcard">
      <div className="xpic">
        <img src={view === "cam" && shown ? `/api/portal/exams/${id}/gradcam` : `/api/portal/timeline/${id}/image`} alt={tr("Examen du {d}", { d: dFr(e.exam_date) })} />
        {shown && (
          <div className="seg">
            <button className={view === "image" ? "on" : ""} aria-pressed={view === "image"} onClick={() => setView("image")}>Image</button>
            <button className={view === "cam" ? "on" : ""} aria-pressed={view === "cam"} onClick={() => setView("cam")}>Grad-CAM</button>
          </div>
        )}
      </div>
      <div className="xinfo">
        <p className="muted">{dFr(e.exam_date)} · {tr(e.eye)}</p>
        {shown ? (
          <>
            <h4>{verdictOf(e)}</h4>
            {ai ? <p className="xstate byai"><Icon name="info" />Résultat de l'IA, non vérifié par un médecin</p>
              : <p className="xstate ok"><Icon name="check" />{tr(e.status === "corrected" ? "Corrigé par {n}" : "Validé par {n}", { n: e.reviewed_by })}</p>}
            {f.grade != null && <Severity idx={f.grade} />}
            {view === "cam" && <p className="muted small">Les couleurs montrent ce que l'IA a regardé. Ce n'est pas la preuve d'une lésion.</p>}
            {f.grade != null && <p>{ai && f.grade === 0 ? "L'IA n'a pas détecté de signe de la maladie sur cette image." : MEANING[f.grade]} {NEXT[f.grade]}</p>}
            {f.grade == null && !ai && <p>Demandez à votre médecin d'expliquer ce résultat.</p>}
            {unsure && <p className="xwarn">L'IA hésite sur cette image. Demandez la vérification du médecin.</p>}
            {ai && e.bad_photo && <p className="xwarn">La photo semble de mauvaise qualité : le résultat est moins fiable. Essayez avec une photo plus nette.</p>}
            {ai && !unsure && <p className="muted small">L'IA peut se tromper et manquer une maladie. Ce résultat n'est pas un diagnostic.</p>}
            <DoctorNotes list={e.messages} />
            <AskDoctor e={e} onChange={onChange} />
            <button className="secondary auto" onClick={pdf}><Icon name="reports" />Rapport PDF</button>
            {err && <p className="error" role="alert">Le rapport n'a pas pu être préparé. Réessayez.</p>}
          </>
        ) : (
          <>
            <h4>En attente du médecin</h4>
            <p>Votre médecin a ajouté cet examen. Le résultat s'affichera ici dès qu'il l'aura validé.</p>
          </>
        )}
      </div>
    </article>
  );
}

const ADVICE = { worse: "Parlez-en rapidement à votre médecin.", better: "Poursuivez le suivi prévu avec votre médecin.",
  same: "Poursuivez le suivi prévu avec votre médecin.", unknown: "Demandez l'avis de votre médecin." };
export function PairCard({ pair, data }) {
  const [a, b] = pair.map((id) => data.exams.find((x) => x.id === id && hasResult(x)));
  if (!a || !b) return <p className="muted">Cette comparaison n'est plus disponible.</p>;
  const ev = evolution(a, b);
  return (
    <div className="xpair">
      <b>{b.eye}</b>
      <p className={`evo-banner ${ev.tone}`}>{ev.text}. {tr(ADVICE[ev.tone])}</p>
      <div className="cmp-grid">
        {[a, b].map((e) => (
          <figure key={e.id}>
            <img src={`/api/portal/timeline/${e.id}/image`} alt={tr("Examen du {d}", { d: dFr(e.exam_date) })} />
            <figcaption><b>{dFr(e.exam_date)}</b><br />{verdictOf(e)}{finalOf(e).grade != null ? ` · ${finalOf(e).grade} / 4` : ""}</figcaption>
          </figure>
        ))}
      </div>
    </div>
  );
}

export function EvolutionCard({ data }) {
  const done = data.exams.filter(hasResult);
  return [...new Set(done.map((e) => e.eye))].map((eye) => <Evolution key={eye} exams={done.filter((e) => e.eye === eye)} />);
}

export function NextVisit({ next }) {
  if (!next) return <p>Aucun contrôle n'est programmé pour le moment. Demandez à votre médecin quand revenir.</p>;
  return (
    <div className={`next-visit ${next.state}`}>
      <b>{tr(next.state === "overdue" ? "Contrôle en retard" : "Prochain contrôle")} : {dFr(next.due_date)}</b>
      <p>{next.state === "overdue" ? "Prenez rendez-vous dès que possible." : "Un contrôle régulier est important même si vous voyez bien."}</p>
      {next.note && <p>{tr("Consigne :")} <span translate="no">{next.note}</span></p>}
      <a className="link" href="/api/portal/followup.ics" download>Ajouter à mon agenda</a>
    </div>
  );
}

export function Summary({ data }) {
  const { patient: p, followup } = data.record, done = data.exams.filter(hasResult), waiting = data.exams.filter((e) => e.asked).length;
  const last = (k) => [...data.measures].reverse().find((m) => m[k] != null);
  const h = last("hba1c"), t = last("systolic"), note = done.flatMap((e) => e.messages).sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  const eyes = [...new Set(done.map((e) => e.eye))].map((eye) => done.filter((e) => e.eye === eye).at(-1));
  const rows = [
    ["Année de naissance", p.birth_year], ["Diabète", p.diabetes && tr(p.diabetes)], ["Diabétique depuis", p.diabetes_since],
    ...eyes.map((e) => [e.eye, `${verdictOf(e)} (${dFr(e.exam_date)}${finalOf(e).reviewed ? "" : `, ${tr("IA, non vérifié")}`})`]),
    ["Vérifications demandées", waiting || null], ["HbA1c", h && `${num(h.hba1c)} % (${dFr(h.day)})`], ["Tension", t && `${t.systolic}/${t.diastolic} mmHg (${dFr(t.day)})`],
    ["Prochain contrôle", followup ? dFr(followup.due_date) : tr("non programmé")],
  ].filter(([, v]) => v);
  return (
    <div className="summary">
      <dl>{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      {!done.length && <p>Aucun résultat pour le moment.</p>}
      {note && <DoctorNotes list={[note]} />}
    </div>
  );
}
