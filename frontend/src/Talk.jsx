// Conversation : questions écrites ou dictées, image ou document importé, réponses à copier ou à écouter.
import { useEffect, useRef, useState } from "react";
import { api } from "./shared.js";
import { LANGS, ask, dir, getLang, htmlLang, tr, withLang } from "./lang.js";
import { AddImage } from "./PatientEvolution.jsx";
import Reply from "./Replies.jsx";
import Retina from "./Retina.jsx";
import { FilePick, Icon, Loading, Logo } from "./ui.jsx";
import { canListen, canSpeak, hush, listen, speak } from "./voice.js";

const QUICK = {
  patient: ["Explique-moi mon résultat", "Compare mon dernier examen avec le précédent", "Est-ce que ma situation s'est aggravée ?", "Résume mon dossier médical", "Quels examens dois-je effectuer ?", "Comment protéger mes yeux ?"],
  doctor: ["Quels patients ont une aggravation et aucun rendez-vous ?", "Patients avec HbA1c supérieure à 8", "Intervalles de contrôle selon le degré", "Prévalence selon l'HbA1c", "Quelles sont les limites du modèle ?", "Degré 3 ou plus en attente de validation"],
};
const PICTO = { patient: ["exams", "compare", "monitoring", "reports", "followups", "shield"], doctor: ["alerts", "patients", "followups", "library", "info", "exams"] };      // même ordre que QUICK
const P = QUICK.patient, AFTER = {      // questions proposées au patient après une réponse
  result: [P[1], P[4], "Comment protéger mes yeux ?"], compare: ["Montre mon évolution", P[0]], evolution: [P[1], P[4]], summary: [P[0], "Montre mon évolution"],
  next: ["Comment protéger mes yeux ?", P[0]], sent: ["Quels sont les stades de la maladie ?", P[4]],
};
const INTRO = {
  patient: "Je suis RetinaIA. Posez une question sur vos yeux, ou importez une image de votre rétine.", doctor: "Je suis RetinaIA. Cherchez un patient ou une source, ou importez une image.",
};
const FOOT = {
  patient: "RetinaIA est une IA et peut se tromper. Vérifiez les informations importantes auprès de votre médecin.",
  doctor: "Chaque réponse cite sa source : vérifiez-la avant toute décision.",
};
const HINT = "Écrivez en français, en anglais, en arabe ou en darija : je réponds dans votre langue.";
const today = () => new Date().toLocaleDateString("sv-SE");      // AAAA-MM-JJ
const json = (body) => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

// Médecin : l'image est analysée puis enregistrée dans le dossier choisi
function AnalyseForm({ initial, onDone }) {
  const [file, setFile] = useState(initial);
  const [patients, setPatients] = useState([]);
  const [f, setF] = useState({ patient: "", eye: "Non précisé", date: today() });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  useEffect(() => { api("/patients").then(setPatients).catch((e) => setErr(e.message)); }, []);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault(); setErr(null); setBusy(true);
    const body = new FormData();
    body.append("file", file); body.append("eye", f.eye); body.append("exam_date", f.date);
    try { onDone((await api(`/patients/${f.patient}/exams`, { method: "POST", body })).id); } catch (x) { setErr(x.message); setBusy(false); }
  };
  return (
    <form className="add-img analyse" onSubmit={submit}>
      <FilePick file={file} onPick={setFile} busy={busy} />
      <label>Patient<select required value={f.patient} onChange={set("patient")}><option value="">Choisir un patient</option>{patients.map((p) => <option key={p.id} value={p.id} translate="no">{p.code}{p.name ? ` · ${p.name}` : ""}</option>)}</select></label>
      <label>Œil<select value={f.eye} onChange={set("eye")}>{["Non précisé", "Œil droit", "Œil gauche"].map((x) => <option key={x}>{x}</option>)}</select></label>
      <label>Date de l'examen<input type="date" required value={f.date} max={today()} onChange={set("date")} /></label>
      <button className="primary" disabled={!file || !f.patient || busy}>{busy ? "Analyse en cours…" : "Analyser et enregistrer"}</button>
      {err && <p className="error" role="alert">{err}</p>}
    </form>
  );
}

export default function Talk({ mode, base, chat, data, onChat, onData, onLogout, onOpen }) {      // chat : numéro de la conversation, ou null pour une nouvelle
  const doctor = mode === "doctor";
  const [msgs, setMsgs] = useState(chat ? null : []);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [file, setFile] = useState(undefined);      // undefined : panneau fermé
  const [over, setOver] = useState(false);          // fichier glissé au-dessus de la fenêtre
  const [mic, setMic] = useState(null);
  const [pick, setPick] = useState(false);          // choix de la langue parlée, avant l'écoute
  const [reading, setReading] = useState(null);
  const [copied, setCopied] = useState(null);
  const spoken = msgs?.filter((m) => !m.me && m.data?.lang).at(-1)?.data.lang;      // langue de la conversation
  const cid = useRef(chat), log = useRef(null), picker = useRef(null), field = useRef(null), alive = useRef(true);
  const fail = (e) => (e.status === 401 && onLogout ? onLogout() : setErr(e.message));

  useEffect(() => {
    alive.current = true;
    if (chat) api(`${base}/${chat}`).then((c) => alive.current && setMsgs(c.messages)).catch(fail);
    if (window.innerWidth > 720) field.current?.focus();
    return () => { alive.current = false; hush(); };
  }, []);
  useEffect(() => { const me = [...(log.current?.querySelectorAll(".turn.me") || [])].pop(); if (me) log.current.scrollTop = me.offsetTop - log.current.offsetTop - 16; }, [msgs, busy]);      // la question reste visible au-dessus de sa réponse
  useEffect(() => () => mic?.(), [mic]);
  useEffect(() => { const f = field.current; if (f) { f.style.height = "auto"; f.style.height = `${Math.min(f.scrollHeight, 150)}px`; } }, [text, msgs]);

  const aloud = ({ id, data: d }) => {
    if (reading === id) { hush(); return setReading(null); }
    const el = document.getElementById(`${mode}${id}`);
    if (!el) return;
    setErr(null);
    if (speak(el.innerText, () => setReading((r) => (r === id ? null : r)), d.lang)) setReading(id);
    else setErr("Aucune voix n'est installée sur cet appareil pour cette langue.");
  };
  const copy = async (id) => {
    try { await navigator.clipboard.writeText(document.getElementById(`${mode}${id}`).innerText); setCopied(id); setTimeout(() => setCopied((c) => (c === id ? null : c)), 1800); } catch { setErr("La copie est bloquée par le navigateur."); }
  };
  const vote = async (m, v) => {      // un deuxième clic retire l'avis
    try { const r = await api(`${base}/messages/${m.id}/vote`, { ...json({ vote: m.vote === v ? 0 : v }), method: "PUT" }); setMsgs((l) => l.map((x) => (x.id === m.id && !x.me ? { ...x, vote: r.vote } : x))); } catch (e) { fail(e); }
  };

  const send = async (question, { exam, voice } = {}) => {
    const q = question.trim();
    if (busy || (q.length < 2 && !exam)) return;
    setErr(null); setBusy(true); setText("");
    setMsgs((l) => [...l, { id: "temp", me: true, text: q, kind: exam ? "image" : null, data: { exam } }]);
    try {
      const r = await api(base, json({ chat: cid.current, text: q, exam, lang: voice || spoken || getLang(), voice: !!voice }));
      if (alive.current) setMsgs((l) => [...l.filter((m) => m.id !== "temp"), ...r.messages]);
      cid.current = r.chat.id; onChat(r.chat, alive.current);
    } catch (e) {
      setMsgs((l) => l.filter((m) => m.id !== "temp")); setText(q); fail(e);
    } finally { setBusy(false); field.current?.focus(); }
  };
  const openMic = () => { if (mic) { mic(); return setMic(null); } setPick(!pick); };
  const dictate = (l) => {
    setPick(false);
    if (!localStorage.getItem("voix-ok")) {
      if (!ask("Votre voix est transformée en texte par le service du navigateur (Google ou Microsoft) : elle quitte cet ordinateur. Continuer ?")) return;
      localStorage.setItem("voix-ok", "1");
    }
    setErr(null); hush();
    try {
      const stop = listen({ lang: l, onText: setText, onEnd: (t) => { setMic(null); if (t) send(t, { voice: l }); },
        onError: (k) => { setMic(null); if (k !== "aborted") setErr(k === "not-allowed" ? "Le micro est bloqué. Autorisez-le dans le navigateur." : k === "no-speech" ? "Je n'ai rien entendu. Réessayez." : "La dictée ne répond pas. Écrivez votre question."); } });
      setMic(() => stop);
    } catch { setErr("La dictée ne répond pas. Écrivez votre question."); }
  };
  const attach = () => picker.current.click();
  const take = (f) => {      // fichier choisi, glissé ou collé
    if (!f || busy) return;
    setErr(null);
    if (/^image\/(png|jpeg)$/.test(f.type)) return setFile(f);
    setErr("Formats acceptés : image JPG ou PNG.");
  };
  const sent = async (id) => { setFile(undefined); await onData(); send("", { exam: id }); };

  if (!msgs) return err ? <p className="error">{err}</p> : <Loading />;
  const last = msgs[msgs.length - 1], empty = !msgs.length, picture = (id) => (doctor ? `/api/exams/${id}/image/original` : `/api/portal/timeline/${id}/image`);
  const chips = empty ? QUICK[mode] : !busy && last && !last.me && mode === "patient" ? AFTER[last.kind] || P.slice(0, 3) : [];
  const suggestions = file === undefined && chips.length > 0 && (
    <div className={empty ? "ideas" : "chips-q"}>{chips.map((s, i) => { const q = withLang(spoken, () => tr(s)); return <button key={s} onClick={() => send(q)}>{empty && <Icon name={PICTO[mode][i]} />}<span translate="no" dir="auto">{q}</span></button>; })}</div>
  );
  return (
    <div className={`talk ${empty ? "empty" : ""}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOver(false); }} onDrop={(e) => { e.preventDefault(); setOver(false); take(e.dataTransfer.files[0]); }}>
      <div className="talk-log" ref={log} aria-live="polite">
        {empty && <div className="talk-hello"><div><h2>{data.name ? tr("Bonjour {n}", { n: data.name }) : "Bonjour"}</h2><p>{INTRO[mode]}</p><p>{HINT}</p></div><div className="eye"><Retina /></div></div>}
        {msgs.map((m) => m.me ? (
          <div key={m.id} className="turn me">
            {m.kind === "image" && <img src={picture(m.data.exam)} alt={tr("Image envoyée")} />}
            {m.text && <p translate="no" dir="auto">{m.text}</p>}
          </div>
        ) : (
          <div key={m.id} className={`turn bot ${m.kind === "urgent" ? "urgent" : ""}`}>
            <Logo />
            <div>
              <b className="who">RetinaIA</b>
              {withLang(m.data.lang, () => <div id={`${mode}${m.id}`} className="turn-body" lang={htmlLang()} dir={dir()}><Reply m={m} mode={mode} data={data} onAttach={attach} onOpen={onOpen} onChange={onData} /></div>)}
              <div className="turn-tools">
                <button className="tool" onClick={() => copy(m.id)}><Icon name={copied === m.id ? "check" : "copy"} />{copied === m.id ? "Copié" : "Copier"}</button>
                {canSpeak && <button className="tool" onClick={() => aloud(m)} aria-pressed={reading === m.id}><Icon name={reading === m.id ? "stop" : "sound"} />{reading === m.id ? "Arrêter" : "Écouter"}</button>}
                <button className="tool liked" onClick={() => vote(m, 1)} aria-pressed={m.vote === 1} title="J'aime" aria-label="J'aime"><Icon name="like" /></button>
                <button className="tool disliked" onClick={() => vote(m, -1)} aria-pressed={m.vote === -1} title="Je n'aime pas" aria-label="Je n'aime pas"><Icon name="dislike" /></button>
              </div>
            </div>
          </div>
        ))}
        {busy && <p className="thinking" role="status"><Logo /><span className="dots"><i /><i /><i /></span><span>Recherche en cours…</span></p>}
        {!empty && suggestions}
      </div>
      <div className="talk-foot">
        {err && <p className="error" role="alert">{err}</p>}
        {file !== undefined && (
          <div className="attach">
            {doctor ? <AnalyseForm key={file.name} initial={file} onDone={sent} /> : <AddImage key={file.name} initial={file} label="Analyser mon image" onAdded={(_, id) => sent(id)} />}
            <button className="link" onClick={() => setFile(undefined)}>Annuler</button>
          </div>
        )}
        <form className="composer" onSubmit={(e) => { e.preventDefault(); send(text); }}>
          <textarea ref={field} rows="1" dir={text ? "auto" : undefined} value={text} maxLength="500" onChange={(e) => setText(e.target.value)} placeholder={mic ? "Parlez maintenant…" : "Posez votre question…"} aria-label="Votre question"
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(text); } }} onPaste={(e) => { const f = e.clipboardData.files[0]; if (f) { e.preventDefault(); take(f); } }} />
          <div className="composer-row">
            <input ref={picker} type="file" accept="image/png,image/jpeg" hidden onChange={(e) => { take(e.target.files[0]); e.target.value = ""; }} />
            <button type="button" className="round text" onClick={attach} title="Importer une image de la rétine"><Icon name="plus" />Importer</button>
            <i />
            {canListen && <div className="mic" onMouseDown={(e) => e.preventDefault()} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setPick(false); }} onKeyDown={(e) => { if (pick && e.key === "Escape") { e.nativeEvent.stopPropagation(); setPick(false); } }}>
              {pick && <div className="mic-langs" role="menu"><b>Vous parlez en…</b>{LANGS.map(([k, name]) => <button key={k} type="button" role="menuitem" lang={k === "ma" ? "ar-MA" : k} translate="no" autoFocus={k === (spoken || getLang())} onClick={() => dictate(k)}>{name}</button>)}</div>}
              <button type="button" className={`round ${mic ? "live" : ""}`} onClick={openMic} aria-expanded={pick} aria-pressed={!!mic} title={mic ? "Arrêter" : "Parler"} aria-label={mic ? "Arrêter" : "Parler"}><Icon name={mic ? "stop" : "mic"} /></button></div>}
            <button className="round go" disabled={busy || text.trim().length < 2} title="Envoyer" aria-label="Envoyer"><Icon name="send" /></button>
          </div>
        </form>
        {empty && suggestions}
        <p className="muted small">{FOOT[mode]}</p>
      </div>
      {over && <div className="dropzone"><Icon name="upload" />Déposez le fichier ici</div>}
    </div>
  );
}
