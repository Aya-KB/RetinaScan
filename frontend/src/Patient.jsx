import { useEffect, useState } from "react";
import { GRADES, api } from "./shared.js";
import { dFr } from "./Doctor.jsx";
import { buildReport, downloadReport } from "./report.js";
import Measures from "./Measures.jsx";
import Notifications, { Reminder } from "./Notifications.jsx";
import { tr } from "./lang.js";
import PatientAssistant from "./PatientAssistant.jsx";
import PatientEvolution, { AddImage } from "./PatientEvolution.jsx";
import { Loading } from "./ui.jsx";
import Retina, { RetinaStages } from "./Retina.jsx";

const post = (path, body) => api(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });

function Field({ label, ...props }) {
  return <label>{label}<input required {...props} /></label>;
}

function Login({ onDone, register }) {
  const [signup, setSignup] = useState(false);
  const [f, setF] = useState({ name: "", username: "", password: "", confirm: "" });
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault(); setErr(null);
    if (signup) {
      if (!/^[A-Za-z0-9_.-]{3,40}$/.test(f.username)) return setErr("Identifiant : 3 caractères minimum, sans espace, accent ni @.");
      if (f.name.trim().length < 2) return setErr("Indiquez votre nom.");
      if (f.password.length < 8) return setErr("Mot de passe : 8 caractères minimum.");
      if (f.password !== f.confirm) return setErr("Les deux mots de passe ne correspondent pas.");
    }
    setBusy(true);
    try {
      await post(signup ? "/portal/register" : "/portal/login", { name: f.name.trim(), username: f.username.trim(), password: f.password });
      onDone();
    } catch (x) { setErr(x.message); } finally { setBusy(false); }
  };
  const switchMode = () => { setSignup(!signup); setErr(null); setF({ name: "", username: "", password: "", confirm: "" }); };
  return (
    <div className="login">
      <RetinaStages title="Dépister avant les premiers symptômes." text="Le diabète peut abîmer la rétine sans que la vue baisse. Envoyez une image de fond d'œil : votre médecin l'examine et vous répond ici." />
      <form onSubmit={submit}>
        <h2>{signup ? "Créer un compte" : "Connexion"}</h2>
        <p className="muted">{signup ? "Un dossier personnel sera créé à votre nom." : "Retrouvez vos demandes et les résultats validés par votre médecin."}</p>
        {signup && <Field label="Nom complet" value={f.name} onChange={set("name")} />}
        <Field label="Identifiant" value={f.username} onChange={set("username")} autoComplete="username" />
        <Field label="Mot de passe" type="password" value={f.password} onChange={set("password")} autoComplete={signup ? "new-password" : "current-password"} />
        {signup && <Field label="Confirmer le mot de passe" type="password" value={f.confirm} onChange={set("confirm")} autoComplete="new-password" />}
        {err && <p className="error" role="alert">{err}</p>}
        <button className="primary" disabled={busy}>{signup ? "Créer mon compte" : "Se connecter"}</button>
        {(register || signup) && <button type="button" className="link" onClick={switchMode}>{signup ? "J'ai déjà un compte" : "Nouvel utilisateur ? Créer un compte"}</button>}
      </form>
    </div>
  );
}

function NewPassword({ onDone, onLogout }) {
  const [f, setF] = useState({ current: "", new: "", confirm: "" });
  const [err, setErr] = useState(null);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault(); setErr(null);
    if (f.new.length < 8) return setErr("8 caractères minimum.");
    if (f.new !== f.confirm) return setErr("Les deux mots de passe ne correspondent pas.");
    try { await post("/portal/password", { current: f.current, new: f.new }); onDone(); } catch (x) { setErr(x.message); }
  };
  return (
    <form className="auth" onSubmit={submit}>
      <h2>Choisissez votre mot de passe</h2>
      <p className="muted">Première connexion : remplacez le mot de passe provisoire.</p>
      <Field label="Mot de passe provisoire" type="password" value={f.current} onChange={set("current")} />
      <Field label="Nouveau mot de passe" type="password" value={f.new} onChange={set("new")} autoComplete="new-password" />
      <Field label="Confirmer" type="password" value={f.confirm} onChange={set("confirm")} autoComplete="new-password" />
      {err && <p className="error" role="alert">{err}</p>}
      <button className="primary">Enregistrer</button>
      <button type="button" className="link" onClick={onLogout}>Se déconnecter</button>
    </form>
  );
}

// Demande d'avis : envoi d'une image, puis état des demandes. Aucun résultat n'est montré avant la validation du médecin.
function Requests({ onLogout, onSent, version }) {
  const [list, setList] = useState([]);
  const [err, setErr] = useState(null);
  const fail = (e) => (e.status === 401 ? onLogout() : setErr(e.message));
  const load = () => api("/portal/timeline").then((x) => { setList(x.filter((e) => e.status === "pending").reverse()); setErr(null); }).catch(fail);
  useEffect(() => { load(); }, [version]);      // relue en même temps que les résultats
  const withdraw = async (id) => {
    if (!window.confirm(tr("Retirer cette demande ? Le médecin ne l'examinera pas."))) return;
    try { await post(`/portal/timeline/${id}/withdraw`); load(); onSent(); } catch (e) { fail(e); }
  };
  return (
    <div className="card">
      <h3>Demander l'avis du médecin</h3>
      <p className="muted small">1. Envoyez votre image. 2. Le médecin l'examine. 3. Son avis et le compte rendu apparaissent sur cette page.</p>
      <AddImage label="Envoyer au médecin" onAdded={() => { load(); onSent(); }} />
      {err && <p className="error" role="alert">{err}</p>}
      {list.length > 0 && <ul className="my-imgs">{list.map((e) => <li key={e.id}><span>{dFr(e.exam_date)}, {tr(e.eye)}</span><span className="state pending">En attente du médecin</span>{e.mine && <button className="link danger" onClick={() => withdraw(e.id)}>Retirer</button>}</li>)}</ul>}
      <p className="muted small">En cas de baisse soudaine de la vue ou de douleur, consultez sans attendre cette réponse.</p>
    </div>
  );
}

function Messages({ list }) {
  if (!list?.length) return null;
  return <div className="doc-note">{list.map((m, i) => <p key={i} translate="no"><b>{m.doctor} :</b> {m.text}</p>)}</div>;
}

function Record({ onLogout }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [report, setReport] = useState(null);
  const [version, setVersion] = useState(0);
  const fail = (e) => (e.status === 401 ? onLogout() : setErr(e.message));
  const load = () => api("/portal/record").then((d) => { setData(d); setVersion((v) => v + 1); }).catch(fail);
  useEffect(() => {
    load();
    const t = setInterval(load, 20000);
    return () => clearInterval(t);
  }, []);
  if (err) return <p className="error doc-msg">{err}</p>;
  if (!data) return <Loading />;
  const { patient: p, exams, waiting, followup: next } = data;
  const last = exams[0];
  const verdict = (e) => tr(e.final_detected ? "Signes de rétinopathie" : "Pas de signe de rétinopathie");
  const open = async (e) => {
    try {
      setReport({ id: e.id, name: `compte-rendu_${e.exam_date}.html`, html: await buildReport({ ...e, patient: p, clinic: data.clinic, reviews: [], comments: e.messages.map((m) => ({ doctor: m.doctor, created_at: m.created_at, text: m.text })), ai: {} }, true) });
    } catch (x) { fail(x); }
  };
  return (
    <div className="portal">
      <header className="hero-band">
        <div>
          <p>{[tr("Dossier {c}", { c: p.code }), p.birth_year && tr("né(e) en {y}", { y: p.birth_year }), p.diabetes && tr("diabète : {d}", { d: tr(p.diabetes) })].filter(Boolean).join(", ")}</p>
          <h2>{tr("Bonjour {n}", { n: p.name || p.code })}</h2>
          <p className="lead">{last ? tr("Dernier avis reçu pour l'examen du {d}.", { d: dFr(last.exam_date) }) : waiting > 0 ? "Votre médecin n'a pas encore rendu son avis." : "Envoyez une image pour demander un premier avis."}</p>
        </div>
        <div className="eye"><Retina /></div>
      </header>
      <Requests onLogout={onLogout} onSent={load} version={version} />
      {next && (
        <div className={`next-visit ${next.state}`}>
          <b>{tr(next.state === "overdue" ? "Contrôle en retard" : "Prochain contrôle")} : {dFr(next.due_date)}</b>
          <p>{next.state === "overdue" ? "Prenez rendez-vous dès que possible." : "Un contrôle régulier est important même si vous voyez bien."}{next.note ? ` ${tr("Consigne :")} ${next.note}` : ""}</p>
          <a className="link" href="/api/portal/followup.ics" download>Ajouter à mon agenda</a>
        </div>
      )}
      {last ? (
        <div className="p-last" style={{ "--g": last.final_grade != null ? GRADES[last.final_grade].color : "var(--cobalt)" }}>
          <p className="muted">{tr("Dernier résultat validé, examen du {d}", { d: dFr(last.exam_date) })} ({tr(last.eye)})</p>
          <h3>{verdict(last)}{last.final_grade ? `, ${tr(GRADES[last.final_grade].name).toLowerCase()}` : ""}</h3>
          <p>{last.final_grade != null ? GRADES[last.final_grade].advice : last.final_detected ? "Un avis ophtalmologique est recommandé." : GRADES[0].advice}</p>
          <Messages list={last.messages} />
        </div>
      ) : <p className="empty-state">Aucun avis du médecin pour le moment.</p>}
      {exams.length > 0 && <h3 className="sec">Mes examens</h3>}
      <div className="p-cards">
        {exams.map((e) => (
          <article key={e.id}>
            <img src={`/api/portal/exams/${e.id}/image`} alt={tr("Examen du {d}", { d: dFr(e.exam_date) })} />
            <div>
              <b>{dFr(e.exam_date)}, {tr(e.eye)}</b>
              <p>{verdict(e)}{e.final_grade != null ? `, ${tr("degré {n}", { n: e.final_grade })} / 4` : ""}</p>
              <p className="muted small">{tr("Vérifié par {n}", { n: e.reviewed_by })}</p>
              <Messages list={e.messages} />
              <button className="secondary" onClick={() => open(e)}>Voir le compte rendu</button>
            </div>
          </article>
        ))}
      </div>
      {report && (
        <>
          <div className="actions">
            <button className="primary auto" onClick={() => document.getElementById("patient-report").contentWindow.print()}>Imprimer ou enregistrer en PDF</button>
            <button className="secondary auto" onClick={() => downloadReport(report.html, report.name)}>Télécharger</button>
            <button className="link" onClick={() => setReport(null)}>Fermer</button>
          </div>
          <iframe id="patient-report" className="report-frame" title="Compte rendu" srcDoc={report.html} />
        </>
      )}
    </div>
  );
}

// Mesures saisies par le patient ou par son médecin
function MyMeasures({ onLogout }) {
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState(null);
  const fail = (e) => (e.status === 401 ? onLogout() : setErr(e.message));
  useEffect(() => { api("/portal/measures").then(setRows).catch(fail); }, []);
  if (!rows) return err ? <p className="error doc-msg">{err}</p> : <Loading />;
  return (
    <div className="portal">
      <div className="phead"><div><h2>Mes mesures</h2><p className="muted">Notez vos résultats d'analyses et votre tension. Votre médecin les voit dans votre dossier.</p></div></div>
      <div className="card">
        <Measures patient rows={rows} onAdd={async (m) => setRows(await post("/portal/measures", m))}
          onDelete={async (id) => { if (window.confirm(tr("Supprimer cette mesure ?"))) try { setRows(await api(`/portal/measures/${id}`, { method: "DELETE" })); } catch (e) { fail(e); } }} />
        <p className="muted small">Les valeurs à atteindre sont personnelles : elles se fixent avec votre médecin.</p>
      </div>
    </div>
  );
}

const TABS = [["record", "Mes résultats"], ["evolution", "Mon évolution"], ["measures", "Mes mesures"], ["notes", "Notifications"]];

export default function PatientSpace({ onUser }) {
  const [status, setStatus] = useState(null);
  const [err, setErr] = useState(null);
  const [tab, setTab] = useState("record");
  const [sent, setSent] = useState(0);           // image envoyée depuis l'assistant : les résultats sont relus
  const [notes, setNotes] = useState(null);      // notifications et rappel de contrôle
  const load = () => api("/portal/status").then((s) => { setStatus(s); onUser?.(s.user?.username ?? null); }).catch(() => setErr("L'espace patient ne répond pas. Relancez l'API."));
  useEffect(() => { load(); }, []);
  const name = status?.user && !status.user.must_change ? status.user.username : null;
  const loadNotes = () => api("/portal/notifications").then(setNotes).catch((e) => { if (e.status === 401) { setNotes(null); load(); } });
  useEffect(() => {
    setNotes(null);
    if (!name) return;
    loadNotes();
    const t = setInterval(loadNotes, 30000);
    return () => clearInterval(t);
  }, [name]);
  const logout = async () => { await post("/portal/logout").catch(() => {}); setTab("record"); load(); };
  if (err) return <p className="error doc-msg">{err}</p>;
  if (!status) return <Loading />;
  if (!status.user) return <Login onDone={load} register={status.register !== false} />;
  if (status.user.must_change) return <NewPassword onDone={load} onLogout={logout} />;
  return (
    <>
      <div className="p-bar screen-only">
        <div className="tabs-l">
          {TABS.map(([k, label]) => <button key={k} className={tab === k ? "active" : ""} onClick={() => setTab(k)}><span>{label}</span>{k === "notes" && notes?.unread > 0 && <i>{notes.unread}</i>}</button>)}
        </div>
        <span>{status.user.username} <button className="link" onClick={logout}>Se déconnecter</button></span>
      </div>
      <div className="p-remind screen-only"><Reminder r={notes?.reminder} /></div>
      {tab === "evolution" && <div className="screen-only"><PatientEvolution onLogout={logout} /></div>}
      {tab === "measures" && <div className="screen-only"><MyMeasures onLogout={logout} /></div>}
      {tab === "notes" && notes && <div className="screen-only"><Notifications data={notes} onRead={loadNotes} go={setTab} /></div>}
      {tab === "record" && <div className="screen-only"><Record key={sent} onLogout={logout} /></div>}
      <PatientAssistant key={name} onLogout={logout} onSent={() => setSent((n) => n + 1)} />
    </>
  );
}
