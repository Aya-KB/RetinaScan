import { getLang, tr } from "./lang.js";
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

// Une réponse en une phrase, avec une barre : aucun terme de statistique
const OK = "#2e8b6a", NEAR = "#d9962b", BAD = "#b3342a";
function Plain({ title, say, parts, none }) {      // parts : [nombre, légende, couleur]
  const n = parts.reduce((t, p) => t + p[0], 0);
  return (
    <div className="card plain">
      <h4>{title}</h4>
      {n === 0 ? <p className="muted">{none}</p> : (
        <>
          <p className="say">{tr(say, { k: parts[0][0], n })}</p>
          <div className="split" aria-hidden="true">{parts.filter((p) => p[0]).map(([v, l, c]) => <i key={l} style={{ flexGrow: v, background: c }} />)}</div>
          <ul>{parts.map(([v, l, c]) => <li key={l}><i style={{ background: c }} /><span>{l}</span><b>{v}</b></li>)}</ul>
        </>
      )}
    </div>
  );
}
// Degré donné aux malades : exact, à un degré près, plus loin (lignes : degré réel, colonnes : degré de l'IA)
function gaps(m) {
  const out = [0, 0, 0];
  m.forEach((row, i) => i && row.forEach((n, j) => { out[Math.min(2, Math.abs(i - j))] += n; }));
  return out;
}
function Answers({ c, matrix, none }) {
  const g = matrix && gaps(matrix);
  return (
    <div className="plains">
      <Plain title="Quand le patient est malade" say="L'IA a repéré la maladie {k} fois sur {n}." none={none} parts={[[c.tp, "Repérés", OK], [c.fn, "Manqués", BAD]]} />
      <Plain title="Quand le patient est sain" say="L'IA a bien répondu « sain » {k} fois sur {n}." none={none} parts={[[c.tn, "Bien classés", OK], [c.fp, "Fausses alertes", BAD]]} />
      {g && <Plain title="Le degré donné aux malades" say="L'IA a donné le bon degré {k} fois sur {n}." none={none} parts={[[g[0], "Bon degré", OK], [g[1], "Un degré d'écart", NEAR], [g[2], "Plus d'un degré d'écart", BAD]]} />}
    </div>
  );
}

// Rubrique « Performance de l'IA » : l'essentiel en phrases simples ; les mesures statistiques sont dans un volet fermé
export default function Monitoring({ onExam, fail }) {
  const [d, setD] = useState(null);
  const [info, setInfo] = useState({});
  useEffect(() => { api("/monitoring").then(setD).catch(fail); api("/model-info").then(setInfo).catch(() => {}); }, []);
  if (!d) return <Loading />;
  const test = info.binary?.counts, stages = Object.entries(info.binary?.by_stage || {});
  return (
    <>
      <div className="phead"><div><h2>Performance de l'IA</h2><p className="muted">Peut-on se fier à l'IA ? Où se trompe-t-elle ? Calculé sur vos patients seulement.</p></div></div>
      <div className="card">
        <h3>Comment utiliser sa réponse</h3>
        <dl className="howto">
          <div><dt>L'IA dit « malade »</dt><dd>Regardez l'image et confirmez. Elle peut donner une fausse alerte.</dd></div>
          <div><dt>L'IA dit « sain »</dt><dd>Regardez quand même l'image : elle peut manquer un malade, surtout au stade léger.</dd></div>
          <div><dt>L'IA donne un degré</dt><dd>C'est une indication. Elle se trompe plus souvent sur le degré que sur la présence de la maladie.</dd></div>
          <div><dt>L'image est floue ou sombre</dt><dd>Refaites la photo : la réponse n'est pas fiable.</dd></div>
        </dl>
        <p><b>La décision finale est toujours la vôtre.</b></p>
      </div>
      <h3 className="sec">Avec vos patients</h3>
      <p className="muted">Réponse de l'IA comparée à la décision du médecin, sur les examens déjà validés.</p>
      {d.reviewed === 0 ? <p className="empty-state">Aucun examen validé pour le moment. Les résultats apparaîtront après les premières validations.</p> : (
        <>
          {d.reviewed < 30 && <p className="notice">{tr("Examens validés : {n}. C'est trop peu pour juger l'IA, ces chiffres peuvent encore beaucoup changer.", { n: d.reviewed })}</p>}
          <Answers c={d} matrix={d.matrix} none="Aucun cas pour le moment." />
          {d.missed.length > 0 && (
            <div className="card alert-card">
              <h3>Malades manqués par l'IA</h3>
              <p className="muted small">L'IA avait répondu « sain », le médecin a vu la maladie. Ouvrez ces examens pour comprendre.</p>
              <p>{d.missed.map((id) => <button key={id} className="link" onClick={() => onExam(id)}>Examen n° {id}</button>)}</p>
            </div>
          )}
        </>
      )}
      {test && (
        <>
          <h3 className="sec">Avant son utilisation</h3>
          <p className="muted">{tr("L'IA a été testée sur {n} images qu'elle n'avait jamais vues.", { n: test.tp + test.fn + test.tn + test.fp })}</p>
          <Answers c={test} matrix={info.multiclass?.confusion} />
          {stages.length > 0 && (
            <div className="card">
              <h4>Malades repérés selon la gravité</h4>
              <ul className="stages">{stages.map(([k, v]) => {
                const seen = Math.round(v.detected * v.n);
                return <li key={k}><span>{GRADES[parseInt(k, 10)]?.name || k}</span><div className="bar" aria-hidden="true"><i style={{ width: `${v.detected * 100}%`, background: OK }} /></div><b translate="no" dir="ltr">{seen} / {v.n}</b></li>;
              })}</ul>
            </div>
          )}
          <p className="notice">Ces résultats sont sans doute trop bons : les images venaient d'une seule base (APTOS 2019). Avec un autre appareil photo, l'IA peut se tromper davantage. Elle n'a pas été validée en clinique.</p>
        </>
      )}
      <div className="card">
        <h3>Ce que l'IA ne fait pas</h3>
        <ul>
          <li>L'œdème maculaire n'est pas diagnostiqué : une règle expérimentale signale seulement des taches claires près de la macula. Les autres maladies de l'œil ne sont pas recherchées.</li>
          <li>L'incertitude, la priorité, les alertes et la mesure des lésions suivent des règles du projet, sans validation clinique.</li>
        </ul>
      </div>
      <details className="tech">
        <summary>Détails techniques (pour l'équipe du projet)</summary>
        {d.reviewed > 0 && (
          <>
            <div className="rates">
              <Rate label="Sensibilité" x={d.sensitivity} help="Part des malades repérés par l'IA." />
              <Rate label="Spécificité" x={d.specificity} help="Part des personnes saines bien classées." />
              <Rate label="Degré identique" x={d.grade_exact} help={`À un degré près : ${d.grade_within_1 ? pct(d.grade_within_1.value, 0) : "–"}.`} />
              <Rate label="Résultats corrigés" x={d.corrected} help={`${d.discordant} examen(s) avec des modèles discordants.`} />
            </div>
            <h3 className="sec">Degré : IA et médecin</h3>
            <Matrix m={d.matrix} />
            <p className="muted small">Le médecin voit la proposition de l'IA avant de décider, ce qui peut l'influencer : cet accord est sans doute surestimé et ne remplace pas une évaluation en aveugle.</p>
            <a className="secondary auto btn" href="/api/monitoring/export.csv" download>Exporter (CSV sans identité)</a>
          </>
        )}
        <h3 className="sec">Résultats des modèles sur le jeu de test</h3>
        {Object.keys(info).length === 0 ? <p className="empty-state">Aucun modèle chargé.</p> : <div className="dash even">{Object.entries(info).map(([t, m]) => <TestCard key={t} task={t} m={m} />)}</div>}
        <p className="muted small">Dans ce jeu, malades et sujets sains n'ont pas été photographiés avec les mêmes appareils : ces scores sont probablement optimistes.</p>
        <Learning fail={fail} />
      </details>
    </>
  );
}
