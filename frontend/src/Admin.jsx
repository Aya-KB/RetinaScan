// Espace administrateur : comptes des médecins, accès des patients, journal, état du système et sauvegarde
import { useEffect, useState } from "react";
import { api, pct } from "./shared.js";
import { AuthForm, DoctorPassword, dFr, dtFr } from "./Doctor.jsx";
import { CountUp, Icon, Loading } from "./ui.jsx";

const SECTIONS = [["overview", "Vue d'ensemble", "dashboard"], ["doctors", "Médecins", "patients"], ["accounts", "Accès patients", "key"],
  ["journal", "Journal d'activité", "reports"], ["system", "Système et sauvegarde", "system"]];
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
      <p>Identifiant : <code>{value.username}</code> Mot de passe provisoire : <code>{value.password}</code><br />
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
  const kpis = [["Médecins actifs", o.doctors, "doctors"], ["Patients", o.patients, "accounts"], ["Accès patients créés", o.accounts, "accounts"],
    ["Examens enregistrés", o.exams, "journal"], ["Examens à valider", o.pending, "journal"]];
  return (
    <>
      <Head title="Vue d'ensemble" text="L'activité de l'application, sans donnée médicale." />
      <div className="kpis">{kpis.map(([label, n, to]) => <button key={label} onClick={() => go(to)}><b><CountUp value={n} /></b><span>{label}</span></button>)}</div>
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
  const [form, setForm] = useState(null);      // { name, username, is_admin }
  const [secret, setSecret] = useState(null);
  const [mine, setMine] = useState(false);
  const [err, setErr] = useState(null);
  const load = () => api("/admin/doctors").then(setList).catch(fail);
  useEffect(() => { load(); }, []);
  const run = (question, call) => async () => {
    if (question && !window.confirm(question)) return;
    try { const r = await call(); setSecret(r.password ? r : null); load(); } catch (e) { fail(e); }
  };
  const create = async (e) => {
    e.preventDefault(); setErr(null);
    if (form.name.trim().length < 2) return setErr("Indiquez le nom du médecin.");
    if (!/^[A-Za-z0-9_.-]{3,40}$/.test(form.username)) return setErr("Identifiant : 3 caractères minimum, lettres sans accent, chiffres, point, tiret ou souligné.");
    try { setSecret(await api("/admin/doctors", json("POST", form))); setForm(null); load(); } catch (x) { x.status === 401 ? fail(x) : setErr(x.message); }
  };
  const patch = (d, body) => () => api(`/admin/doctors/${d.id}`, json("PATCH", body));
  if (!list) return <Loading />;
  return (
    <>
      <Head title="Médecins" text="Créer les comptes et gérer les droits d'accès."><button className="primary auto" onClick={() => { setForm({ name: "", username: "", is_admin: false }); setSecret(null); }}>Ajouter un médecin</button></Head>
      {form && (
        <form className="mini-form" onSubmit={create}>
          <h3>Nouveau compte</h3>
          <label>Nom affiché<input autoFocus value={form.name} placeholder="Dr Martin" onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
          <label>Identifiant<input value={form.username} autoComplete="off" onChange={(e) => setForm({ ...form, username: e.target.value })} /></label>
          <label className="check"><input type="checkbox" checked={form.is_admin} onChange={(e) => setForm({ ...form, is_admin: e.target.checked })} /> Donner aussi le droit administrateur</label>
          {err && <p className="error" role="alert">{err}</p>}
          <div className="actions"><button className="primary auto">Créer le compte</button><button type="button" className="secondary auto" onClick={() => setForm(null)}>Annuler</button></div>
        </form>
      )}
      {secret && <Secret value={secret} onClose={() => setSecret(null)} />}
      {mine && <div className="mini-form"><DoctorPassword onDone={() => { setMine(false); load(); }} onCancel={() => setMine(false)} /></div>}
      <div className="tablewrap">
        <table className="etable flat acts">
          <thead><tr><th>Médecin</th><th>Rôle</th><th>Relectures</th><th>Dernière connexion</th><th>État</th><th>Actions</th></tr></thead>
          <tbody>
            {list.map((d) => (
              <tr key={d.id} className={d.active ? "" : "off"}>
                <td>{d.name}{d.me ? " (vous)" : ""}<small>{d.username}</small></td>
                <td>{d.is_admin ? "Administrateur" : "Médecin"}</td><td className="opt">{d.reviews}</td><td className="opt">{d.last_login ? dFr(d.last_login) : "Jamais"}</td>
                <td>{!d.active ? <State color={OFF}>Désactivé</State> : d.must_change ? <State color={WAIT}>Provisoire</State> : <State color={OK}>Actif</State>}</td>
                <td><div className="row-actions">
                  {d.me ? <button className="link" onClick={() => setMine(true)}>Mon mot de passe</button> : d.active ? (
                    <>
                      <button className="link" onClick={run(`Réinitialiser le mot de passe de ${d.name} ? Sa session sera fermée.`, () => api(`/admin/doctors/${d.id}/reset`, { method: "POST" }))}>Nouveau mot de passe</button>
                      <button className="link" onClick={run(d.is_admin ? `Retirer le droit administrateur à ${d.name} ?` : `Donner le droit administrateur à ${d.name} ?`, patch(d, { is_admin: !d.is_admin }))}>{d.is_admin ? "Retirer le droit admin" : "Rendre admin"}</button>
                      <button className="link danger" onClick={run(`Désactiver le compte de ${d.name} ? Ses relectures sont conservées.`, patch(d, { active: false }))}>Désactiver</button>
                    </>
                  ) : <button className="link" onClick={run(null, patch(d, { active: true }))}>Réactiver</button>}
                </div></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small">« Provisoire » : le médecin n'a pas encore choisi son mot de passe. Un compte se désactive mais ne se supprime pas : les validations signées par ce médecin restent ainsi traçables.</p>
    </>
  );
}

function Accounts({ fail }) {
  const [list, setList] = useState(null);
  const [q, setQ] = useState("");
  const [secret, setSecret] = useState(null);
  const load = () => api("/admin/accounts").then(setList).catch(fail);
  useEffect(() => { load(); }, []);
  const act = async (a, method, question) => {
    if (question && !window.confirm(question)) return;
    try { const r = await api(`/patients/${a.id}/access`, { method }); setSecret(r.password ? r : null); load(); } catch (e) { fail(e); }
  };
  if (!list) return <Loading />;
  const rows = list.filter((a) => has(q, a.code, a.name));
  return (
    <>
      <Head title="Accès patients" text="Qui peut se connecter à l'espace patient." />
      <input className="search" placeholder="Rechercher par identifiant ou nom" aria-label="Rechercher un patient" value={q} onChange={(e) => setQ(e.target.value)} />
      {secret && <Secret value={secret} onClose={() => setSecret(null)} />}
      {!rows.length ? <p className="empty-state">{list.length ? "Aucun patient ne correspond." : "Aucun patient enregistré."}</p> : (
        <div className="tablewrap">
          <table className="etable flat acts">
            <thead><tr><th>Patient</th><th>Accès créé le</th><th>État</th><th>Actions</th></tr></thead>
            <tbody>
              {rows.map((a) => (
                <tr key={a.id}>
                  <td>{a.code}{a.name && <small>{a.name}</small>}</td><td className="opt">{dFr(a.created_at)}</td>
                  <td>{!a.username ? <State color={OFF}>Aucun accès</State> : a.must_change ? <State color={WAIT}>Provisoire</State> : <State color={OK}>Actif</State>}</td>
                  <td><div className="row-actions">
                    {a.username ? (
                      <>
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
      <Head title="Journal d'activité" text="Connexions, comptes, validations et suppressions : les 300 dernières actions." />
      <input className="search" placeholder="Filtrer par action, personne ou détail" aria-label="Filtrer le journal" value={q} onChange={(e) => setQ(e.target.value)} />
      <Lines rows={rows.filter((r) => has(q, r.action, r.actor, r.detail))} />
    </>
  );
}

const TASKS = { binary: "Détection", multiclass: "Degré de gravité" };
function System({ fail }) {
  const [s, setS] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { Promise.all([api("/health"), api("/model-info"), api("/admin/overview")]).then(([h, m, o]) => setS({ h, m, o })).catch(fail); }, []);
  const save = async () => {
    setBusy(true);
    try {
      const r = await fetch("/api/admin/backup");
      if (!r.ok) throw Object.assign(new Error((await r.json().catch(() => ({}))).detail || "Sauvegarde impossible."), { status: r.status });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(await r.blob());
      a.download = `retinascan_${new Date().toLocaleDateString("sv")}.zip`;
      a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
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
              {m ? <dl className="sys"><div><dt>Architecture</dt><dd>{m.arch}</dd></div><div><dt>Entraînement</dt><dd>{m.name}</dd></div>{k === "binary" && <div><dt>Seuil de décision</dt><dd>{pct(m.threshold, 0)}</dd></div>}</dl>
                : <p className="muted">Ce modèle n'a pas été trouvé dans outputs/runs.</p>}
            </div>
          );
        })}
      </div>
      <div className="card">
        <h3>Sauvegarde</h3>
        <dl className="sys"><div><dt>Données enregistrées</dt><dd>{size(s.o.storage)}</dd></div><div><dt>Calcul</dt><dd>{s.h.device === "cpu" ? "Processeur" : "Carte graphique"}</dd></div></dl>
        <p className="muted">Une archive ZIP avec la base et toutes les images. Elle contient des données de santé : gardez-la en lieu sûr et ne la mettez pas sur GitHub.</p>
        <button className="primary auto" disabled={busy} onClick={save}>{busy ? "Préparation…" : "Télécharger la sauvegarde"}</button>
      </div>
    </>
  );
}

function AdminWorkspace({ user, onLogout }) {
  const [section, setSection] = useState("overview");
  const [err, setErr] = useState(null);
  const fail = (e) => (e.status === 401 || e.status === 403 ? onLogout(true) : setErr(e.message));
  const go = (k) => { setErr(null); setSection(k); };
  const View = { overview: Overview, doctors: Doctors, accounts: Accounts, journal: Journal, system: System }[section];
  return (
    <div className="clinic">
      <aside className="plist">
        <nav className="sidenav" aria-label="Espace admin" style={{ "--i": SECTIONS.findIndex(([k]) => k === section) }}>
          {SECTIONS.map(([k, label, icon]) => <button key={k} className={section === k ? "on" : ""} aria-current={section === k ? "page" : undefined} onClick={() => go(k)}><Icon name={icon} /><span>{label}</span></button>)}
        </nav>
        <div className="who"><span><b>{user.name}</b>Administrateur</span><button onClick={() => onLogout(false)} title="Se déconnecter" aria-label="Se déconnecter"><Icon name="logout" /></button></div>
      </aside>
      <section className="pmain" key={section}>
        {err && <p className="error" role="alert">{err}</p>}
        <View go={go} fail={fail} />
      </section>
    </div>
  );
}

export default function AdminSpace({ active }) {
  const [status, setStatus] = useState(null);
  const [error, setError] = useState(null);
  const load = () => api("/auth/status").then((s) => { setStatus(s); setError(null); }).catch(() => setError("L'API ne répond pas. Relancez l'application."));
  useEffect(() => { if (active) load(); }, [active]);      // la session est commune avec l'espace médecin
  const logout = async (expired) => { if (!expired) await api("/auth/logout", { method: "POST" }).catch(() => {}); load(); };
  if (error) return <p className="error doc-msg">{error}</p>;
  if (!status) return <Loading />;
  const u = status.user;
  if (!u) return <AuthForm status={status} onDone={load} admin />;
  if (u.must_change) return <div className="gate"><div className="mini-form"><DoctorPassword forced onDone={load} onCancel={() => logout(false)} /></div></div>;
  if (!u.is_admin) return (
    <div className="gate"><div className="mini-form">
      <h2>Accès réservé</h2>
      <p>Vous êtes connecté avec le compte de {u.name}, qui n'a pas le droit administrateur.</p>
      <button className="primary auto" onClick={() => logout(false)}>Changer de compte</button>
    </div></div>
  );
  return <AdminWorkspace key={u.id} user={u} onLogout={logout} />;
}
