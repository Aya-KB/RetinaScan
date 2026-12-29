import { useEffect, useRef, useState } from "react";
import { api, reducedMotion } from "./shared.js";
import { dFr, finalOf } from "./Doctor.jsx";
import { ExamCard, hasResult, loadRecord, verdictOf } from "./PatientCards.jsx";
import { buildReport, downloadReport } from "./report.js";
import Measures from "./Measures.jsx";
import Notifications, { Reminder } from "./Notifications.jsx";
import { tr } from "./lang.js";
import Assistant from "./Assistant.jsx";
import PatientEvolution, { AddImage } from "./PatientEvolution.jsx";
import { Loading, useProfile } from "./ui.jsx";
import { ConsentGate } from "./Privacy.jsx";
import { HealthFields, NO_HEALTH, healthError, healthOf } from "./PatientFields.jsx";
import Dossier from "./Dossier.jsx";
import { PatientVisits, whenFr } from "./Visits.jsx";
import Retina, { RetinaStages } from "./Retina.jsx";

const post = (path, body) => api(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });

function Field({ label, ...props }) {
  return <label>{label}<input required {...props} /></label>;
}

function Login({ onDone, register }) {
  const [signup, setSignup] = useState(false);
  const [f, setF] = useState({ name: "", username: "", password: "", confirm: "", ...NO_HEALTH });
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault(); setErr(null);
    if (signup) {
      if (!/^[a-z0-9](\.?[a-z0-9_+-])*@gmail\.com$/i.test(f.username.trim())) return setErr("L'identifiant doit être une adresse Gmail, par exemple nom@gmail.com.");
      if (f.name.trim().length < 2) return setErr("Indiquez votre nom.");
      if (f.password.length < 8) return setErr("Mot de passe : 8 caractères minimum.");
      if (f.password !== f.confirm) return setErr("Les deux mots de passe ne correspondent pas.");
      if (healthError(f)) return setErr(healthError(f));
    }
    setBusy(true);
    try {
      await post(signup ? "/portal/register" : "/portal/login", { name: f.name.trim(), username: f.username.trim(), password: f.password, ...(signup ? healthOf(f) : {}) });
      onDone();
    } catch (x) { setErr(x.message); } finally { setBusy(false); }
  };
  const switchMode = () => { setSignup(!signup); setErr(null); setF({ name: "", username: "", password: "", confirm: "", ...NO_HEALTH }); };
  return (
    <div className={signup ? "login long" : "login"}>
      <RetinaStages title="Dépister avant les premiers symptômes." text="Le diabète peut abîmer la rétine sans que la vue baisse. Envoyez une image de fond d'œil : elle est analysée tout de suite, et votre médecin peut vérifier le résultat." />
      <form onSubmit={submit}>
        <h2>{signup ? "Créer un compte" : "Connexion"}</h2>
        <p className="muted">{signup ? "Un dossier personnel sera créé à votre nom." : "Retrouvez vos images, vos résultats et les avis de votre médecin."}</p>
        {signup && <Field label="Nom complet" value={f.name} onChange={set("name")} minLength="2" maxLength="80" autoComplete="name" />}
        {signup && <><HealthFields f={f} set={set} /><p className="muted small">Votre médecin voit ces informations et peut les corriger.</p></>}
        <Field label={signup ? "Identifiant (adresse Gmail)" : "Identifiant"} value={f.username} onChange={set("username")} autoComplete="username" inputMode="email" autoCapitalize="none" spellCheck="false" maxLength="80" placeholder="nom@gmail.com" />
        {signup ? (
          <div className="row2">
            <Field label="Mot de passe" type="password" value={f.password} onChange={set("password")} autoComplete="new-password" />
            <Field label="Confirmer le mot de passe" type="password" value={f.confirm} onChange={set("confirm")} autoComplete="new-password" />
          </div>
        ) : <Field label="Mot de passe" type="password" value={f.password} onChange={set("password")} autoComplete="current-password" />}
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

// Image envoyée par le patient : l'IA répond tout de suite, la vérification du médecin est facultative.
function Analyse({ onSent }) {
  return (
    <div className="card">
      <h3>Analyser une image</h3>
      <p className="muted small">1. Envoyez votre image. 2. Le résultat s'affiche. 3. Si vous le voulez, demandez au médecin de le vérifier.</p>
      <AddImage label="Analyser mon image" onAdded={(_, id) => onSent(id)} />
      <p className="muted small">En cas de baisse soudaine de la vue ou de douleur, consultez tout de suite, quel que soit le résultat.</p>
    </div>
  );
}

function State({ e }) {
  if (e.status !== "pending") return <p className="state">{tr("Vérifié par {n}", { n: e.reviewed_by })}</p>;
  return <p className="state pending">{!hasResult(e) ? "En attente du médecin" : e.asked ? "Vérification demandée au médecin" : "Pas encore vérifié par un médecin"}</p>;
}

function Record({ onLogout, go }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [report, setReport] = useState(null);
  const [shown, setShown] = useState(null);      // examen affiché en grand ; par défaut le plus récent
  const top = useRef(null);
  const fail = (e) => (e.status === 401 ? onLogout() : setErr(e.message));
  const load = () => loadRecord().then((d) => { setData(d); setErr(null); }).catch(fail);
  useEffect(() => {
    load();
    const t = setInterval(load, 20000);
    return () => clearInterval(t);
  }, []);
  if (!data) return err ? <p className="error doc-msg">{err}</p> : <Loading />;
  const { patient: p, followup: next, visit, clinic } = data.record, exams = [...data.exams].reverse();
  const main = exams.find((e) => e.id === shown) || exams.find(hasResult) || exams[0];
  const see = (id) => { setShown(id); setTimeout(() => top.current?.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "start" }), 60); };
  const open = async (e) => {
    try {
      setReport({ id: e.id, name: `compte-rendu_${e.exam_date}.html`, html: await buildReport({ ...e, patient: p, clinic, reviews: [], comments: e.messages, followup: next, history: data.exams }, true) });
      setTimeout(() => document.getElementById("patient-report")?.scrollIntoView({ block: "center" }), 60);
    } catch (x) { fail(x); }
  };
  const withdraw = async (id) => {
    if (!window.confirm(tr("Retirer cette image de votre dossier ?"))) return;
    try { await post(`/portal/timeline/${id}/withdraw`); if (shown === id) setShown(null); load(); } catch (e) { fail(e); }
  };
  return (
    <div className="portal">
      <header className="hero-band">
        <div>
          <p>{[tr("Dossier {c}", { c: p.code }), p.birth_year && tr("né(e) en {y}", { y: p.birth_year }), p.diabetes && tr("diabète : {d}", { d: tr(p.diabetes) })].filter(Boolean).join(", ")}</p>
          <h2>{tr("Bonjour {n}", { n: p.name || p.code })}</h2>
          <p className="lead">{main && hasResult(main) ? tr("Dernier résultat : examen du {d}.", { d: dFr(exams.find(hasResult).exam_date) }) : "Envoyez une image de votre rétine pour recevoir un premier résultat."}</p>
        </div>
        <div className="eye"><Retina /></div>
      </header>
      {err && <p className="error" role="alert">{err}</p>}
      <Analyse onSent={async (id) => { await load(); see(id); }} />
      {next && (
        <div className={`next-visit ${next.state}`}>
          <b>{tr(next.state === "overdue" ? "Contrôle en retard" : "Prochain contrôle")} : {dFr(next.due_date)}</b>
          {next.visit ? <p>{tr("Rendez-vous confirmé : {d}", { d: whenFr(next.visit) })}</p> : <p>{next.state === "overdue" ? "Prenez rendez-vous dès que possible." : "Un contrôle régulier est important même si vous voyez bien."}{next.note ? ` ${tr("Consigne :")} ${next.note}` : ""}</p>}
          <div className="actions"><button className="light" onClick={() => go("visits")}>{next.visit ? "Voir le rendez-vous" : "Demander un rendez-vous"}</button>{!next.visit && <a className="link" href="/api/portal/followup.ics" download>Ajouter à mon agenda</a>}</div>
        </div>
      )}
      {!next && visit && <div className="next-visit"><b>{tr("Rendez-vous confirmé : {d}", { d: whenFr(visit) })}</b><div className="actions"><button className="light" onClick={() => go("visits")}>Voir le rendez-vous</button></div></div>}
      <div ref={top} className="p-main">
        {main ? <><h3 className="sec">{main.id === exams.find(hasResult)?.id ? "Dernier résultat" : "Résultat de l'examen"}</h3><ExamCard key={main.id} id={main.id} data={data} onChange={load} /></> : <p className="empty-state">Aucun résultat pour le moment.</p>}
      </div>
      {exams.length > 0 && <h3 className="sec">Mes examens</h3>}
      <div className="p-cards">
        {exams.map((e) => {
          const f = finalOf(e);
          return (
            <article key={e.id}>
              <img src={`/api/portal/timeline/${e.id}/image`} alt={tr("Examen du {d}", { d: dFr(e.exam_date) })} />
              <div>
                <b>{dFr(e.exam_date)}, {tr(e.eye)}</b>
                {hasResult(e) && <p>{verdictOf(e)}{f.grade != null ? `, ${tr("degré {n}", { n: f.grade })} / 4` : ""}</p>}
                <State e={e} />
                <div className="p-acts">
                  {hasResult(e) && e.id !== main.id && <button className="secondary" onClick={() => see(e.id)}>Voir le résultat</button>}
                  {hasResult(e) && <button className="secondary" onClick={() => open(e)}>Voir le compte rendu</button>}
                  {e.status === "pending" && e.mine && <button className="link danger" onClick={() => withdraw(e.id)}>Retirer</button>}
                </div>
              </div>
            </article>
          );
        })}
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

const TABS = [["record", "Mes résultats"], ["dossier", "Mon dossier médical"], ["visits", "Rendez-vous"], ["evolution", "Mon évolution"], ["measures", "Mes mesures"], ["notes", "Notifications"]];

const ready = (u) => !!u && !u.must_change && !!u.consent_at && !u.choose;      // mot de passe choisi, accord donné, médecin connu

export default function PatientSpace({ onUser, onAccount }) {
  const [status, setStatus] = useState(null);
  const [err, setErr] = useState(null);
  const [tab, setTab] = useState("record");
  const [sent, setSent] = useState(0);           // image envoyée depuis l'assistant : les résultats sont relus
  const [notes, setNotes] = useState(null);      // notifications et rappel de contrôle
  const load = () => api("/portal/status").then((s) => { setStatus(s); onUser(ready(s.user) ? { ...s.user, id: s.user.username } : null); }).catch(() => setErr("L'espace patient ne répond pas. Relancez l'API."));
  useEffect(() => { load(); }, []);
  useProfile(load);
  const name = ready(status?.user) ? status.user.username : null;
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
  if (!name) return <ConsentGate user={status.user} onDone={load} onLogout={logout} />;
  return (
    <>
      <div className="p-bar screen-only">
        <div className="tabs-l">
          {TABS.map(([k, label]) => <button key={k} className={tab === k ? "active" : ""} onClick={() => setTab(k)}><span>{label}</span>{k === "notes" && notes?.unread > 0 && <i>{notes.unread}</i>}</button>)}
        </div>
      </div>
      <div className="p-remind screen-only"><Reminder r={notes?.reminder} /></div>
      {tab === "evolution" && <div className="screen-only"><PatientEvolution onLogout={logout} /></div>}
      {tab === "measures" && <div className="screen-only"><MyMeasures onLogout={logout} /></div>}
      {tab === "notes" && notes && <div className="screen-only"><Notifications data={notes} onRead={loadNotes} go={setTab} /></div>}
      {tab === "dossier" && <div className="screen-only"><Dossier user={status.user} go={setTab} onLogout={logout} /></div>}
      {tab === "visits" && <div className="screen-only"><PatientVisits onLogout={logout} /></div>}
      {tab === "record" && <div className="screen-only"><Record key={sent} go={setTab} onLogout={logout} /></div>}
      <Assistant key={name} mode="patient" onLogout={logout} onAccount={onAccount} onSent={() => setSent((n) => n + 1)} />
    </>
  );
}
