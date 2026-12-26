// Conversation du patient avec l'assistant : questions écrites ou dictées, envoi d'une image, réponses avec les éléments du dossier.
import { useEffect, useRef, useState } from "react";
import { api } from "./shared.js";
import { dFr } from "./Doctor.jsx";
import { ask, getLang, tr } from "./lang.js";
import { AddImage } from "./PatientEvolution.jsx";
import { EvolutionCard, ExamCard, NextVisit, PairCard, Summary } from "./PatientCards.jsx";
import { Sources } from "./Chatbot.jsx";
import { Icon, Loading, Logo } from "./ui.jsx";
import { canListen, canSpeak, hush, listen, speak } from "./voice.js";

const QUICK = ["Explique-moi mon résultat", "Compare mon dernier examen avec le précédent", "Est-ce que ma situation s'est aggravée ?", "Résume mon dossier médical", "Quels examens dois-je effectuer ?"];
const AFTER = {      // questions proposées après chaque réponse
  result: [QUICK[1], QUICK[4], "Comment protéger mes yeux ?"], compare: ["Montre mon évolution", QUICK[0]], evolution: [QUICK[1], QUICK[4]], summary: [QUICK[0], "Montre mon évolution"],
  next: ["Comment protéger mes yeux ?", QUICK[0]], sent: ["Quels sont les stades de la maladie ?", QUICK[4]], unknown: QUICK, hello: QUICK,
};

function Reply({ m, data, onAttach }) {
  const d = m.data, parts = d.parts || [];
  switch (m.kind) {
    case "hello": return <p>Bonjour ! Je peux expliquer un résultat validé, comparer vos examens ou résumer votre dossier. Que voulez-vous savoir ?</p>;
    case "send": return <><p>Importez une photo de votre rétine. L'IA l'analyse, puis votre médecin vérifie le résultat avant qu'il s'affiche ici.</p><button className="primary auto" onClick={onAttach}><Icon name="upload" />Importer une image</button></>;
    case "sent": return <ExamCard id={d.exam} data={data} />;
    case "result": return <><p>Voici votre dernier résultat validé.</p><ExamCard id={d.exam} data={data} /></>;
    case "noresult": return <p>{data.exams.length ? "Votre médecin n'a pas encore validé votre image. Le résultat apparaîtra dans « Mes résultats »." : "Vous n'avez pas encore d'examen. Importez une image de votre rétine pour demander un avis."}</p>;
    case "compare": return <><p>Voici la comparaison de vos deux derniers examens validés.</p>{d.pairs.map((p) => <PairCard key={p.join()} pair={p} data={data} />)}<p className="muted small">Les images peuvent différer par l'appareil ou l'éclairage. Seul votre médecin peut interpréter un changement.</p></>;
    case "nocompare": return <p>Il faut deux examens validés du même œil pour comparer.</p>;
    case "evolution": return <><p>Voici vos résultats validés, dans le temps.</p><EvolutionCard data={data} /></>;
    case "summary": return <><p>Voici le résumé de votre dossier.</p><Summary data={data} /></>;
    case "next": return <><NextVisit next={data.record.followup} />{parts.map((p) => <div key={p.id}><p>{p.text}</p><Sources part={p} /></div>)}</>;
    case "answer": case "urgent": return (
      <>
        {m.kind === "urgent" && <p><b>Cela peut être une urgence.</b></p>}
        {d.text ? <><p>{d.text}</p>{parts.map((p) => <Sources key={p.id} part={p} />)}<p className="src">Réponse reformulée par un modèle local à partir de ces passages.</p></> : (
          <>
            <p><b>{parts[0].title}</b>{`\n${parts[0].text}`}</p><Sources part={parts[0]} />
            {parts.slice(1).map((p) => <details key={p.id}><summary>{p.title}</summary><p>{p.text}</p><Sources part={p} /></details>)}
          </>
        )}
      </>
    );
    default: return <p>Je n'ai pas trouvé de réponse fiable à cette question. Demandez à votre médecin.</p>;
  }
}

export default function PatientChat({ chat, data, onChat, onData, onLogout, autoRead }) {      // chat : numéro de la conversation, ou null pour une nouvelle
  const [msgs, setMsgs] = useState(chat ? null : []);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [file, setFile] = useState(undefined);      // undefined : panneau fermé
  const [mic, setMic] = useState(null);
  const [reading, setReading] = useState(null);
  const cid = useRef(chat), log = useRef(null), picker = useRef(null), field = useRef(null), read = useRef(null), alive = useRef(true);
  const fail = (e) => (e.status === 401 ? onLogout() : setErr(e.message));

  useEffect(() => {
    alive.current = true;
    if (chat) api(`/portal/chats/${chat}`).then((c) => alive.current && setMsgs(c.messages)).catch(fail);
    return () => { alive.current = false; hush(); };
  }, []);
  useEffect(() => { log.current?.lastElementChild?.scrollIntoView({ block: "nearest" }); const me = [...(log.current?.querySelectorAll(".turn.me") || [])].pop(); me?.scrollIntoView({ block: "start" }); }, [msgs, busy]);
  useEffect(() => () => mic?.(), [mic]);

  const aloud = (id) => {
    if (reading === id) { hush(); return setReading(null); }
    const el = document.getElementById(`m${id}`);
    if (!el) return;
    setErr(null);
    if (speak(el.innerText, () => setReading((r) => (r === id ? null : r)))) setReading(id);
    else setErr("Aucune voix n'est installée sur cet appareil pour cette langue.");
  };
  useEffect(() => { if (read.current) { const id = read.current; read.current = null; aloud(id); } }, [msgs]);

  const send = async (question, { exam, spoken } = {}) => {
    const q = question.trim();
    if (busy || (q.length < 2 && !exam)) return;
    setErr(null); setBusy(true); setText("");
    const temp = { id: "temp", me: true, text: q, kind: exam ? "image" : null, data: { exam } };
    setMsgs((l) => [...l, temp]);
    try {
      const r = await api("/portal/chats", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chat: cid.current, text: q, exam, lang: getLang() }) });
      cid.current = r.chat.id;
      if (alive.current) { if (canSpeak && (spoken || autoRead)) read.current = r.messages[1].id; setMsgs((l) => [...l.filter((m) => m.id !== "temp"), ...r.messages]); }
      onChat(r.chat, alive.current);
    } catch (e) {
      setMsgs((l) => l.filter((m) => m.id !== "temp")); setText(q); fail(e);
    } finally { setBusy(false); field.current?.focus(); }
  };
  const dictate = () => {
    if (mic) { mic(); return setMic(null); }
    if (!localStorage.getItem("voix-ok")) {
      if (!ask("Votre voix est transformée en texte par le service du navigateur (Google ou Microsoft) : elle quitte cet ordinateur. Continuer ?")) return;
      localStorage.setItem("voix-ok", "1");
    }
    setErr(null); hush();
    try {
      const stop = listen({ onText: setText, onEnd: (t) => { setMic(null); if (t) send(t, { spoken: true }); },
        onError: (k) => { setMic(null); if (k !== "aborted") setErr(k === "not-allowed" ? "Le micro est bloqué. Autorisez-le dans le navigateur." : k === "no-speech" ? "Je n'ai rien entendu. Réessayez." : "La dictée ne répond pas. Écrivez votre question."); } });
      setMic(() => stop);
    } catch { setErr("La dictée ne répond pas. Écrivez votre question."); }
  };
  const attach = () => picker.current.click();

  if (!msgs) return err ? <p className="error doc-msg">{err}</p> : <Loading />;
  const last = msgs[msgs.length - 1], empty = !msgs.length;
  const chips = empty ? QUICK : !busy && last && !last.me ? AFTER[last.kind] || QUICK.slice(0, 3) : [];
  return (
    <div className={`talk ${empty ? "empty" : ""}`}>
      <div className="talk-log" ref={log} aria-live="polite">
        {empty && <div className="talk-hello"><Logo /><h2>{tr("Bonjour {n}", { n: data.record.patient.name || data.record.patient.code })}</h2><p>Posez une question sur vos yeux, ou importez une image de votre rétine.</p></div>}
        {msgs.map((m) => m.me ? (
          <div key={m.id} className="turn me">
            {m.kind === "image" && <img src={`/api/portal/timeline/${m.data.exam}/image`} alt={tr("Image envoyée")} />}
            {m.text && <p translate="no">{m.text}</p>}
          </div>
        ) : (
          <div key={m.id} className={`turn bot ${m.kind === "urgent" ? "urgent" : ""}`}>
            <Logo />
            <div>
              <div id={`m${m.id}`} className="turn-body"><Reply m={m} data={data} onAttach={attach} /></div>
              {canSpeak && <button className="tool" onClick={() => aloud(m.id)} aria-pressed={reading === m.id}><Icon name={reading === m.id ? "stop" : "sound"} />{reading === m.id ? "Arrêter" : "Écouter"}</button>}
            </div>
          </div>
        ))}
        {busy && <p className="muted" role="status">Recherche dans votre dossier et les sources…</p>}
      </div>
      <div className="talk-foot">
        {err && <p className="error" role="alert">{err}</p>}
        {file !== undefined && (
          <div className="attach">
            <AddImage key={file?.name} initial={file} label="Envoyer au médecin" onAdded={async (_, id) => { setFile(undefined); await onData(); send("", { exam: id }); }} />
            <button className="link" onClick={() => setFile(undefined)}>Annuler</button>
          </div>
        )}
        {file === undefined && chips.length > 0 && <div className="chips-q">{chips.map((s) => <button key={s} onClick={() => send(tr(s))}>{s}</button>)}</div>}
        <form className="composer" onSubmit={(e) => { e.preventDefault(); send(text); }}>
          <input ref={picker} type="file" accept="image/png,image/jpeg" hidden onChange={(e) => { if (e.target.files[0]) setFile(e.target.files[0]); e.target.value = ""; }} />
          <button type="button" className="round" onClick={attach} title="Importer une image de la rétine" aria-label="Importer une image de la rétine"><Icon name="picture" /></button>
          <input ref={field} value={text} maxLength="500" onChange={(e) => setText(e.target.value)} placeholder={mic ? "Parlez maintenant…" : "Posez votre question…"} aria-label="Votre question" />
          {canListen && <button type="button" className={`round ${mic ? "live" : ""}`} onClick={dictate} aria-pressed={!!mic} title="Parler" aria-label="Parler"><Icon name="mic" /></button>}
          <button className="round go" disabled={busy || text.trim().length < 2} title="Envoyer" aria-label="Envoyer"><Icon name="send" /></button>
        </form>
        <p className="muted small">L'assistant aide à comprendre, il ne pose pas de diagnostic. Baisse soudaine de la vue ou douleur : consultez tout de suite.</p>
      </div>
    </div>
  );
}
