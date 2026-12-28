// Espace administrateur : comptes, examens, notifications, journal, modèles, réglages, sauvegarde et restauration
import { useEffect, useRef, useState } from "react";
import { GRADES, api, pct } from "./shared.js";
import { AuthForm, DoctorPassword, dFr, dtFr } from "./Doctor.jsx";
import { Dossier, NO_PRO, ProFields, proError, proOf } from "./Credentials.jsx";
import { CountUp, Icon, Loading } from "./ui.jsx";
import { ask, tr } from "./lang.js";

const SECTIONS = [["overview", "Vue d'ensemble", "dashboard"], ["doctors", "Médecins et admins", "patients"], ["accounts", "Accès patients", "key"],
  ["alerts", "Notifications", "alerts"], ["journal", "Journal d'activité", "reports"], ["settings", "Paramètres", "settings"], ["system", "Système et sauvegarde", "system"]];
const json = (method, body) => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const size = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} Go` : `${(n / 1e6).toFixed(1)} Mo`).replace(".", ",");
const has = (q, ...v) => v.some((x) => (x || "").toLowerCase().includes(q.trim().toLowerCase()));
const State = ({ color, children }) => <span className="st-badge" style={{ "--s": color }}>{children}</span>;
const OK = "#2e8b6a", WAIT = "#d9962b", OFF = "#6b6d8f";

function Head({ title, text, children }) {
  return <div className="phead"><div><h2>{title}</h2><p className="muted">{text}</p></div>{children}</div>;
}

// Identifiants provisoires : affichés une seule fois
function Secret({ value, onClose }) {
  return (
    <div className="access" role="status">
      <p>{value.name ? "Nom" : "Identifiant"} : <code>{value.name || value.username}</code> Mot de passe provisoire : <code>{value.password}</code><br />
        Notez-le et remettez-le à la personne : il ne sera plus affiché. Elle devra le changer à sa première connexion.</p>
      <button className="link" onClick={onClose}>C'est noté</button>
    </div>
  );
}

function Lines({ rows }) {
  if (!rows.length) return <p className="empty-state">Aucune activité enregistrée.</p>;
  return (
    <div className="tablewrap">
      <table className="etable flat">
        <thead><tr><th>Action</th><th>Détail</th><th>Par</th><th>Date</th></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.id}><td>{r.action}</td><td data-l="Détail">{r.detail || "–"}</td><td data-l="Par">{r.actor}</td><td>{dtFr(r.at)}</td></tr>)}</tbody>
      </table>
    </div>
  );
}

function Overview({ go, fail }) {
  const [o, setO] = useState(null);
  const [rows, setRows] = useState([]);
  useEffect(() => { Promise.all([api("/admin/overview"), api("/admin/journal")]).then(([a, j]) => { setO(a); setRows(j.slice(0, 6)); }).catch(fail); }, []);
  if (!o) return <Loading />;
  const max = Math.max(1, ...o.days.map((d) => d.exams)), total = o.days.reduce((s, d) => s + d.exams, 0);
  const kpis = [["Médecins actifs", o.doctors, "doctors"], ["Patients", o.patients, "accounts"], ["Examens", o.exams], ["Comptes rendus", o.reports], ["Notifications", o.alerts, "alerts", true]];
  const states = [["En attente", o.pending, WAIT], ["Validés", o.validated, OK], ["Corrigés", o.corrected, "#2b3fd6"], ["IA seule", o.ai_only, OFF]], top = Math.max(1, ...o.grades);
  return (
    <>
      <Head title="Vue d'ensemble" text="L'activité de l'application, en totaux anonymes." />
      <div className="kpis">{kpis.map(([label, n, to, hot]) => <button key={label} disabled={!to} className={hot && n > 0 ? "hot" : ""} onClick={() => go(to)}><b><CountUp value={n} /></b><span>{label}</span></button>)}</div>
      <div className="dash">
        <div className="card">
          <h3>Répartition par degré</h3>
          <div className="columns">
            {GRADES.map((g, i) => <div key={g.name}><b>{o.grades[i]}</b><i style={{ height: `${(o.grades[i] / top) * 120 + 4}px`, background: g.color, animationDelay: `${i * 0.08}s` }} /><span>{i} · {i ? g.name : "Aucune"}</span></div>)}
          </div>
          <p className="muted small">Degré du médecin s'il existe, sinon estimation de l'IA.{o.no_grade > 0 && ` ${o.no_grade} examen(s) sans degré.`}</p>
        </div>
        <div className="card">
          <h3>Suivi des examens</h3>
          <dl className="sys"><div><dt>Analysés par l'IA</dt><dd>{o.exams}</dd></div>{states.map(([l, n, c]) => <div key={l}><dt><State color={c}>{l}</State></dt><dd>{n}</dd></div>)}</dl>
          {o.exams > 0 && <div className="split" aria-hidden="true">{states.map(([l, n, c]) => n > 0 && <i key={l} style={{ flex: n, background: c }} />)}</div>}
        </div>
      </div>
      <div className="card">
        <h3>Examens ajoutés ces 14 derniers jours : {total}</h3>
        <div className="columns days">
          {o.days.map((d, i) => <div key={d.day}><b>{d.exams || ""}</b><i style={{ height: `${(d.exams / max) * 110 + 3}px`, background: d.exams ? "var(--cobalt)" : "var(--line)", animationDelay: `${i * 0.03}s` }} /><span>{d.day.slice(8)}/{d.day.slice(5, 7)}</span></div>)}
        </div>
      </div>
      <div className="sec-row"><h3 className="sec">Dernières actions</h3><button className="link" onClick={() => go("journal")}>Tout le journal</button></div>
      <Lines rows={rows} />
    </>
  );
}

function Doctors({ fail }) {
  const [list, setList] = useState(null);
  const [form, setForm] = useState(null);      // { name, is_admin }
  const [secret, setSecret] = useState(null);
  const [mine, setMine] = useState(false);
  const [open, setOpen] = useState(null);      // compte dont le dossier est affiché
  const [err, setErr] = useState(null);
  const load = () => api("/admin/doctors").then(setList).catch(fail);
  useEffect(() => { load(); }, []);
  const run = (question, call) => async () => {
    if (question && !ask(question)) return;
    try { const r = await call(); setSecret(r.password ? r : null); load(); } catch (e) { fail(e); }
  };
  const create = async (e) => {
    e.preventDefault(); setErr(null);
    if (form.name.trim().length < 2) return setErr("Indiquez un nom.");
    const bad = !form.is_admin && proError(form);
    if (bad) return setErr(bad);
    try { setSecret(await api("/admin/doctors", json("POST", form.is_admin ? { name: form.name, is_admin: true } : { name: form.name, ...proOf(form), seen: form.seen }))); setForm(null); load(); } catch (x) { x.status === 401 ? fail(x) : setErr(x.message); }
  };
  const rename = (d) => async () => {
    const name = window.prompt(tr(`Nouveau nom pour ${d.name} (il sert aussi à se connecter) :`), d.name)?.trim();
    if (name && name !== d.name) run(null, patch(d, { name }))();
  };
  const patch = (d, body) => () => api(`/admin/doctors/${d.id}`, json("PATCH", body));
  const show = (d) => { setOpen(d); setForm(null); setSecret(null); window.scrollTo({ top: 0, behavior: "smooth" }); };
  if (!list) return <Loading />;
  return (
    <>
      <Head title="Médecins et admins" text="Deux types de comptes séparés : un médecin n'ouvre que l'espace médecin, un administrateur que l'espace admin."><button className="primary auto" onClick={() => { setForm({ name: "", is_admin: false, seen: false, ...NO_PRO }); setSecret(null); setOpen(null); setErr(null); }}>Ajouter un compte</button></Head>
      {form && (
        <form className="mini-form" onSubmit={create}>
          <h3>Nouveau compte</h3>
          <label>Nom<input autoFocus value={form.name} placeholder={form.is_admin ? "Nom et prénom" : "Dr Martin"} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
          <label>Type de compte<select value={form.is_admin ? "admin" : "doctor"} onChange={(e) => setForm({ ...form, is_admin: e.target.value === "admin" })}><option value="doctor">Médecin</option><option value="admin">Administrateur</option></select></label>
          {!form.is_admin && <><ProFields f={form} set={(k) => (e) => setForm({ ...form, [k]: e.target.value })} />
            <label className="check"><input type="checkbox" checked={form.seen} onChange={(e) => setForm({ ...form, seen: e.target.checked })} /> J'ai contrôlé son justificatif (carte, diplôme ou attestation)</label></>}
          {err && <p className="error" role="alert">{err}</p>}
          <div className="actions"><button className="primary auto" disabled={!form.is_admin && !form.seen}>Créer le compte</button><button type="button" className="secondary auto" onClick={() => setForm(null)}>Annuler</button></div>
        </form>
      )}
      {secret && <Secret value={secret} onClose={() => setSecret(null)} />}
      {mine && <div className="mini-form"><DoctorPassword space="admin" onDone={() => { setMine(false); load(); }} onCancel={() => setMine(false)} /></div>}
      {open && <Dossier key={open.id} d={open} fail={fail} onClose={() => setOpen(null)} onDone={() => { setOpen(null); load(); }} />}
      <div className="tablewrap">
        <table className="etable flat acts">
          <thead><tr><th>Nom</th><th>Type</th><th>Relectures</th><th>Dernière connexion</th><th>État</th><th>Actions</th></tr></thead>
          <tbody>
            {list.map((d) => (
              <tr key={d.id} className={d.active ? "" : "off"}>
                <td>{d.name}{d.me ? " (vous)" : ""}</td>
                <td>{d.is_admin ? "Administrateur" : "Médecin"}{!d.is_admin && (d.verified_at ? <small>Vérifié</small> : <small className="unver">Non vérifié</small>)}</td><td className="opt">{d.is_admin ? "–" : d.reviews}</td><td className="opt">{d.last_login ? dFr(d.last_login) : "Jamais"}</td>
                <td>{d.pending ? <State color={WAIT}>À accepter</State> : !d.active ? <State color={OFF}>Désactivé</State> : d.must_change ? <State color={WAIT}>Provisoire</State> : <State color={OK}>Actif</State>}</td>
                <td><div className="row-actions">
                  {!d.pending && !d.is_admin && <button className="link" onClick={() => show(d)}>{d.verified_at ? "Dossier" : "Vérifier"}</button>}
                  {!d.pending && <button className="link" onClick={rename(d)}>Renommer</button>}
                  {d.pending ? (
                    <button className="link" onClick={() => show(d)}>Examiner la demande</button>
                  ) : d.me ? <button className="link" onClick={() => setMine(true)}>Mon mot de passe</button> : d.active ? (
                    <>
                      <button className="link" onClick={run(`Réinitialiser le mot de passe de ${d.name} ? Sa session sera fermée.`, () => api(`/admin/doctors/${d.id}/reset`, { method: "POST" }))}>Nouveau mot de passe</button>
                      <button className="link danger" onClick={run(`Désactiver le compte de ${d.name} ? Ses relectures sont conservées.`, patch(d, { active: false }))}>Désactiver</button>
                    </>
                  ) : <button className="link" onClick={run(null, patch(d, { active: true }))}>Réactiver</button>}
                </div></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small">« À accepter » : demande faite depuis l'écran de connexion. « Non vérifié » : médecin accepté avant la demande de preuves, son justificatif reste à contrôler. « Provisoire » : la personne n'a pas encore choisi son mot de passe. Un compte se désactive mais ne se supprime pas : les validations signées par ce médecin restent ainsi traçables.</p>
    </>
  );
}

function Accounts({ fail }) {
  const [list, setList] = useState(null);
  const [q, setQ] = useState("");
  const [secret, setSecret] = useState(null);
  const [form, setForm] = useState(null);      // nouveau patient { code, name } ou modification { id, code, name }
  const [err, setErr] = useState(null);
  const [doctors, setDoctors] = useState([]);
  const load = () => api("/admin/accounts").then(setList).catch(fail);
  useEffect(() => { load(); api("/admin/doctors").then((r) => setDoctors(r.filter((d) => !d.is_admin && d.active))).catch(fail); }, []);
  const assign = async (a, id) => {
    const d = doctors.find((x) => String(x.id) === id);
    if (!d || !ask(a.doctor ? `Confier ${a.code} à ${d.name} ? ${a.doctor} ne verra plus ce dossier.` : `Confier ${a.code} à ${d.name} ?`)) return;
    try { await api(`/admin/patients/${a.id}/doctor`, json("PUT", { doctor_id: d.id })); load(); } catch (e) { fail(e); }
  };
  const act = async (a, method, question) => {
    if (question && !ask(question)) return;
    try { const r = await api(`/admin/patients/${a.id}/access`, { method }); setSecret(r.password ? r : null); load(); } catch (e) { fail(e); }
  };
  const toggle = async (a) => {
    if (a.active && !ask(`Désactiver l'accès de ${a.code} ? Le patient ne pourra plus se connecter ; son dossier est conservé.`)) return;
    try { await api(`/admin/accounts/${a.id}`, json("PATCH", { active: !a.active })); load(); } catch (e) { fail(e); }
  };
  const save = async (e) => {
    e.preventDefault(); setErr(null);
    const body = { code: form.code.trim(), name: form.name.trim() || null };
    try {
      if (form.id) await api(`/admin/patients/${form.id}`, json("PATCH", body));
      else setSecret(await api("/admin/patients", json("POST", body)));
      setForm(null); load();
    } catch (x) { x.status === 401 ? fail(x) : setErr(x.message.includes("pattern") ? "Identifiant : lettres, chiffres, espace, point, tiret ou souligné." : x.message); }
  };
  if (!list) return <Loading />;
  const rows = list.filter((a) => has(q, a.code, a.name, a.doctor)), alone = list.filter((a) => !a.doctor_active).length;
  return (
    <>
      <Head title="Accès patients" text="Créer, modifier, activer ou désactiver les comptes des patients."><button className="primary auto" onClick={() => { setForm({ code: "", name: "" }); setSecret(null); setErr(null); }}>Ajouter un patient</button></Head>
      {form && (
        <form className="mini-form" onSubmit={save}>
          <h3>{form.id ? "Modifier le patient" : "Nouveau patient"}</h3>
          <label>Identifiant<input autoFocus required maxLength="40" value={form.code} placeholder="ex. P-0042" onChange={(e) => setForm({ ...form, code: e.target.value })} /></label>
          <label>Nom (facultatif)<input maxLength="80" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
          {err && <p className="error" role="alert">{err}</p>}
          <div className="actions"><button className="primary auto">{form.id ? "Enregistrer" : "Créer le compte"}</button><button type="button" className="secondary auto" onClick={() => setForm(null)}>Annuler</button></div>
        </form>
      )}
      <input className="search" placeholder="Rechercher par identifiant ou nom" aria-label="Rechercher un patient" value={q} onChange={(e) => setQ(e.target.value)} />
      {secret && <Secret value={secret} onClose={() => setSecret(null)} />}
      {alone > 0 && <p className="notice">{tr("Patients sans médecin : {a}. Aucun médecin ne voit leur dossier. Choisissez-en un, ou attendez que le patient le fasse à sa prochaine connexion.", { a: alone })}</p>}
      {!rows.length ? <p className="empty-state">{list.length ? "Aucun patient ne correspond." : "Aucun patient enregistré."}</p> : (
        <div className="tablewrap">
          <table className="etable flat acts">
            <thead><tr><th>Patient</th><th>Médecin</th><th>Accès créé le</th><th>État</th><th>Actions</th></tr></thead>
            <tbody>
              {rows.map((a) => (
                <tr key={a.id}>
                  <td>{a.code}{a.name && <small>{a.name}</small>}{a.username && a.username !== a.code && <small>Connexion : {a.username}</small>}</td>
                  <td data-l="Médecin"><select className={`pick-doc ${a.doctor_active ? "" : "none"}`} aria-label="Médecin du patient" value={a.doctor_active ? a.doctor_id : ""} onChange={(e) => assign(a, e.target.value)}>{!a.doctor_active && <option value="">Sans médecin</option>}{doctors.map((d) => <option key={d.id} value={d.id} translate="no">{d.name}</option>)}</select></td><td className="opt">{dFr(a.created_at)}</td>
                  <td>{!a.username ? <State color={OFF}>Aucun accès</State> : !a.active ? <State color={OFF}>Désactivé</State> : a.must_change ? <State color={WAIT}>Provisoire</State> : <State color={OK}>Actif</State>}</td>
                  <td><div className="row-actions">
                    <button className="link" onClick={() => { setForm({ id: a.id, code: a.code, name: a.name || "" }); setErr(null); window.scrollTo(0, 0); }}>Modifier</button>
                    {a.username ? (
                      <>
                        <button className="link" onClick={() => toggle(a)}>{a.active ? "Désactiver" : "Réactiver"}</button>
                        <button className="link" onClick={() => act(a, "POST", `Réinitialiser le mot de passe de ${a.code} ?`)}>Nouveau mot de passe</button>
                        <button className="link danger" onClick={() => act(a, "DELETE", `Retirer l'accès de ${a.code} ? Son dossier est conservé.`)}>Retirer l'accès</button>
                      </>
                    ) : <button className="link" onClick={() => act(a, "POST")}>Créer l'accès</button>}
                  </div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function Journal({ fail }) {
  const [rows, setRows] = useState(null);
  const [q, setQ] = useState("");
  useEffect(() => { api("/admin/journal").then(setRows).catch(fail); }, []);
  if (!rows) return <Loading />;
  return (
    <>
      <Head title="Journal d'activité" text="Connexions, comptes, validations et archivages : les 300 dernières actions, et les 300 dernières consultations de dossiers." />
      <input className="search" placeholder="Filtrer par action, personne ou détail" aria-label="Filtrer le journal" value={q} onChange={(e) => setQ(e.target.value)} />
      <Lines rows={rows.filter((r) => has(q, r.action, r.actor, r.detail, tr(r.action), tr(r.detail)))} />
    </>
  );
}

function Notices({ fail, onCount }) {
  const [rows, setRows] = useState(null);
  const load = () => api("/admin/alerts").then((r) => { setRows(r); onCount(r.length); }).catch(fail);
  useEffect(() => { load(); }, []);
  const clear = async () => { try { await api("/admin/alerts", { method: "DELETE" }); load(); } catch (e) { fail(e); } };
  if (!rows) return <Loading />;
  return (
    <>
      <Head title="Notifications" text="Erreurs techniques, connexions bloquées après plusieurs échecs et restaurations.">{rows.some((r) => r.id) && <button className="secondary auto" onClick={clear}>Tout marquer comme lu</button>}</Head>
      {rows.length ? <Lines rows={rows} /> : <p className="empty-state">Rien à signaler.</p>}
    </>
  );
}

function Settings({ fail }) {
  const [f, setF] = useState(null);
  const [msg, setMsg] = useState(null);
  useEffect(() => { api("/admin/settings").then(setF).catch(fail); }, []);
  const set = (k, v) => { setMsg(null); setF({ ...f, [k]: v }); };
  const save = async (e) => {
    e.preventDefault();
    try { setF(await api("/admin/settings", json("PUT", { ...f, session_hours: Number(f.session_hours) }))); setMsg("Paramètres enregistrés."); } catch (x) { fail(x); }
  };
  if (!f) return <Loading />;
  return (
    <>
      <Head title="Paramètres" text="Les réglages communs à toute l'application." />
      <form className="mini-form" onSubmit={save}>
        <label>Nom de l'établissement (affiché sur les comptes rendus)<input maxLength="80" value={f.clinic_name} onChange={(e) => set("clinic_name", e.target.value)} placeholder="ex. Centre de dépistage" /></label>
        <label>Durée d'une session, en heures<input type="number" required min="1" max="24" value={f.session_hours} onChange={(e) => set("session_hours", e.target.value)} /></label>
        <label className="check"><input type="checkbox" checked={f.allow_register} onChange={(e) => set("allow_register", e.target.checked)} /> Les patients peuvent créer leur compte eux-mêmes</label>
        <label>Modèle de langage local (facultatif)<input maxLength="80" pattern="[A-Za-z0-9_.:\/\-]*" value={f.llm_model} onChange={(e) => set("llm_model", e.target.value)} placeholder="vide : l'assistant affiche les passages trouvés" /></label>
        <p className="muted small">Avec Ollama installé sur cet ordinateur, indiquez ici le nom d'un modèle téléchargé : il reformulera les passages trouvés, sources comprises. Aucune donnée ne sort de l'ordinateur.</p>
        {msg && <p className="notice" role="status">{msg}</p>}
        <button className="primary auto">Enregistrer</button>
      </form>
    </>
  );
}

const TASKS = { binary: "Détection", multiclass: "Degré de gravité" };
function System({ fail, onRestored }) {
  const [s, setS] = useState(null);
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState(null);
  const [word, setWord] = useState("");
  const [key, setKey] = useState({ a: "", b: "" });      // mot de passe de la sauvegarde, jamais enregistré
  const [open, setOpen] = useState("");                  // mot de passe pour restaurer
  const [err, setErr] = useState(null);
  const [bad, setBad] = useState(null);
  const input = useRef(null);
  const restore = async (e) => {
    e.preventDefault(); setErr(null); setBusy(true);
    const body = new FormData(); body.append("file", file); body.append("password", open);
    try {
      const r = await api("/admin/restore", { method: "POST", body });
      window.alert(tr(`Sauvegarde restaurée. L'état précédent est gardé dans outputs/clinic/${r.aside}. Reconnectez-vous.`));
      onRestored();
    } catch (x) { setErr(x.message); } finally { setBusy(false); }
  };
  useEffect(() => { Promise.all([api("/health"), api("/admin/models"), api("/admin/overview")]).then(([h, m, o]) => setS({ h, m, o })).catch(fail); }, []);
  const save = async (e) => {
    e.preventDefault(); setBad(null);
    if (key.a.length < 10) return setBad("10 caractères minimum.");
    if (key.a !== key.b) return setBad("Les deux mots de passe ne correspondent pas.");
    setBusy(true);
    try {
      const r = await fetch("/api/admin/backup", json("POST", { password: key.a }));
      if (!r.ok) throw Object.assign(new Error((await r.json().catch(() => ({}))).detail || "Sauvegarde impossible."), { status: r.status });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(await r.blob());
      a.download = `retinascan_${new Date().toLocaleDateString("sv")}.retina`;
      a.click(); setKey({ a: "", b: "" }); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    } catch (e) { fail(e); } finally { setBusy(false); }
  };
  if (!s) return <Loading />;
  return (
    <>
      <Head title="Système et sauvegarde" text="Les modèles utilisés et les données enregistrées." />
      <div className="dash even">
        {Object.entries(TASKS).map(([k, label]) => {
          const m = s.m[k];
          return (
            <div className="card" key={k}>
              <div className="concl-head"><h3>{label}</h3>{m ? <State color={OK}>Chargé</State> : <State color="#b3342a">Absent</State>}</div>
              {m ? <dl className="sys"><div><dt>Architecture</dt><dd>{m.arch}</dd></div><div><dt>Entraînement</dt><dd>{m.name}</dd></div>{k === "binary" && <div><dt>Seuil de décision</dt><dd>{pct(m.threshold, 0)}</dd></div>}<div><dt>Version</dt><dd>{m.version}, du {dFr(m.date)}</dd></div></dl>
                : <p className="muted">Ce modèle n'a pas été trouvé dans outputs/runs.</p>}
            </div>
          );
        })}
      </div>
      <form className="card stack" onSubmit={save}>
        <h3>Sauvegarde chiffrée</h3>
        <dl className="sys"><div><dt>Données enregistrées</dt><dd>{size(s.o.storage)}</dd></div><div><dt>Calcul</dt><dd>{s.h.device === "cpu" ? "Processeur" : "Carte graphique"}</dd></div></dl>
        <p className="muted">La base et toutes les images, dans un fichier illisible sans le mot de passe choisi ici. Notez-le bien : il n'est enregistré nulle part et ne peut pas être retrouvé.</p>
        <div className="two">
          <label>Mot de passe de la sauvegarde<input type="password" autoComplete="new-password" maxLength="128" value={key.a} onChange={(e) => setKey({ ...key, a: e.target.value })} /></label>
          <label>Confirmer<input type="password" autoComplete="new-password" maxLength="128" value={key.b} onChange={(e) => setKey({ ...key, b: e.target.value })} /></label>
        </div>
        {bad && <p className="error" role="alert">{bad}</p>}
        <button className="primary auto" disabled={busy || !key.a}>{busy ? "Patientez…" : "Télécharger la sauvegarde"}</button>
      </form>
      <form className="card" onSubmit={restore}>
        <h3>Restauration</h3>
        <p className="muted">Remplace tous les comptes, dossiers et images par ceux d'une sauvegarde. L'état actuel est mis de côté sur cet ordinateur, et tout le monde devra se reconnecter.</p>
        <input ref={input} type="file" accept=".retina,.zip" hidden onChange={(e) => { setFile(e.target.files[0] || null); setErr(null); setWord(""); }} />
        <div className="actions"><button type="button" className="secondary auto" onClick={() => input.current.click()}>Choisir une sauvegarde</button><span>{file ? file.name : "Aucun fichier choisi"}</span></div>
        {file && !file.name.endsWith(".zip") && <label>Mot de passe de la sauvegarde<input className="short" type="password" autoComplete="off" value={open} onChange={(e) => setOpen(e.target.value)} /></label>}
        {file && <label>Pour confirmer, écrivez RESTAURER<input className="short" value={word} onChange={(e) => setWord(e.target.value)} autoComplete="off" /></label>}
        {err && <p className="error" role="alert">{err}</p>}
        {file && <button className="primary auto danger" disabled={busy || word.trim() !== "RESTAURER"}>{busy ? "Restauration…" : "Restaurer cette sauvegarde"}</button>}
      </form>
    </>
  );
}

function AdminWorkspace({ onLogout }) {
  const [section, setSection] = useState("overview");
  const [err, setErr] = useState(null);
  const fail = (e) => (e.status === 401 || e.status === 403 ? onLogout(true) : setErr(e.message));
  const [count, setCount] = useState(0);      // notifications non lues
  useEffect(() => { api("/admin/alerts").then((r) => setCount(r.length)).catch(() => {}); }, [section]);
  const go = (k) => { setErr(null); setSection(k); };
  const View = { overview: Overview, doctors: Doctors, accounts: Accounts, alerts: Notices, journal: Journal, settings: Settings, system: System }[section];
  return (
    <div className="clinic">
      <aside className="plist">
        <nav className="sidenav" aria-label="Espace admin" style={{ "--i": SECTIONS.findIndex(([k]) => k === section) }}>
          {SECTIONS.map(([k, label, icon]) => <button key={k} className={section === k ? "on" : ""} aria-current={section === k ? "page" : undefined} onClick={() => go(k)}><Icon name={icon} /><span>{label}</span>{k === "alerts" && count > 0 && <i className="hot">{count}</i>}</button>)}
        </nav>
      </aside>
      <section className="pmain" key={section}>
        {err && <p className="error" role="alert">{err}</p>}
        <View go={go} fail={fail} onCount={setCount} onRestored={() => onLogout(true)} />
      </section>
    </div>
  );
}

export default function AdminSpace({ active, onUser }) {
  const [status, setStatus] = useState(null);
  const [error, setError] = useState(null);
  const load = () => api("/auth/status?space=admin").then((s) => { setStatus(s); onUser(s.user && !s.user.must_change ? s.user : null); setError(null); }).catch(() => setError("L'API ne répond pas. Relancez l'application."));
  useEffect(() => { if (active) load(); }, [active]);
  const logout = async (expired) => { if (!expired) await api("/auth/logout?space=admin", { method: "POST" }).catch(() => {}); load(); };
  if (error) return <p className="error doc-msg">{error}</p>;
  if (!status) return <Loading />;
  const u = status.user;
  if (!u) return <AuthForm status={status} onDone={load} active={active} admin />;
  if (u.must_change) return <div className="gate"><div className="mini-form"><DoctorPassword space="admin" forced onDone={load} onCancel={() => logout(false)} /></div></div>;
  return <AdminWorkspace key={u.id} onLogout={logout} />;
}
