// Blocs du dossier du patient, utilisés dans les conversations : examen, comparaison, évolution, résumé, contrôle.
// Un examen en attente n'affiche jamais de résultat : seulement l'image envoyée et l'état de la demande.
import { useState } from "react";
import { GRADES } from "./shared.js";
import { Evolution, dFr, evolution } from "./Doctor.jsx";
import { buildReport } from "./report.js";
import { getLang, tr } from "./lang.js";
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
export const verdictOf = (e) => `${tr(e.final_detected ? "Signes de rétinopathie" : "Pas de signe de rétinopathie")}${e.final_grade ? ` · ${tr(GRADES[e.final_grade].name)}` : ""}`;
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

export function ExamCard({ id, data }) {
  const [view, setView] = useState("image");
  const [err, setErr] = useState(false);
  const e = data.exams.find((x) => x.id === id);
  if (!e) return <p className="muted">Cet examen n'est plus disponible dans votre dossier.</p>;
  const done = e.status !== "pending";
  const pdf = () => { setErr(false); printReport(e, data.record).catch(() => setErr(true)); };
  return (
    <article className="xcard">
      <div className="xpic">
        <img src={view === "cam" && done ? `/api/portal/exams/${id}/gradcam` : `/api/portal/timeline/${id}/image`} alt={tr("Examen du {d}", { d: dFr(e.exam_date) })} />
        {done && (
          <div className="seg">
            <button className={view === "image" ? "on" : ""} aria-pressed={view === "image"} onClick={() => setView("image")}>Image</button>
            <button className={view === "cam" ? "on" : ""} aria-pressed={view === "cam"} onClick={() => setView("cam")}>Grad-CAM</button>
          </div>
        )}
      </div>
      <div className="xinfo">
        <p className="muted">{dFr(e.exam_date)} · {tr(e.eye)}</p>
        {done ? (
          <>
            <h4>{verdictOf(e)}</h4>
            <p className="xstate ok"><Icon name="check" />{tr("Validé par {n}", { n: e.reviewed_by })}</p>
            {e.final_grade != null && <Severity idx={e.final_grade} />}
            {view === "cam" && <p className="muted small">Les couleurs montrent ce que l'IA a regardé. Ce n'est pas la preuve d'une lésion.</p>}
            {e.final_grade != null && <p>{MEANING[e.final_grade]} {NEXT[e.final_grade]}</p>}
            {e.final_grade == null && <p>Demandez à votre médecin d'expliquer ce résultat.</p>}
            <DoctorNotes list={e.messages} />
            <button className="secondary auto" onClick={pdf}><Icon name="reports" />Rapport PDF</button>
            {err && <p className="error" role="alert">Le rapport n'a pas pu être préparé. Réessayez.</p>}
          </>
        ) : (
          <>
            <h4>En attente du médecin</h4>
            <p>Votre image est analysée et transmise au médecin. Le résultat s'affichera ici dès qu'il l'aura validé.</p>
          </>
        )}
      </div>
    </article>
  );
}

const ADVICE = { worse: "Parlez-en rapidement à votre médecin.", better: "Poursuivez le suivi prévu avec votre médecin.",
  same: "Poursuivez le suivi prévu avec votre médecin.", unknown: "Demandez l'avis de votre médecin." };
export function PairCard({ pair, data }) {
  const [a, b] = pair.map((id) => data.exams.find((x) => x.id === id && x.status !== "pending"));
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
            <figcaption><b>{dFr(e.exam_date)}</b><br />{verdictOf(e)}{e.final_grade != null ? ` · ${e.final_grade} / 4` : ""}</figcaption>
          </figure>
        ))}
      </div>
    </div>
  );
}

export function EvolutionCard({ data }) {
  const done = data.exams.filter((e) => e.status !== "pending");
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
  const { patient: p, followup } = data.record, done = data.exams.filter((e) => e.status !== "pending"), waiting = data.exams.length - done.length;
  const last = (k) => [...data.measures].reverse().find((m) => m[k] != null);
  const h = last("hba1c"), t = last("systolic"), note = done.flatMap((e) => e.messages).sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  const eyes = [...new Set(done.map((e) => e.eye))].map((eye) => done.filter((e) => e.eye === eye).at(-1));
  const rows = [
    ["Année de naissance", p.birth_year], ["Diabète", p.diabetes && tr(p.diabetes)], ["Diabétique depuis", p.diabetes_since],
    ...eyes.map((e) => [e.eye, `${verdictOf(e)} (${dFr(e.exam_date)})`]),
    ["Images en attente", waiting || null], ["HbA1c", h && `${num(h.hba1c)} % (${dFr(h.day)})`], ["Tension", t && `${t.systolic}/${t.diastolic} mmHg (${dFr(t.day)})`],
    ["Prochain contrôle", followup ? dFr(followup.due_date) : tr("non programmé")],
  ].filter(([, v]) => v);
  return (
    <div className="summary">
      <dl>{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      {!done.length && <p>Aucun résultat validé par le médecin pour le moment.</p>}
      {note && <DoctorNotes list={[note]} />}
    </div>
  );
}
