// Réponses de l'assistant : passages avec leur source, et éléments du dossier dessinés à partir des données à jour.
import { useEffect, useState } from "react";
import { api, pct, summarize } from "./shared.js";
import { StatusBadge, dFr, finalOf } from "./Doctor.jsx";
import { EvolutionCard, ExamCard, NextVisit, PairCard, Summary } from "./PatientCards.jsx";
import { tr } from "./lang.js";
import { Grade, Icon, Loading, Severity } from "./ui.jsx";

function Sources({ part }) {
  return (
    <p className="src">
      <span>Source :</span> {part.sources.map((s, i) => <span key={i}>{s.url ? <a href={s.url} target="_blank" rel="noreferrer">{s.name}</a> : s.name}</span>)}
      {part.check && <em>Lu dans un extrait : à vérifier dans le document original.</em>}
    </p>
  );
}

function Passages({ d, urgent }) {
  const [first, ...rest] = d.parts;
  return (
    <>
      {urgent && <p><b>Cela peut être une urgence.</b></p>}
      {d.text ? <><p>{d.text}</p>{d.parts.map((p, i) => <div key={p.id}><p className="src">[{i + 1}] {p.title}</p><Sources part={p} /></div>)}<p className="src">Réponse reformulée par un modèle local à partir de ces passages.</p></> : (
        <>
          <p><b>{first.title}</b>{`\n${first.text}`}</p><Sources part={first} />
          {rest.map((p) => <details key={p.id}><summary>{p.title}</summary><p>{p.text}</p><Sources part={p} /></details>)}
        </>
      )}
    </>
  );
}

function Records({ d, onOpen }) {
  return (
    <>
      <p>{d.rows.length ? `${d.rows.length} dossier(s)` : "Aucun dossier"} : {d.filters.map((x) => tr(x)).join(", ")}.</p>
      {d.rows.length > 0 && <ul className="hits">{d.rows.slice(0, 12).map((x) => <li key={x.patient_id}><button onClick={() => onOpen({ id: x.patient_id })}><b>{x.code}{x.name ? ` · ${x.name}` : ""}</b><Grade g={x.grade} /></button></li>)}</ul>}
      {d.rows.length > 12 && <p className="src">Les 12 premiers sont affichés. Liste complète dans « Gestion des patients ».</p>}
    </>
  );
}

// Examen analysé depuis la conversation du médecin
function DoctorExam({ id, onOpen }) {
  const [e, setE] = useState(null);
  const [view, setView] = useState("original");
  useEffect(() => { let on = true; api(`/exams/${id}`).then((x) => on && setE(x)).catch(() => on && setE(false)); return () => { on = false; }; }, [id]);
  if (e === false) return <p className="muted">Cet examen n'est plus disponible.</p>;
  if (!e) return <Loading />;
  const f = finalOf(e), s = summarize({ probability: e.ai.probability, threshold: e.ai.threshold, stage: e.ai.stage });
  return (
    <article className="xcard">
      <div className="xpic">
        <img src={`/api/exams/${id}/image/${view}`} alt={tr("Examen du {d}", { d: dFr(e.exam_date) })} />
        <div className="seg">{[["original", "Image"], ["gradcam", "Grad-CAM"]].map(([k, l]) => <button key={k} className={view === k ? "on" : ""} aria-pressed={view === k} onClick={() => setView(k)}>{l}</button>)}</div>
      </div>
      <div className="xinfo">
        <p className="muted"><span translate="no">{e.patient.code}{e.patient.name ? ` · ${e.patient.name}` : ""}</span> · {dFr(e.exam_date)} · {tr(e.eye)}</p>
        <h4>{f.detected ? "Signes de rétinopathie" : "Pas de signe de rétinopathie"}</h4>
        <p><StatusBadge e={e} /></p>
        {f.grade != null ? <Severity idx={f.grade} probs={f.reviewed ? null : s.probs} /> : s.discordant && !f.reviewed && <p className="xwarn">Les deux modèles se contredisent : relisez l'image attentivement.</p>}
        <p className="muted small">{f.reviewed ? "Résultat du médecin." : tr("Proposition de l'IA, score {a}. Elle ne remplace pas votre avis.", { a: pct(e.ai.probability) })}</p>
        <button className="secondary auto" onClick={() => onOpen({ id: e.patient.id, exam: id })}><Icon name="exams" />{f.reviewed ? "Ouvrir l'examen" : "Ouvrir et valider"}</button>
      </div>
    </article>
  );
}

const HELLO = {
  patient: "Bonjour ! Je peux expliquer un résultat, comparer vos examens ou résumer votre dossier. Que voulez-vous savoir ?",
  doctor: "Bonjour. Je cherche dans les sources cliniques et votre bibliothèque, ou dans les dossiers si vous parlez de patients.",
};
export default function Reply({ m, mode, data, onAttach, onOpen, onChange }) {
  const d = m.data, parts = d.parts || [];
  switch (m.kind) {
    case "hello": return <p>{HELLO[mode]}</p>;
    case "records": return <Records d={d} onOpen={onOpen} />;
    case "exam": return <><p>L'image est analysée et enregistrée dans le dossier.</p><DoctorExam id={d.exam} onOpen={onOpen} /></>;
    case "doc": return <p>{tr("Le document est ajouté à la bibliothèque ({n} passage(s)). Posez une question sur son contenu.", { n: d.parts })}</p>;
    case "send": return <><p>Importez une photo de votre rétine. L'IA donne un résultat tout de suite. Vous pourrez ensuite demander la vérification du médecin.</p><button className="primary auto" onClick={onAttach}><Icon name="upload" />Importer une image</button></>;
    case "sent": return <ExamCard id={d.exam} data={data} onChange={onChange} />;
    case "result": return <><p>Voici votre dernier résultat.</p><ExamCard id={d.exam} data={data} onChange={onChange} /></>;
    case "noresult": return <p>{data.exams.length ? "Votre médecin n'a pas encore validé votre examen. Le résultat apparaîtra dans « Mes résultats »." : "Vous n'avez pas encore d'examen. Importez une image de votre rétine pour la faire analyser."}</p>;
    case "compare": return <><p>Voici la comparaison de vos deux derniers résultats.</p>{d.pairs.map((p) => <PairCard key={p.join()} pair={p} data={data} />)}<p className="muted small">Les images peuvent différer par l'appareil ou l'éclairage. Seul votre médecin peut interpréter un changement.</p></>;
    case "nocompare": return <p>Il faut deux résultats du même œil pour comparer.</p>;
    case "evolution": return <><p>Voici vos résultats dans le temps.</p><EvolutionCard data={data} /></>;
    case "summary": return <><p>Voici le résumé de votre dossier.</p><Summary data={data} /></>;
    case "next": return <><NextVisit next={data.record.followup} />{parts.map((p) => <div key={p.id}><p>{p.text}</p><Sources part={p} /></div>)}</>;
    case "answer": case "urgent": return <Passages d={d} urgent={m.kind === "urgent"} />;
    default: return <p>{mode === "doctor" ? "Je n'ai rien trouvé dans les sources. Reformulez, ou ajoutez un document dans la bibliothèque." : "Je n'ai pas trouvé de réponse fiable à cette question. Demandez à votre médecin."}</p>;
  }
}
