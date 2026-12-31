// « Mon dossier médical » : informations, suivi, état des yeux et avis du médecin, sur une page à lire ou à imprimer. Examens et mesures ont leurs onglets.
import { useEffect, useRef, useState } from "react";
import { GRADES, api } from "./shared.js";
import { tr } from "./lang.js";
import { Loading } from "./ui.jsx";
import { dFr, dtFr, finalOf } from "./Doctor.jsx";
import { hasResult, loadRecord, verdictOf } from "./PatientCards.jsx";
import { printPage } from "./report.js";
import { whenFr } from "./Visits.jsx";

const Info = ({ rows }) => <table className="d-info"><tbody>{rows.map(([k, v]) => <tr key={k}><th scope="row">{k}</th><td translate="no">{v || "–"}</td></tr>)}</tbody></table>;

export default function Dossier({ user, go, onLogout }) {
  const [d, setD] = useState(null);      // { record, exams, visits }
  const [err, setErr] = useState(null);
  const box = useRef(null);
  useEffect(() => {
    Promise.all([loadRecord(), api("/portal/appointments")])
      .then(([r, v]) => setD({ ...r, visits: v.items })).catch((e) => (e.status === 401 ? onLogout() : setErr(e.message)));
  }, []);
  if (!d) return err ? <p className="error doc-msg">{err}</p> : <Loading />;
  const { patient: p, followup, clinic } = d.record, doctor = user.doctor, done = [...d.exams].reverse().filter(hasResult);
  const eyes = [...new Set(done.map((e) => e.eye))].sort().map((eye) => done.find((e) => e.eye === eye));
  const notes = done.flatMap((e) => e.messages.map((m) => ({ ...m, exam: e }))).sort((a, b) => b.created_at.localeCompare(a.created_at));
  const visit = d.visits.filter((v) => v.coming && v.state === "confirmed").at(-1);
  const state = (e) => (e.status !== "pending" ? tr("Vérifié par {n}", { n: e.reviewed_by }) : hasResult(e) ? tr("Pas encore vérifié par un médecin") : tr("En attente du médecin"));
  return (
    <div className="portal">
      <div className="phead"><div><h2>Mon dossier médical</h2><p className="muted">Les informations que votre médecin et vous partagez dans l'application.</p></div>
        <button className="primary auto" onClick={() => printPage(box.current, tr("Dossier médical"), p.code, clinic)}>Imprimer ou enregistrer en PDF</button></div>
      <div className="dossier-page" ref={box}>
        <section className="card"><h3>Mes informations</h3>
          <Info rows={[["Nom complet", p.name], ["Numéro de dossier", p.code], ["Année de naissance", p.birth_year], ["Diabète", p.diabetes && tr(p.diabetes)], ["Diabétique depuis", p.diabetes_since]]} />
        </section>
        <section className="card"><h3>Mon suivi</h3>
          <Info rows={[["Médecin", doctor && [doctor.name, doctor.specialty && tr(doctor.specialty), doctor.workplace, doctor.city].filter(Boolean).join(", ")],
            ["Prochain contrôle conseillé", followup ? dFr(followup.due_date) : tr("non programmé")], ["Consigne du médecin", followup?.note], ["Rendez-vous confirmé", visit ? whenFr(visit.at) : tr("aucun")]]} />
          {!visit && <button className="link" data-noprint onClick={() => go("visits")}>Demander un rendez-vous</button>}
        </section>
        <section className="card wide"><h3>État de mes yeux</h3>
          {eyes.length ? <div className="eyes">{eyes.map((e) => { const g = finalOf(e).grade; return (
            <div key={e.eye} style={{ "--g": g == null ? "#d9962b" : GRADES[g].color }}><b>{e.eye}</b><p>{verdictOf(e)}{g != null && `, ${tr("degré {n}", { n: g })} / 4`}</p><small>{dFr(e.exam_date)} · {state(e)}</small></div>); })}</div>
            : <p className="muted">Aucun résultat pour le moment.</p>}
        </section>
        <section className="card wide"><h3>Avis de mon médecin</h3>
          {notes.length ? notes.map((m, i) => <div className="note" key={i}><b translate="no">{m.doctor}</b> <small>{dtFr(m.created_at)} · {tr("Examen du {d}", { d: dFr(m.exam.exam_date) })}</small><p translate="no">{m.text}</p></div>) : <p className="muted">Aucun avis pour le moment.</p>}
        </section>
      </div>
      <p className="muted small">Une information personnelle est fausse ? Corrigez-la dans « Mon compte ». Pour un résultat, demandez à votre médecin. Ce dossier ne remplace pas celui de l'hôpital ou du cabinet.</p>
    </div>
  );
}
