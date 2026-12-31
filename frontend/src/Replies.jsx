// Réponses de l'assistant : passages avec leur source, et éléments du dossier dessinés à partir des données à jour.
import { useEffect, useState } from "react";
import { api, pct, summarize } from "./shared.js";
import { StatusBadge, dFr, evolution, finalOf } from "./Doctor.jsx";
import { ADVICE, EvolutionCard, ExamCard, NextVisit, PairCard, Summary, hasResult, verdictOf } from "./PatientCards.jsx";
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

// Les n premières phrases d'un texte ; « 7.5 % » n'est pas une fin de phrase
const cut = (text, n) => (text.length <= 140 ? text : text.split(/(?<=[.!?؟])\s+/).slice(0, n).join(" "));
const brief = (d, n) => (d.text ? cut(d.text, n) : d.parts[0].short || cut(d.parts[0].text, n));

function Passages({ d, urgent }) {
  if (d.short && !urgent) return <><p>{brief(d, 2)}</p><Sources part={d.parts[0]} /></>;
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

// « Résume-moi ça » : la réponse précédente en bref. Un résultat garde toujours sa mention « pas encore vérifiée ».
function BriefExam({ e }) {
  const f = finalOf(e);
  return <p><b>{verdictOf(e)}</b> ({tr(e.eye)}, {dFr(e.exam_date)}). {f.reviewed ? "Vérifié par le médecin." : "Analyse automatique, pas encore vérifiée par un médecin."}</p>;
}
function BriefDoctorExam({ id }) {
  const [e, setE] = useState(null);
  useEffect(() => { let on = true; api(`/exams/${id}`).then((x) => on && setE(x)).catch(() => on && setE(false)); return () => { on = false; }; }, [id]);
  if (!e) return e === false ? <p className="muted">Cet examen n'est plus disponible.</p> : <Loading />;
  return <BriefExam e={{ ...e, ai_discordant: summarize({ probability: e.ai.probability, threshold: e.ai.threshold, stage: e.ai.stage }).discordant }} />;
}
function Brief({ m, mode, data, ...more }) {
  const d = m.data, exams = data.exams || [];
  const lastByEye = () => { const done = exams.filter(hasResult); return [...new Set(done.map((e) => e.eye))].map((eye) => done.filter((e) => e.eye === eye).at(-1)); };
  const visit = () => { const f = data.record.followup; return <p>{f ? <>{tr("Prochain contrôle")} : {dFr(f.due_date)}</> : "Aucun contrôle n'est programmé pour le moment."}</p>; };
  switch (d.of) {
    case "answer": return <><p>{brief(d, d.n)}</p><Sources part={d.parts[0]} /></>;
    case "next": return visit();
    case "sent": case "result": { const e = exams.find((x) => x.id === d.exam); return e && hasResult(e) ? <BriefExam e={e} /> : <p className="muted">Cet examen n'est plus disponible dans votre dossier.</p>; }
    case "compare": return d.pairs.map((p) => {
      const [a, b] = p.map((id) => exams.find((x) => x.id === id && hasResult(x)));
      if (!a || !b) return <p key={p.join()} className="muted">Cette comparaison n'est plus disponible.</p>;
      const ev = evolution(a, b);
      return <p key={p.join()}><b>{tr(b.eye)}</b> : {tr(ev.text)}. {tr(ADVICE[ev.tone])}</p>;
    });
    case "evolution": return lastByEye().map((e) => <BriefExam key={e.id} e={e} />);
    case "summary": return <>{lastByEye().map((e) => <BriefExam key={e.id} e={e} />)}{!exams.some(hasResult) && <p>Aucun résultat pour le moment.</p>}{visit()}</>;
    case "exam": return <BriefDoctorExam id={d.exam} />;
    default: return <Reply m={{ ...m, kind: d.of }} mode={mode} data={data} {...more} />;      // déjà courte
  }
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

const SMALL = {      // politesse et limites, mêmes phrases dans les deux espaces
  how: "Ça va bien, merci ! Et vous ? Posez-moi votre question quand vous voulez.",
  good: "Tant mieux ! Comment puis-je vous aider ?",
  thanks: "Avec plaisir ! Avez-vous une autre question ?",
  bye: "Au revoir et prenez soin de vous !",
  ok: "Très bien. Avez-vous une autre question ?",
  ai: "L'IA (intelligence artificielle) est un programme informatique qui apprend à partir d'exemples. Dans RetinaScan, elle a appris à reconnaître les signes de la rétinopathie diabétique sur des photos de rétine. Elle peut se tromper : seul un médecin peut confirmer.",
  ask: "Pouvez-vous écrire votre question en entier ?",
  nobrief: "Il n'y a pas encore de réponse à résumer. Posez d'abord une question.",
  off: "Je suis spécialisé dans la rétinopathie diabétique et la santé des yeux. Je ne peux pas répondre à cette question.",
};
const BAD = {
  patient: "Je suis désolé de l'apprendre. Si votre vue a changé ou si vous vous sentez mal, contactez vite un médecin. Voulez-vous me poser une question sur vos yeux ?",
  doctor: "Je suis désolé de l'apprendre. Je reste disponible pour vos recherches.",
};
const WHO = {
  patient: "Je suis RetinaIA, une IA spécialisée dans la rétinopathie diabétique. Je peux expliquer votre résultat, comparer vos examens, résumer votre dossier et répondre à vos questions sur vos yeux. Je ne remplace pas votre médecin.",
  doctor: "Je suis RetinaIA, une IA spécialisée dans la rétinopathie diabétique. Je cherche dans vos dossiers et dans les sources cliniques, et je peux analyser une image. Je ne remplace pas votre avis.",
};
const HELLO = {
  patient: "Bonjour ! Je peux expliquer un résultat, comparer vos examens ou résumer votre dossier. Que voulez-vous savoir ?",
  doctor: "Bonjour. Je cherche dans les sources cliniques, ou dans les dossiers si vous parlez de patients.",
};
export default function Reply({ m, mode, data, onAttach, onOpen, onChange }) {
  const d = m.data, parts = d.parts || [];
  if (Object.hasOwn(SMALL, m.kind)) return <p>{SMALL[m.kind]}</p>;
  switch (m.kind) {
    case "languages": return ["Je comprends quatre langues : français, anglais, arabe et darija. Posez votre question dans l'une d'elles.", "I understand four languages: French, English, Arabic and Darija. Ask your question in one of them.", "أفهم أربع لغات: الفرنسية والإنجليزية والعربية والدارجة. اطرح سؤالك بإحداها."].map((x) => <p key={x} translate="no" dir="auto">{x}</p>);
    case "hello": return <p>{HELLO[mode]}</p>;
    case "bad": return <p>{BAD[mode]}</p>;
    case "who": return <p>{WHO[mode]}</p>;
    case "brief": return <Brief m={m} mode={mode} data={data} onAttach={onAttach} onOpen={onOpen} onChange={onChange} />;
    case "records": return <Records d={d} onOpen={onOpen} />;
    case "exam": return <><p>L'image est analysée et enregistrée dans le dossier.</p><DoctorExam id={d.exam} onOpen={onOpen} /></>;
    case "send": return <><p>Importez une photo de votre rétine. Le résultat s'affiche tout de suite. Vous pourrez ensuite demander la vérification du médecin.</p><button className="primary auto" onClick={onAttach}><Icon name="upload" />Importer une image</button></>;
    case "sent": return <ExamCard id={d.exam} data={data} onChange={onChange} />;
    case "result": return <><p>Voici votre dernier résultat.</p><ExamCard id={d.exam} data={data} onChange={onChange} /></>;
    case "noresult": return <p>{data.exams.length ? "Votre médecin n'a pas encore validé votre examen. Le résultat apparaîtra dans « Mes résultats »." : "Vous n'avez pas encore d'examen. Importez une image de votre rétine pour la faire analyser."}</p>;
    case "compare": return <><p>Voici la comparaison de vos deux derniers résultats.</p>{d.pairs.map((p) => <PairCard key={p.join()} pair={p} data={data} />)}<p className="muted small">Les images peuvent différer par l'appareil ou l'éclairage. Seul votre médecin peut interpréter un changement.</p></>;
    case "nocompare": return <p>Il faut deux résultats du même œil pour comparer.</p>;
    case "evolution": return <><p>Voici vos résultats dans le temps.</p><EvolutionCard data={data} /></>;
    case "summary": return <><p>Voici le résumé de votre dossier.</p><Summary data={data} /></>;
    case "next": return <><NextVisit next={data.record.followup} />{parts.map((p) => <div key={p.id}><p>{p.text}</p><Sources part={p} /></div>)}</>;
    case "answer": case "urgent": return <Passages d={d} urgent={m.kind === "urgent"} />;
    default: return <p>{mode === "doctor" ? "Je n'ai pas cette information dans mes sources." : "Je n'ai pas cette information. Demandez à votre médecin."}</p>;
  }
}
