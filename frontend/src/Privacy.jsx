// Données du patient : accord et choix du médecin à la première connexion, puis page « Vos données » de Mon compte
import { useEffect, useState } from "react";
import { api } from "./shared.js";
import { ask, locale, tr } from "./lang.js";
import { Loading } from "./ui.jsx";

const post = (path, body) => api(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const day = (iso) => new Date(iso).toLocaleDateString(locale());
const time = (iso) => new Date(iso).toLocaleString(locale(), { dateStyle: "short", timeStyle: "short" });
const place = (d) => [d.specialty && tr(d.specialty), d.workplace, d.city].filter(Boolean).join(", ");

function Facts() {
  return (
    <ul className="facts">
      <li><b>Ce qui est enregistré</b>Votre année de naissance, votre diabète, vos images, les résultats, vos mesures et vos messages, sur l'ordinateur du centre.</li>
      <li><b>Qui peut les voir</b>Vous et le médecin que vous choisissez. Les autres médecins ne voient pas votre dossier. L'administrateur gère votre accès, sans ouvrir votre dossier.</li>
      <li><b>À quoi elles servent</b>À analyser vos images et à suivre vos yeux. Une image vérifiée par le médecin peut aussi servir, sans votre nom, à améliorer l'analyse automatique.</li>
      <li><b>Votre choix</b>Vous pouvez changer de médecin ou retirer votre accord quand vous voulez, dans « Mon compte ».</li>
    </ul>
  );
}

function DoctorSelect({ list, value, onPick }) {
  const d = list.find((x) => String(x.id) === value);
  return (
    <label>Votre médecin
      <select value={value} onChange={(e) => onPick(e.target.value)}><option value="">Choisir…</option>{list.map((x) => <option key={x.id} value={x.id} translate="no">{x.name}{x.city ? `, ${x.city}` : ""}</option>)}</select>
      {d && place(d) && <small className="muted" translate="no">{place(d)}</small>}
    </label>
  );
}

export function ConsentGate({ user, onDone, onLogout }) {
  const [list, setList] = useState(null);
  const [id, setId] = useState(user.doctor ? String(user.doctor.id) : "");
  const [yes, setYes] = useState(false);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api("/portal/doctors").then(setList).catch((e) => (e.status === 401 ? onLogout() : setErr(e.message))); }, []);
  const again = !!user.consent_at;      // accord déjà donné : il ne manque que le médecin
  const submit = async (e) => {
    e.preventDefault(); setErr(null); setBusy(true);
    try { await post("/portal/consent", { accept: true, doctor_id: id ? Number(id) : null }); onDone(); } catch (x) { setErr(x.message); setBusy(false); }
  };
  if (!list) return err ? <p className="error doc-msg">{err}</p> : <Loading />;
  return (
    <form className="auth consent" onSubmit={submit}>
      <h2>{again ? "Choisissez votre médecin" : "Avant de commencer"}</h2>
      <p className="muted">{again ? "Votre médecin n'est plus disponible dans l'application. Choisissez celui qui va suivre votre dossier." : "Voici comment vos données sont utilisées. Rien n'est analysé sans votre accord."}</p>
      {!again && <Facts />}
      {list.length > 0 ? <DoctorSelect list={list} value={id} onPick={setId} /> : <p className="notice">Aucun médecin n'est encore inscrit. Vous pourrez choisir le vôtre plus tard.</p>}
      {!again && <label className="check"><input type="checkbox" checked={yes} onChange={(e) => setYes(e.target.checked)} /> J'accepte que mes images et mes informations soient enregistrées, analysées automatiquement et lues par mon médecin.</label>}
      {err && <p className="error" role="alert">{err}</p>}
      <button className="primary" disabled={busy || (!again && !yes) || (list.length > 0 && !id)}>Continuer</button>
      <button type="button" className="link" onClick={onLogout}>Se déconnecter</button>
    </form>
  );
}

export function MyData({ onLogout }) {
  const [s, setS] = useState(null);      // { user, list, views }
  const [id, setId] = useState("");
  const [msg, setMsg] = useState(null);      // [texte, erreur ?]
  const fail = (e) => (e.status === 401 ? onLogout() : setMsg([e.message, true]));
  const load = () => Promise.all([api("/portal/status"), api("/portal/doctors"), api("/portal/views")]).then(([a, list, views]) => {
    if (!a.user) return onLogout();
    setS({ user: a.user, list, views }); setId(a.user.doctor ? String(a.user.doctor.id) : "");
  }).catch(fail);
  useEffect(() => { load(); }, []);
  const change = async () => {
    if (!ask("Changer de médecin ? Le nouveau médecin verra votre dossier, l'ancien ne le verra plus.")) return;
    try { const d = await post("/portal/doctor", { doctor_id: Number(id) }); setMsg([tr("Votre médecin est maintenant {a}.", { a: d.name })]); load(); } catch (e) { fail(e); }
  };
  const withdraw = async () => {
    if (!ask("Retirer votre accord ? Vous ne pourrez plus envoyer d'image ni ouvrir votre dossier ici, et vous serez déconnecté.")) return;
    try { await post("/portal/consent", { accept: false }); onLogout(); } catch (e) { fail(e); }
  };
  if (!s) return msg ? <p className="error" role="alert">{msg[0]}</p> : <Loading />;
  const now = s.user.doctor ? String(s.user.doctor.id) : "";
  return (
    <>
      <h3>Mon médecin</h3>
      {s.list.length > 0 ? <div className="stack"><DoctorSelect list={s.list} value={id} onPick={(v) => { setId(v); setMsg(null); }} />{id && id !== now && <button className="primary auto" onClick={change}>Choisir ce médecin</button>}</div> : <p className="muted">Aucun médecin n'est encore inscrit. Vous pourrez choisir le vôtre plus tard.</p>}
      {msg && <p className={msg[1] ? "error" : "notice accepted"} role={msg[1] ? "alert" : "status"}>{msg[0]}</p>}
      <h3>Qui a ouvert mon dossier</h3>
      {s.views.length ? <dl className="account-info">{s.views.map((v, i) => <div key={i}><dt translate="no"><bdi>{v.doctor}</bdi></dt><dd translate="no">{time(v.at)}</dd></div>)}</dl> : <p className="muted">Aucun médecin n'a encore ouvert votre dossier.</p>}
      <p className="muted small">Une ligne au plus par heure et par médecin.</p>
      <h3>Mes données</h3>
      <Facts />
      <h3>Mon accord</h3>
      <p className="muted">{tr("Accord donné le {a}.", { a: day(s.user.consent_at) })} Si vous le retirez, votre dossier médical reste conservé par votre médecin. Pour faire archiver votre dossier, adressez-vous à lui.</p>
      <button className="link danger" onClick={withdraw}>Retirer mon accord</button>
    </>
  );
}
