import { tr } from "./lang.js";
import { useEffect, useState } from "react";
import { GRADES, api } from "./shared.js";
import { dFr } from "./Doctor.jsx";
import { Loading } from "./ui.jsx";
import { whenFr } from "./Visits.jsx";

export const STATES = {
  overdue: { label: "En retard", color: "#b3342a" }, soon: { label: "Dans les 30 jours", color: "#a96f0c" },
  none: { label: "À programmer", color: "#6a4fb8" }, received: { label: "Nouvel examen reçu", color: "#2b3fd6" },
  planned: { label: "Programmé", color: "#2e8b6a" },
};
const localToday = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);

export function StateBadge({ state }) {
  return <span className="st-badge" style={{ "--s": STATES[state].color }}>{STATES[state].label}</span>;
}

// Prochain contrôle d'un patient : date proposée selon le degré validé, modifiable par le médecin
export function FollowupCard({ pid, version, onChanged, fail }) {
  const [data, setData] = useState(null);
  const [date, setDate] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const show = (d) => {
    setData(d);
    const keep = d.followup && d.state !== "received";      // après un nouvel examen, on repart de la proposition
    setDate((keep ? d.followup.due_date : d.suggestion?.due_date) || "");
    setNote(keep ? d.followup.note || "" : "");
  };
  useEffect(() => {
    let live = true;
    api(`/patients/${pid}/followup`).then((d) => live && show(d)).catch(fail);
    return () => { live = false; };
  }, [pid, version]);
  if (!data) return null;
  const { followup: f, suggestion: s, state } = data;
  const send = async (method, body) => {
    setBusy(true);
    try {
      show(await api(`/patients/${pid}/followup`, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) }));
      onChanged?.();
    } catch (e) { fail(e); } finally { setBusy(false); }
  };
  return (
    <form className="card followup" onSubmit={(e) => { e.preventDefault(); send("PUT", { due_date: date, note }); }}>
      <div className="sec-row"><h3>Prochain contrôle</h3>{state === "none" && data.visit ? <span className="st-badge" style={{ "--s": STATES.planned.color }}>Rendez-vous confirmé</span> : <StateBadge state={state} />}</div>
      {f && <p>Prévu le <b>{dFr(f.due_date)}</b>{f.doctor ? `, fixé par ${f.doctor} le ${dFr(f.created_at)}` : ""}.{state === "received" ? " Un examen a été ajouté depuis : validez-le, puis programmez le contrôle suivant." : ""}</p>}
      {data.visit && (
        <div className="notice booked" role="status"><b>{tr("Vous avez déjà un rendez-vous avec ce patient : {d}", { d: whenFr(data.visit) })}</b>
          {date !== data.visit.slice(0, 10) && <button type="button" className="link" onClick={() => setDate(data.visit.slice(0, 10))}>Utiliser la date du rendez-vous</button>}</div>
      )}
      {s ? (
        <p className="muted small">
          Proposition : {dFr(s.due_date)} ({s.grade == null ? "rétinopathie de degré non précisé" : `degré ${s.grade}, ${GRADES[s.grade].name.toLowerCase()}`}, {s.eye.toLowerCase()}).
          {" "}<button type="button" className="link" onClick={() => setDate(s.due_date)}>Utiliser cette date</button>
        </p>
      ) : <p className="muted small">Validez un examen pour obtenir une date proposée.</p>}
      <div className="followup-form">
        <label>Date<input type="date" required min={localToday()} value={date} onChange={(e) => setDate(e.target.value)} /></label>
        <label>Consigne visible par le patient (facultatif)<input maxLength="300" value={note} onChange={(e) => setNote(e.target.value)} placeholder="ex. Apporter les anciennes images" /></label>
        <button className="primary auto" disabled={!date || busy}>{f ? "Mettre à jour" : "Programmer"}</button>
        {f && <button type="button" className="link danger" disabled={busy} onClick={() => send("DELETE")}>Annuler le contrôle</button>}
      </div>
      <p className="muted small">Délais inspirés des recommandations ICO 2017, en l'absence d'œdème maculaire (que cette application ne diagnostique pas). Le médecin décide.</p>
    </form>
  );
}

// Rubrique « Suivi des contrôles » : qui faut-il rappeler ?
export function Followups({ onOpen, fail }) {
  const [list, setList] = useState(null);
  const [filter, setFilter] = useState("all");
  useEffect(() => { api("/followups").then(setList).catch(fail); }, []);
  if (!list) return <Loading />;
  const order = Object.keys(STATES);
  const rows = list.filter((x) => filter === "all" || x.state === filter)
    .sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state) || (a.followup || a.suggestion).due_date.localeCompare((b.followup || b.suggestion).due_date));
  return (
    <>
      <div className="phead"><div><h2>Suivi des contrôles</h2><p className="muted">Repérer les patients à rappeler ou dont le prochain contrôle n'est pas programmé.</p></div></div>
      <div className="tabs-l">
        <button className={filter === "all" ? "active" : ""} onClick={() => setFilter("all")}>Tous ({list.length})</button>
        {order.map((k) => <button key={k} className={filter === k ? "active" : ""} onClick={() => setFilter(k)}>{STATES[k].label} ({list.filter((x) => x.state === k).length})</button>)}
      </div>
      {!rows.length ? <p className="empty-state">Aucun patient dans cette liste. Un patient apparaît ici dès qu'un de ses examens est validé.</p> : (
        <div className="tablewrap">
          <table className="etable">
            <thead><tr><th>Patient</th><th>Contrôle</th><th>État</th><th>Consigne</th><th /></tr></thead>
            <tbody>
              {rows.map((x) => (
                <tr key={x.patient_id} onClick={() => onOpen(x.patient_id)}>
                  <td>{x.code}{x.name ? ` · ${x.name}` : ""}</td>
                  <td data-l="Contrôle">{x.followup ? dFr(x.followup.due_date) : `proposé : ${dFr(x.suggestion.due_date)}`}</td>
                  <td><StateBadge state={x.state} /></td><td data-l={tr("Consigne")} translate="no">{x.followup?.note || "–"}</td>
                  <td><button className="link" onClick={(e) => { e.stopPropagation(); onOpen(x.patient_id); }}>Ouvrir le dossier</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
