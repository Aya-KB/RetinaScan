// Aides au médecin : incertitude, priorité, lésions chiffrées, synthèse clinique, alertes et corrections.
// Tout vient de règles lisibles (api/insight.py), jamais présentées comme un modèle validé.
import { useEffect, useState } from "react";
import { api } from "./shared.js";
import { dFr } from "./Doctor.jsx";
import Measures from "./Measures.jsx";
import { ask, getLang, tr } from "./lang.js";

const PRIORITY = { Urgent: "#b3342a", Prioritaire: "#d1642f", "À surveiller": "#d9962b", Routine: "#2e8b6a" };
const LEVEL = { faible: ["Bonne", "#2e8b6a"], moyenne: ["Moyenne", "#d9962b"], élevée: ["Faible", "#b3342a"] };      // incertitude mesurée : fiabilité affichée
const json = (method, body) => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const num = (v) => (getLang() === "fr" ? String(v).replace(".", ",") : String(v));

export function PriorityBadge({ p }) {
  return p ? <span className="st-badge" style={{ "--s": PRIORITY[p.level] }} title={p.reasons.map((r) => tr(r)).join(", ")}>{p.level}</span> : null;
}

const change = (n) => (n > 0 ? `aggravation de ${n} degré${n > 1 ? "s" : ""}` : n < 0 ? `amélioration de ${-n} degré${n < -1 ? "s" : ""}` : "degré stable");

// Dans le détail d'un examen : ce qui mérite l'attention, avec les raisons
export function ExamInsight({ x, onZones }) {
  if (!x) return null;
  const { uncertainty: u, priority: p, macula: m, progression: g, lesions } = x;
  const spots = (k) => g.lesions && `${g.lesions.old[k].count} puis ${g.lesions.new[k].count}`;
  return (
    <div className="insight">
      <dl>
        <div><dt>Fiabilité du résultat</dt><dd><span className="st-badge" style={{ "--s": LEVEL[u.level][1] }}>{LEVEL[u.level][0]}</span>{u.reasons.length ? <ul>{u.reasons.map((r) => <li key={r}>{r}</li>)}</ul> : <p>L'IA n'a pas hésité, mais elle peut se tromper.</p>}</dd></div>
        {p && <div><dt>Priorité</dt><dd><PriorityBadge p={p} /> <small>{p.score} points sur 100</small>{p.reasons.length > 0 && <ul>{p.reasons.map((r) => <li key={r}>{r}</li>)}</ul>}</dd></div>}
        {g && <div><dt>Depuis le {dFr(g.old_date)}</dt><dd><b className={g.change > 0 ? "worse" : ""}>{change(g.change)}</b> <small>{g.old_grade} puis {g.new_grade}, en {g.days} jour(s){g.reviewed ? "" : ", avec un résultat non validé"}</small>
          {g.lesions && <p>Taches claires : {spots("bright")}. Taches sombres : {spots("dark")}.</p>}</dd></div>}
        {lesions && <div><dt>Lésions possibles</dt><dd>{lesions.bright.count} taches claires, {lesions.dark.count} sombres <button className="link" onClick={onZones}>Voir sur l'image</button></dd></div>}
      </dl>
      {m?.suspected && <p className="discord"><b>Macula à vérifier.</b> {m.count} taches claires à moins d'un diamètre papillaire du centre estimé. Une photo ne mesure pas l'œdème : seul un OCT le confirme.</p>}
    </div>
  );
}

const QUARTERS = ["haut gauche", "haut droite", "bas gauche", "bas droite"];
export function LesionTable({ stats }) {
  if (!stats) return null;
  return (
    <table className="les-table">
      <thead><tr><th>Type</th><th>Nombre</th><th>Surface</th><th>Quart le plus touché</th></tr></thead>
      <tbody>{[["bright", "Claires"], ["dark", "Sombres"]].map(([k, label]) => {
        const s = stats[k], best = Math.max(...s.quarters);
        return <tr key={k}><td>{label}</td><td>{s.count}</td><td>{num(s.area)} %</td><td>{best ? `${QUARTERS[s.quarters.indexOf(best)]} (${best})` : "–"}</td></tr>;
      })}</tbody>
    </table>
  );
}

// Dossier du patient : image + données cliniques réunies
export function ClinicalCard({ pid, version, fail }) {
  const [d, setD] = useState(null);
  useEffect(() => { let live = true; api(`/patients/${pid}/clinical`).then((x) => live && setD(x)).catch(fail); return () => { live = false; }; }, [pid, version]);
  if (!d) return null;
  const f = d.factors, state = (r) => (r.present == null ? ["#6b6d8f", "Non renseigné"] : r.present ? ["#b3342a", "Présent"] : ["#2e8b6a", "Absent"]);
  return (
    <>
      <div className="card">
        <div className="sec-row"><h3>Facteurs de progression</h3>{f.level && <span className="st-badge" style={{ "--s": f.present >= 3 ? "#b3342a" : f.present ? "#d9962b" : "#2e8b6a" }}>{f.level}</span>}</div>
        <p>{f.level ? `${f.present} facteur(s) présent(s) sur ${f.known} renseigné(s).` : `Seulement ${f.known} facteur(s) renseigné(s) sur ${f.total} : complétez les données pour obtenir une synthèse.`}</p>
        <div className="tablewrap">
          <table className="etable flat">
            <thead><tr><th>Facteur</th><th>Valeur</th><th>État</th><th>Pourquoi</th></tr></thead>
            <tbody>{f.rows.map((r) => { const [color, label] = state(r); return <tr key={r.key}><td>{r.label}</td><td>{r.value || "–"}{r.date && <small>{dFr(r.date)}</small>}</td><td><span className="st-badge" style={{ "--s": color }}>{label}</span></td><td className="why">{r.why}</td></tr>; })}</tbody>
          </table>
        </div>
        <p className="muted small">Cette synthèse réunit l'image et les données cliniques et compte les facteurs connus. Ce n'est pas une probabilité personnelle : la calculer demande des données de suivi que le projet n'a pas.</p>
      </div>
      <div className="card">
        <h3>Mesures cliniques</h3>
        <Measures rows={d.measures} onAdd={async (m) => setD(await api(`/patients/${pid}/measures`, json("POST", m)))}
          onDelete={async (id) => { if (ask("Supprimer cette mesure ?")) try { setD(await api(`/patients/${pid}/measures/${id}`, { method: "DELETE" })); } catch (e) { fail(e); } }} />
      </div>
    </>
  );
}

const ALERT = { 3: ["#b3342a", "Urgent"], 2: ["#d1642f", "Important"], 1: ["#d9962b", "À suivre"] };
export function Alerts({ list, onChange, onExam, onRecord, fail }) {
  const ack = async (a) => { try { onChange(await api("/alerts/ack", json("POST", { key: a.key }))); } catch (e) { fail(e); } };
  return (
    <>
      <div className="phead"><div><h2>Alertes</h2><p className="muted">Aggravations et résultats à voir en premier, recalculés à chaque visite. Les contrôles en retard sont dans « Suivi des contrôles ».</p></div></div>
      {!list.length ? <p className="empty-state">Aucune alerte à traiter.</p> : (
        <ul className="alerts">
          {list.map((a) => (
            <li key={a.key} style={{ "--s": ALERT[a.level][0] }}>
              <span className="st-badge">{ALERT[a.level][1]}</span>
              <div><b>{a.title}</b><span>{a.code}{a.name ? ` · ${a.name}` : ""}</span><p>{a.detail}</p></div>
              <div className="row-actions">
                <button className="link" onClick={() => (a.exam_id ? onExam({ id: a.exam_id, patient_id: a.patient_id }) : onRecord(a.patient_id))}>{a.exam_id ? "Voir l'examen" : "Ouvrir le dossier"}</button>
                <button className="link" onClick={() => ack(a)}>Marquer comme traitée</button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className="muted small">Une alerte traitée ne revient pas, sauf si un nouvel examen ou une nouvelle mesure la déclenche. Les alertes s'affichent dans l'application : aucun SMS ni courriel n'est envoyé.</p>
    </>
  );
}

const EXAMPLES = ["Patients avec aggravation et sans rendez-vous", "Type 2 avec HbA1c supérieure à 8", "Degré 3 ou plus en attente de validation", "Contrôle en retard"];
const FOLLOW = { overdue: "En retard", soon: "Dans les 30 jours", none: "À programmer", received: "Examen reçu", planned: "Programmé" };
export { EXAMPLES, FOLLOW, change };
