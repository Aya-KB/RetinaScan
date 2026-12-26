// Un seul assistant, qui s'adapte au rôle de l'espace ouvert. Patient : mots simples, son propre résultat. Médecin : sources cliniques et recherche dans les dossiers.
// Les réponses sont des passages retrouvés par le serveur, toujours avec leur source (api/smart.py).
import { useEffect, useRef, useState } from "react";
import { Grade, Icon } from "./ui.jsx";
import { GRADES, api, fr } from "./shared.js";
import { dFr } from "./Doctor.jsx";
import { dir, getLang, htmlLang, tr } from "./lang.js";
import { reply } from "./knowledge.js";

const MODES = {
  patient: {
    hello: "Bonjour ! Je réponds à vos questions sur la rétinopathie diabétique avec des sources fiables. Je ne pose pas de diagnostic.",
    chips: ["Explique mon dernier résultat", "Quels sont les stades de la maladie ?", "Comment protéger mes yeux ?", "À quelle fréquence faire contrôler ses yeux ?", "Quand faut-il consulter en urgence ?"],
    foot: "Informations générales : elles ne remplacent pas un avis médical. En cas d'urgence, contactez les secours.",
  },
  doctor: {
    hello: "Bonjour. Je cherche dans les sources cliniques et votre bibliothèque, ou dans les dossiers si vous parlez de patients.",
    chips: ["Quels patients ont une aggravation et aucun rendez-vous ?", "Patients avec HbA1c supérieure à 8", "Intervalles de contrôle selon le degré", "Prévalence selon l'HbA1c", "Quelles sont les limites du modèle ?"],
    foot: "Chaque réponse cite sa source : vérifiez-la avant toute décision.",
  },
};

export function Sources({ part }) {
  return (
    <p className="src">
      <span>Source :</span> {part.sources.map((s, i) => <span key={i}>{s.url ? <a href={s.url} target="_blank" rel="noreferrer">{s.name}</a> : s.name}</span>)}
      {part.check && <em>Lu dans un extrait : à vérifier dans le document original.</em>}
    </p>
  );
}

function MyResult({ r }) {
  if (r.none) return <p>{tr(r.waiting ? "Votre médecin n'a pas encore validé votre examen." : "Vous n'avez pas encore de résultat validé par un médecin.")}</p>;
  return <p><b>{tr("Votre dernier résultat validé ({d}, {e}) :", { d: dFr(r.day), e: tr(r.eye) })}</b> {r.grade != null ? `${tr("degré {n}", { n: r.grade })}, ${tr(GRADES[r.grade].name).toLowerCase()}. ${tr(GRADES[r.grade].advice)}` : tr(r.detected ? "Signes de rétinopathie" : "Pas de signe de rétinopathie")}</p>;
}

function Answer({ m, onOpen }) {
  const r = m.data;
  if (!r) return <p>{fr(tr(m.text))}</p>;
  if (r.kind === "records") return (
    <>
      <p>{r.rows.length ? `${r.rows.length} dossier(s)` : "Aucun dossier"} : {r.filters.map((x) => tr(x)).join(", ")}.</p>
      {r.rows.length > 0 && <ul className="hits">{r.rows.slice(0, 12).map((x) => <li key={x.patient_id}><button onClick={() => onOpen(x.patient_id)}><b>{x.code}{x.name ? ` · ${x.name}` : ""}</b><Grade g={x.grade} /></button></li>)}</ul>}
      {r.rows.length > 12 && <p className="src">Les 12 premiers sont affichés. Liste complète dans « Gestion des patients ».</p>}
    </>
  );
  const [first, ...rest] = r.parts;
  return (
    <>
      {r.urgent && <p><b>Cela peut être une urgence.</b></p>}
      {r.result && <MyResult r={r.result} />}
      {r.text ? <p>{r.text}</p> : first && <p><b>{first.title}</b>{`\n${first.text}`}</p>}
      {r.text ? r.parts.map((p, i) => <div key={p.id}><p className="src">[{i + 1}] {p.title}</p><Sources part={p} /></div>) : first && <Sources part={first} />}
      {!r.text && rest.length > 0 && rest.map((p) => <details key={p.id}><summary>{p.title}</summary><p>{p.text}</p><Sources part={p} /></details>)}
      {r.text && <p className="src">Réponse reformulée par un modèle local à partir de ces passages.</p>}
    </>
  );
}

export default function Chatbot({ mode, ctx, onOpen }) {      // remonté (key) à chaque changement d'espace, de compte ou de langue
  const M = MODES[mode], lang = getLang();
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const log = useRef(null);
  useEffect(() => { const last = log.current && [...log.current.querySelectorAll(".me")].pop(); if (last) log.current.scrollTop = last.offsetTop - log.current.offsetTop - 12;      // la question reste visible au-dessus de sa réponse
  }, [msgs, open]);

  const ask = async (question) => {
    const q = question.trim();
    if (q.length < 2 || busy) return;
    const say = (x) => setMsgs((l) => [...l, { from: "bot", ...x }]);
    setMsgs((l) => [...l, { from: "me", text: q }]); setText("");
    const local = mode === "patient" && lang === "fr" ? reply(q, ctx) : null;      // politesse et aide sur l'application : textes de knowledge.js
    if (local && ((!local.id && !local.unknown && !local.urgent) || (local.id === "resultat" && ctx && /affich/i.test(q)))) return say({ text: local.text });
    setBusy(true);
    try {
      const r = await api("/assistant", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question: q, mode, lang: lang === "ma" ? "ar" : lang }) });
      if (r.kind !== "unknown") say({ data: r, urgent: r.urgent });
      else say({ text: local?.id ? local.text : mode === "doctor" ? "Je n'ai rien trouvé dans les sources. Reformulez, ou ajoutez un document dans la bibliothèque." : "Je n'ai pas trouvé de réponse fiable à cette question. Demandez à votre médecin." });
    } catch (e) {
      say({ text: e.status === 401 ? "Connectez-vous à l'espace médecin pour utiliser cet assistant." : local ? local.text : "Le serveur ne répond pas. Réessayez.", urgent: local?.urgent });
    } finally { setBusy(false); }
  };

  return (
    <div className="chat screen-only" lang={htmlLang()} dir={dir()}>
      {open && (
        <div className="chat-panel" role="dialog" aria-label={tr("Assistant")}>
          <div className="chat-head">
            <b>Assistant</b>
            {msgs.length > 0 && <button className="link" onClick={() => setMsgs([])}>Recommencer</button>}
            <button className="chat-x" onClick={() => setOpen(false)} aria-label="Fermer l'assistant">×</button>
          </div>
          <div className="chat-log" ref={log} aria-live="polite">
            <div className="msg bot"><p>{M.hello}</p>{!msgs.length && <div className="chips-q">{M.chips.map((s) => <button key={s} onClick={() => ask(tr(s))}>{fr(tr(s))}</button>)}</div>}</div>
            {msgs.map((m, i) => <div key={i} className={`msg ${m.from} ${m.urgent ? "urgent" : ""}`}>{m.from === "me" ? <p translate="no">{m.text}</p> : <Answer m={m} onOpen={(id) => { setOpen(false); onOpen(id); }} />}</div>)}
            {busy && <p className="src" role="status">Recherche dans les sources…</p>}
          </div>
          <form className="chat-form" onSubmit={(e) => { e.preventDefault(); ask(text); }}>
            <input value={text} maxLength="500" onChange={(e) => setText(e.target.value)} placeholder="Posez votre question…" aria-label="Votre question" />
            <button type="submit" disabled={busy}>Envoyer</button>
          </form>
          <p className="chat-foot">{M.foot}</p>
        </div>
      )}
      <button className="chat-fab" onClick={() => setOpen(!open)} aria-expanded={open}><Icon name="chat" /><span>{open ? "Fermer" : "Assistant"}</span></button>
    </div>
  );
}
