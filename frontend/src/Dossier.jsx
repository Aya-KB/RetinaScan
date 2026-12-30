// « Mon dossier médical » : tout ce que contient le dossier du patient, sur une page à lire ou à imprimer
import { useEffect, useRef, useState } from "react";
import { GRADES, api } from "./shared.js";
import { getLang, tr } from "./lang.js";
import { Loading } from "./ui.jsx";
import { dFr, dtFr, finalOf } from "./Doctor.jsx";
import { hasResult, loadRecord, printReport, verdictOf } from "./PatientCards.jsx";
import { printPage } from "./report.js";
import { whenFr } from "./Visits.jsx";

const num = (v) => (v == null ? "–" : getLang() === "fr" ? String(v).replace(".", ",") : String(v));
const Info = ({ rows }) => <table className="d-info"><tbody>{rows.map(([k, v]) => <tr key={k}><th scope="row">{k}</th><td translate="no">{v || "–"}</td></tr>)}</tbody></table>;

export default function Dossier({ user, go, onLogout }) {
  const [d, setD] = useState(null);      // { record, exams, measures, visits }
  const [err, setErr] = useState(null);
  const box = useRef(null);
  useEffect(() => {
    Promise.all([loadRecord(), api("/portal/measures"), api("/portal/appointments")])
      .then(([r, measures, v]) => setD({ ...r, measures, visits: v.items })).catch((e) => (e.status === 401 ? onLogout() : setErr(e.message)));
  }, []);
  if (!d) return err ? <p className="error doc-msg">{err}</p> : <Loading />;
  const { patient: p, followup, clinic } = d.record, doctor = user.doctor, exams = [...d.exams].reverse(), done = exams.filter(hasResult);
  const eyes = [...new Set(done.map((e) => e.eye))].sort().map((eye) => done.find((e) => e.eye === eye));
  const notes = done.flatMap((e) => e.messages.map((m) => ({ ...m, exam: e }))).sort((a, b) => b.created_at.localeCompare(a.created_at));
  const visit = d.visits.filter((v) => v.coming && v.state === "confirmed").at(-1), measures = [...d.measures].reverse();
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
        <section className="card wide"><h3>{tr("Mes examens ({n})", { n: exams.length })}</h3>
          {exams.length > 0 && <div className="tablewrap"><table className="etable flat"><thead><tr><th>Date</th><th>Œil</th><th>Résultat</th><th>Vérification</th><th data-noprint /></tr></thead>
            <tbody>{exams.map((e) => <tr key={e.id}><td>{dFr(e.exam_date)}</td><td>{e.eye}</td><td>{hasResult(e) ? verdictOf(e) : "–"}</td><td>{state(e)}</td>
              <td data-noprint>{hasResult(e) && <button className="link" onClick={() => printReport(e, d.record, d.exams).catch((x) => setErr(x.message))}>Compte rendu</button>}</td></tr>)}</tbody></table></div>}
        </section>
        <section className="card wide"><h3>Mesures</h3>
          {measures.length ? <div className="tablewrap"><table className="etable flat"><thead><tr><th>Date</th><th>HbA1c (%)</th><th>Glycémie (g/L)</th><th>Tension (mmHg)</th></tr></thead>
            <tbody>{measures.map((m) => <tr key={m.id}><td>{dFr(m.day)}</td><td data-l="HbA1c (%)">{num(m.hba1c)}</td><td data-l={tr("Glycémie (g/L)")}>{num(m.glycemia)}</td><td data-l={tr("Tension (mmHg)")}>{m.systolic ? `${m.systolic}/${m.diastolic}` : "–"}</td></tr>)}</tbody></table></div> : <p className="muted">Aucune mesure enregistrée.</p>}
        </section>
        <section className="card wide"><h3>Avis de mon médecin</h3>
          {notes.length ? notes.map((m, i) => <div className="note" key={i}><b translate="no">{m.doctor}</b> <small>{dtFr(m.created_at)} · {tr("Examen du {d}", { d: dFr(m.exam.exam_date) })}</small><p translate="no">{m.text}</p></div>) : <p className="muted">Aucun avis pour le moment.</p>}
        </section>
      </div>
      {err && <p className="error" role="alert">{err}</p>}
      <p className="muted small">Une information personnelle est fausse ? Corrigez-la dans « Mon compte ». Pour un résultat, demandez à votre médecin. Ce dossier ne remplace pas celui de l'hôpital ou du cabinet.</p>
    </div>
  );
}
