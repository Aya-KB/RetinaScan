// Espace administrateur : comptes, examens, notifications, journal, modèles, sauvegarde et restauration
import { useEffect, useRef, useState } from "react";
import { GRADES, api, pct } from "./shared.js";
import { AuthForm, DoctorPassword, dFr, dtFr } from "./Doctor.jsx";
import { Accounts, Doctors, Head, OFF, OK, State, WAIT, has, json } from "./AdminPeople.jsx";
import { CountUp, Icon, Loading, useProfile } from "./ui.jsx";
import { tr } from "./lang.js";

const SECTIONS = [["overview", "Vue d'ensemble", "dashboard"], ["doctors", "Médecins et admins", "patients"], ["accounts", "Patients", "user"],
  ["alerts", "Notifications", "alerts"], ["journal", "Journal d'activité", "reports"], ["system", "Système et sauvegarde", "system"]];
const size = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} Go` : `${(n / 1e6).toFixed(1)} Mo`).replace(".", ",");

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

function AdminWorkspace({ onLogout, onAccount }) {
  const [section, setSection] = useState("overview");
  const [err, setErr] = useState(null);
  const fail = (e) => (e.status === 401 || e.status === 403 ? onLogout(true) : setErr(e.message));
  const [count, setCount] = useState(0);      // notifications non lues
  useEffect(() => { api("/admin/alerts").then((r) => setCount(r.length)).catch(() => {}); }, [section]);
  const go = (k) => { setErr(null); setSection(k); };
  const View = { overview: Overview, doctors: Doctors, accounts: Accounts, alerts: Notices, journal: Journal, system: System }[section];
  return (
    <div className="clinic">
      <aside className="plist">
        <nav className="sidenav" aria-label="Espace admin" style={{ "--i": SECTIONS.findIndex(([k]) => k === section) }}>
          {SECTIONS.map(([k, label, icon]) => <button key={k} className={section === k ? "on" : ""} aria-current={section === k ? "page" : undefined} onClick={() => go(k)}><Icon name={icon} /><span>{label}</span>{k === "alerts" && count > 0 && <i className="hot">{count}</i>}</button>)}
        </nav>
      </aside>
      <section className="pmain" key={section}>
        {err && <p className="error" role="alert">{err}</p>}
        <View go={go} fail={fail} onCount={setCount} onAccount={onAccount} onRestored={() => onLogout(true)} />
      </section>
    </div>
  );
}

export default function AdminSpace({ active, onUser, onAccount }) {
  const [status, setStatus] = useState(null);
  const [error, setError] = useState(null);
  const load = () => api("/auth/status?space=admin").then((s) => { setStatus(s); onUser(s.user && !s.user.must_change ? s.user : null); setError(null); }).catch(() => setError("L'API ne répond pas. Relancez l'application."));
  useEffect(() => { if (active) load(); }, [active]);
  useProfile(load);
  const logout = async (expired) => { if (!expired) await api("/auth/logout?space=admin", { method: "POST" }).catch(() => {}); load(); };
  if (error) return <p className="error doc-msg">{error}</p>;
  if (!status) return <Loading />;
  const u = status.user;
  if (!u) return <AuthForm status={status} onDone={load} active={active} admin />;
  if (u.must_change) return <div className="gate"><div className="mini-form"><DoctorPassword space="admin" forced onDone={load} onCancel={() => logout(false)} /></div></div>;
  return <AdminWorkspace onAccount={onAccount} key={u.id} onLogout={logout} />;
}
