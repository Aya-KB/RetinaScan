import { getLang } from "./lang.js";
import { Learning } from "./Insight.jsx";
import { useEffect, useState } from "react";
import { GRADES, pct, api } from "./shared.js";
import { Loading, CountUp } from "./ui.jsx";

const METRICS = { sensitivity: "Sensibilité", specificity: "Spécificité", auc: "AUC", f1: "F1", qwk: "Kappa quadratique", macro_f1: "F1 macro", accuracy: "Exactitude" };
const dec = (v) => (v == null || Number.isNaN(v) ? "–" : getLang() === "fr" ? v.toFixed(3).replace(".", ",") : v.toFixed(3));

function Rate({ label, help, x }) {
  return (
    <div className="card rate">
      <span>{label}</span><b>{x ? <CountUp value={x.value} format={(v) => pct(v, 0)} /> : "–"}</b>
      {x && <div className="ci" aria-hidden="true"><i style={{ left: `${x.low * 100}%`, right: `${100 - x.high * 100}%` }} /><em style={{ left: `${x.value * 100}%` }} /></div>}
      <small>{x ? `${x.k} sur ${x.n} · IC 95 % : ${pct(x.low, 0)} à ${pct(x.high, 0)}` : "Pas encore de données"}</small>
      <p className="muted small">{help}</p>
    </div>
  );
}

function Matrix({ m }) {
  const max = Math.max(1, ...m.flat());
  return (
    <div className="tablewrap">
      <table className="matrix">
        <caption>Lignes : degré retenu par le médecin. Colonnes : degré proposé par l'IA. La diagonale correspond aux accords.</caption>
        <thead><tr><th />{GRADES.map((g, j) => <th key={j} scope="col">IA {j}</th>)}</tr></thead>
        <tbody>
          {m.map((row, i) => (
            <tr key={i}><th scope="row">{i} · {i ? GRADES[i].name : "Aucune"}</th>
              {row.map((n, j) => <td key={j} className={i === j ? "diag" : ""} style={{ background: `rgba(43,63,214,${(n / max) * 0.75})`, color: n / max > 0.6 ? "#fff" : undefined }}>{n}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function TestCard({ task, m }) {
  return (
    <div className="card">
      <h3>{task === "binary" ? "Détection (malade / sain)" : "Degré de gravité (0 à 4)"}</h3>
      <p className="muted small">{m.arch}{task === "binary" ? `, seuil ${dec(m.threshold)}` : ""}</p>
      {m.metrics ? (
        <table className="ttable">
          <thead><tr><th>Mesure sur le jeu de test</th><th>Valeur</th><th>IC 95 %</th></tr></thead>
          <tbody>{Object.entries(m.metrics).map(([k, v]) => <tr key={k}><td>{METRICS[k] || k}</td><td><b>{dec(v)}</b></td><td>{m.ci95?.[k] ? `${dec(m.ci95[k][0])} à ${dec(m.ci95[k][1])}` : "–"}</td></tr>)}</tbody>
        </table>
      ) : <p className="muted">Modèle pas encore évalué : lancez <code>python -m src.evaluate --run {m.name}</code>.</p>}
      {m.by_stage && (
        <table className="ttable">
          <thead><tr><th>Malades détectés selon le stade réel</th><th>Part</th><th>Images</th></tr></thead>
          <tbody>{Object.entries(m.by_stage).map(([k, v]) => <tr key={k}><td>{k}</td><td><b>{pct(v.detected, 0)}</b></td><td>{v.n}</td></tr>)}</tbody>
        </table>
      )}
      {m.calibration && <p className="muted small">Erreur de calibration (ECE) : {dec(m.calibration.ece_before)} avant correction, {dec(m.calibration.ece_after)} après.</p>}
      {m.without_duplicates?.excluded > 0 && <p className="muted small">Sans les {m.without_duplicates.excluded} image(s) de test ayant un doublon : {Object.entries(m.without_duplicates).filter(([k]) => METRICS[k]).map(([k, v]) => `${METRICS[k]} ${dec(v)}`).join(", ")}.</p>}
    </div>
  );
}

// Rubrique « Performance de l'IA » : décisions des médecins, puis résultats de test des modèles
export default function Monitoring({ onExam, fail }) {
  const [d, setD] = useState(null);
  const [info, setInfo] = useState({});
  useEffect(() => { api("/monitoring").then(setD).catch(fail); api("/model-info").then(setInfo).catch(() => {}); }, []);
  if (!d) return <Loading />;
  return (
    <>
      <div className="phead">
        <div><h2>Performance de l'IA</h2><p className="muted">Comparer les propositions de l'IA aux décisions des médecins, sur vos propres patients.</p></div>
        {d.reviewed > 0 && <a className="secondary auto btn" href="/api/monitoring/export.csv" download>Exporter (CSV sans identité)</a>}
      </div>
      {d.reviewed === 0 ? <p className="empty-state">Aucun examen validé pour le moment. Les mesures apparaîtront après les premières validations.</p> : (
        <>
          {d.reviewed < 30 && <p className="notice">Seulement {d.reviewed} examen(s) validé(s) : ces pourcentages sont très incertains, regardez surtout les intervalles.</p>}
          <div className="rates">
            <Rate label="Malades repérés par l'IA" x={d.sensitivity} help="Sensibilité : la mesure la plus importante, car un malade raté n'est pas soigné." />
            <Rate label="Sujets sains bien classés" x={d.specificity} help="Spécificité : trop basse, elle surcharge les ophtalmologues." />
            <Rate label="Degré identique" x={d.grade_exact} help={`À un degré près : ${d.grade_within_1 ? pct(d.grade_within_1.value, 0) : "–"}.`} />
            <Rate label="Résultats corrigés" x={d.corrected} help={`${d.discordant} examen(s) avec des modèles discordants.`} />
          </div>
          {d.missed.length > 0 && (
            <div className="card alert-card">
              <h3>Malades non détectés par l'IA ({d.missed.length})</h3>
              <p className="muted small">Les erreurs les plus graves : à relire en priorité.</p>
              <p>{d.missed.map((id) => <button key={id} className="link" onClick={() => onExam(id)}>Examen n° {id}</button>)}</p>
            </div>
          )}
          <h3 className="sec">Degré : IA et médecin</h3>
          <Matrix m={d.matrix} />
          <p className="muted small">Le médecin voit la proposition de l'IA avant de décider, ce qui peut l'influencer : cet accord est sans doute surestimé et ne remplace pas une évaluation en aveugle.</p>
        </>
      )}
      <Learning fail={fail} />
      <h3 className="sec">Résultats des modèles sur le jeu de test</h3>
      {Object.keys(info).length === 0 ? <p className="empty-state">Aucun modèle chargé.</p> : <div className="dash even">{Object.entries(info).map(([t, m]) => <TestCard key={t} task={t} m={m} />)}</div>}
      <div className="card">
        <h3>Limites connues</h3>
        <ul>
          <li>Entraînement sur un seul jeu de données (APTOS 2019) : aucune validation clinique ni sur d'autres appareils.</li>
          <li>Dans ce jeu, malades et sujets sains n'ont pas été photographiés avec les mêmes appareils : ces scores sont probablement optimistes.</li>
          <li>Les stades légers sont les plus difficiles à détecter.</li>
          <li>Les images floues, sombres ou très compressées dégradent les résultats.</li>
          <li>L'œdème maculaire n'est pas diagnostiqué : une règle expérimentale signale seulement des taches claires près de la macula. Les autres maladies de l'œil ne sont pas recherchées.</li>
          <li>L'incertitude, la priorité, les alertes et la mesure des lésions suivent des règles du projet, sans validation clinique.</li>
        </ul>
      </div>
    </>
  );
}
