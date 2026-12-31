// Blocs du dossier du patient, examen, compte rendu, messages du médecin, demande de vérification.
// Une image envoyée par le patient montre le résultat de l'IA, toujours présenté comme non vérifié tant que le médecin n'a pas répondu.
import { useState } from "react";
import { GRADES, MEANING, NEXT, api } from "./shared.js";
import { dFr, finalOf } from "./Doctor.jsx";
import { buildReport } from "./report.js";
import { ask, tr } from "./lang.js";
import { Icon, Severity } from "./ui.jsx";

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

// Le navigateur ouvre sa fenêtre d'impression, où « Enregistrer au format PDF » crée le fichier
export async function printReport(exam, record, history) {
  const html = await buildReport({ ...exam, patient: record.patient, clinic: record.clinic, reviews: [], comments: exam.messages, followup: record.followup, history }, true);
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
    if (!on && !ask("Annuler la demande ? Le résultat reste dans votre dossier.")) return;
    setBusy(true); setErr(null);
    try { await api(`/portal/timeline/${e.id}/ask`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ on }) }); await onChange?.(); }
    catch (x) { setErr(x.message); } finally { setBusy(false); }
  };
  return (
    <div className="ask-doc">
      {e.asked ? (
        <><p><Icon name="check" /><b>Demande envoyée au médecin</b></p><p className="muted small">Son avis s'affichera ici dès qu'il aura répondu.</p><button className="link" disabled={busy} onClick={() => send(false)}>Annuler la demande</button></>
      ) : (
        <><button className="primary auto" disabled={busy} onClick={() => send(true)}>Demander la vérification du médecin</button><p className="muted small">Votre médecin ne voit pas cette image tant que vous ne demandez pas sa vérification.</p></>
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
  const pdf = () => { setErr(false); printReport(e, data.record, data.exams).catch(() => setErr(true)); };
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
            {ai ? <p className="xstate byai"><Icon name="info" />Analyse automatique, pas encore vérifiée par un médecin</p>
              : <p className="xstate ok"><Icon name="check" />{tr(e.status === "corrected" ? "Corrigé par {n}" : "Validé par {n}", { n: e.reviewed_by })}</p>}
            {f.grade != null && <Severity idx={f.grade} />}
            {view === "cam" && <p className="muted small">Les couleurs montrent les zones qui ont compté dans l'analyse. Ce n'est pas la preuve d'une lésion.</p>}
            {f.grade != null && <p>{ai && f.grade === 0 ? "Aucun signe de la maladie n'a été détecté sur cette image." : MEANING[f.grade]} {NEXT[f.grade]}</p>}
            {f.grade == null && !ai && <p>Demandez à votre médecin d'expliquer ce résultat.</p>}
            {unsure && <p className="xwarn">Cette image est difficile à analyser. Demandez la vérification du médecin.</p>}
            {ai && e.bad_photo && <p className="xwarn">La photo semble de mauvaise qualité : le résultat est moins fiable. Essayez avec une photo plus nette.</p>}
            {ai && !unsure && <p className="muted small">L'analyse peut se tromper et manquer une maladie. Ce résultat n'est pas un diagnostic.</p>}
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
