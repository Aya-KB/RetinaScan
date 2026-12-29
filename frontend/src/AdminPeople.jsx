// Espace administrateur : comptes des médecins, des administrateurs et des patients (ajouter, modifier, supprimer, désactiver)
import { useEffect, useState } from "react";
import { api } from "./shared.js";
import { DoctorPassword, dFr } from "./Doctor.jsx";
import { Dossier, NO_PRO, ProFields, proError, proOf } from "./Credentials.jsx";
import { Avatar } from "./Account.jsx";
import { Icon, Loading, MoreMenu, Sheet, profileChanged, useProfile } from "./ui.jsx";
import { ask, tr } from "./lang.js";

export const json = (method, body) => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
export const has = (q, ...v) => v.some((x) => (x || "").toLowerCase().includes(q.trim().toLowerCase()));
export const State = ({ color, children }) => <span className="st-badge" style={{ "--s": color }}>{children}</span>;
export const OK = "#2e8b6a", WAIT = "#d9962b", OFF = "#6b6d8f";

export function Head({ title, text, children }) {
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

export const Person = ({ name, sub, me }) => <div className="person"><Avatar name={name} /><p><b><bdi translate="no">{name}</bdi>{me && <> (vous)</>}</b>{sub && <small>{sub}</small>}</p></div>;

export function Filters({ value, options, onPick, q, onSearch, placeholder }) {
  return (
    <div className="people-bar">
      <div className="tabs-l" role="group" aria-label="Afficher">{options.map(([k, label, n]) => <button key={k} className={value === k ? "active" : ""} aria-pressed={value === k} onClick={() => onPick(k)}>{label}<span className="count">{n}</span></button>)}</div>
      <input placeholder={placeholder} aria-label={placeholder} value={q} onChange={(e) => onSearch(e.target.value)} />
    </div>
  );
}

function RowActions({ name, onEdit, onDelete, more }) {
  return (
    <div className="person-acts">
      <button className="act" onClick={onEdit} aria-label={`${tr("Modifier")} ${name}`}><Icon name="edit" />Modifier</button>
      <button className="act danger" onClick={onDelete} aria-label={`${tr("Supprimer")} ${name}`}><Icon name="trash" />Supprimer</button>
      <MoreMenu className="act only" items={more} width={250} title="Autres actions" aria-label={`${tr("Autres actions")} ${name}`}><Icon name="more" /></MoreMenu>
    </div>
  );
}

// Suppression : ce qui va se passer est écrit avant de confirmer
function DeleteSheet({ title, lines, send, onClose, onDone, fail }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const go = async () => { setBusy(true); try { onDone(await send()); } catch (e) { if (e.status === 401) return fail(e); setErr(e.message); setBusy(false); } };
  return (
    <Sheet title={title} onClose={onClose}>
      <ul className="effects">{lines.map((l) => <li key={l}>{l}</li>)}</ul>
      {err && <p className="error" role="alert">{err}</p>}
      <div className="actions"><button className="primary auto danger" disabled={busy} onClick={go}>Supprimer définitivement</button><button className="secondary auto" onClick={onClose}>Annuler</button></div>
    </Sheet>
  );
}

function AccountSheet({ d, admin, onClose, onDone, fail }) {      // d : compte à modifier ; sans d, nouveau compte
  const [f, setF] = useState({ ...NO_PRO, ...(d ? proOf(d) : {}), name: d?.name || "", is_admin: d ? d.is_admin : admin, seen: false });
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const pro = !f.is_admin, empty = Object.values(proOf(f)).every((v) => !v) && d && !d.order_number;
  const key = d && pro && (f.name.trim() !== d.name || f.specialty !== (d.specialty || "") || f.order_number.trim() !== (d.order_number || ""));
  const submit = async (e) => {
    e.preventDefault(); setErr(null);
    if (f.name.trim().length < 2) return setErr("Indiquez un nom.");
    const bad = pro && !empty && proError(f);
    if (bad) return setErr(bad);
    const body = pro ? { name: f.name, ...proOf(f), seen: f.seen && !empty } : { name: f.name };
    setBusy(true);
    try { onDone(await api(d ? `/admin/doctors/${d.id}` : "/admin/doctors", json(d ? "PUT" : "POST", d ? body : { ...body, is_admin: f.is_admin })), d); }
    catch (x) { if (x.status === 401) return fail(x); setErr(x.message); setBusy(false); }
  };
  return (
    <Sheet title={!d ? "Nouveau compte" : pro ? "Modifier le médecin" : "Modifier l'administrateur"} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        {!d && <label>Type de compte<select value={f.is_admin ? "admin" : "doctor"} onChange={(e) => setF({ ...f, is_admin: e.target.value === "admin" })}><option value="doctor">Médecin</option><option value="admin">Administrateur</option></select></label>}
        <label>Nom<input autoFocus required maxLength="80" value={f.name} placeholder={pro ? "Dr Martin" : "Nom et prénom"} onChange={set("name")} /></label>
        <p className="muted small">Le nom sert aussi à se connecter.</p>
        {pro && <ProFields f={f} set={set} />}
        {pro && (!d || key || !d.verified_at) && <label className="check"><input type="checkbox" checked={f.seen} onChange={(e) => setF({ ...f, seen: e.target.checked })} /> J'ai contrôlé son justificatif (carte, diplôme ou attestation)</label>}
        {key && d.verified_at && !f.seen && <p className="notice">Sans ce contrôle, le médecin repasse en « Non vérifié ».</p>}
        {err && <p className="error" role="alert">{err}</p>}
        <div className="actions"><button className="primary auto" disabled={busy || (!d && pro && !f.seen)}>{d ? "Enregistrer" : "Créer le compte"}</button><button type="button" className="secondary auto" onClick={onClose}>Annuler</button></div>
      </form>
    </Sheet>
  );
}

export function Doctors({ fail, onAccount, go }) {
  const [list, setList] = useState(null);
  const [tab, setTab] = useState("doctors");
  const [q, setQ] = useState("");
  const [secret, setSecret] = useState(null);
  const [sheet, setSheet] = useState(null);      // [nom de la fenêtre, compte]
  const [open, setOpen] = useState(null);      // compte dont le dossier est affiché
  const load = () => api("/admin/doctors").then(setList).catch(fail);
  useEffect(() => { load(); }, []);
  useProfile(load);
  const run = (question, call) => async () => {
    if (question && !ask(question)) return;
    try { const r = await call(); setSecret(r.password ? r : null); load(); } catch (e) { fail(e); }
  };
  const patch = (d, body) => () => api(`/admin/doctors/${d.id}`, json("PATCH", body));
  const show = (d) => { setOpen(d); setSecret(null); window.scrollTo({ top: 0, behavior: "smooth" }); };
  const close = () => setSheet(null);
  const saved = (r, d) => { close(); setSecret(r.password ? r : null); load(); if (d?.me) profileChanged(); };
  if (!list) return <Loading />;
  const waiting = list.filter((d) => d.pending), known = list.filter((d) => !d.pending), admins = tab === "admins";
  const all = known.filter((d) => d.is_admin === admins), rows = all.filter((d) => has(q, d.name, d.specialty, d.city, d.order_number));
  const state = (d) => (!d.active ? <State color={OFF}>Désactivé</State> : d.must_change ? <State color={WAIT}>Provisoire</State> : <State color={OK}>Actif</State>);
  const more = (d) => [
    { label: "Historique des opérations", icon: "reports", run: () => go("journal", { role: d.is_admin ? "admin" : "doctor", id: d.id, name: d.name }) },
    !d.is_admin && { label: d.verified_at ? "Voir son dossier" : "Vérifier son justificatif", icon: "shield", run: () => show(d) },
    d.me ? { label: "Changer mon mot de passe", icon: "key", run: () => setSheet(["password", d]) }
      : d.active && { label: "Nouveau mot de passe", icon: "key", run: run(`Réinitialiser le mot de passe de ${d.name} ? Sa session sera fermée.`, () => api(`/admin/doctors/${d.id}/reset`, { method: "POST" })) },
    !d.me && (d.active ? { label: "Désactiver le compte", icon: "close", run: run(`Désactiver le compte de ${d.name} ? Ses relectures sont conservées.`, patch(d, { active: false })) } : { label: "Réactiver le compte", icon: "check", run: run(null, patch(d, { active: true })) }),
  ].filter(Boolean);
  return (
    <>
      <Head title="Médecins et admins" text="Un médecin n'ouvre que l'espace médecin, un administrateur que l'espace admin."><button className="primary auto" onClick={() => { setSheet(["edit", null]); setSecret(null); }}>Ajouter un compte</button></Head>
      {secret && <Secret value={secret} onClose={() => setSecret(null)} />}
      {open && <Dossier key={open.id} d={open} fail={fail} onClose={() => setOpen(null)} onDone={() => { setOpen(null); load(); }} />}
      {waiting.length > 0 && !open && (
        <section className="card waiting" aria-label="Demandes à examiner"><h3>Demandes à examiner</h3>
          {waiting.map((d) => <div key={d.id}><Person name={d.name} sub={<>{d.is_admin ? "Administrateur" : d.specialty || "Médecin"} · {dFr(d.created_at)}</>} /><button className="primary auto" onClick={() => show(d)}>Examiner la demande</button></div>)}
        </section>
      )}
      <Filters value={tab} onPick={setTab} q={q} onSearch={setQ} placeholder="Rechercher un nom" options={[["doctors", "Médecins", known.filter((d) => !d.is_admin).length], ["admins", "Administrateurs", known.filter((d) => d.is_admin).length]]} />
      {!rows.length ? <p className="empty-state">{all.length ? "Aucun compte ne correspond." : "Aucun médecin pour le moment."}</p> : (
        <div className="tablewrap">
          <table className="etable flat people">
            <thead><tr><th>Nom</th>{!admins && <><th>Justificatif</th><th>Patients</th></>}<th>Dernière connexion</th><th>État</th><th>Actions</th></tr></thead>
            <tbody>
              {rows.map((d) => (
                <tr key={d.id} className={d.active ? "" : "off"}>
                  <td><Person name={d.name} me={d.me} sub={admins ? null : <>{d.specialty || "Spécialité non précisée"}{d.city && <> · <bdi translate="no">{d.city}</bdi></>}</>} /></td>
                  {!admins && <><td>{d.verified_at ? <span className="verified"><Icon name="check" />Vérifié</span> : <button className="link" onClick={() => show(d)}>À vérifier</button>}</td><td className="opt">{d.patients}</td></>}
                  <td className="opt">{d.last_login ? dFr(d.last_login) : "Jamais"}</td>
                  <td>{state(d)}</td>
                  <td><RowActions name={d.name} more={more(d)} onEdit={() => setSheet(["edit", d])} onDelete={() => (d.me ? onAccount("profile") : setSheet(["delete", d]))} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="muted small">« Provisoire » : la personne n'a pas encore choisi son mot de passe. « Désactiver » bloque la connexion et peut s'annuler ; « Supprimer » est définitif.</p>
      {sheet?.[0] === "edit" && <AccountSheet d={sheet[1]} admin={admins} onClose={close} onDone={saved} fail={fail} />}
      {sheet?.[0] === "password" && <Sheet title="Mon mot de passe" onClose={close}><DoctorPassword space="admin" onDone={() => { close(); load(); }} onCancel={close} /></Sheet>}
      {sheet?.[0] === "delete" && <DeleteSheet title={tr("Supprimer le compte de {a} ?", { a: sheet[1].name })} fail={fail} onClose={close} onDone={saved} send={() => api(`/admin/doctors/${sheet[1].id}`, { method: "DELETE" })}
        lines={sheet[1].is_admin ? ["Cette personne ne pourra plus se connecter.", "Cette action est définitive."]
          : ["Cette personne ne pourra plus se connecter.", tr("Ses patients ({a}) n'auront plus de médecin : choisissez-leur en un autre, ou ils le feront eux-mêmes.", { a: sheet[1].patients }), "Ses rendez-vous à venir sont annulés et les patients sont prévenus.", "Les comptes rendus déjà signés gardent son nom.", "Cette action est définitive."]} />}
    </>
  );
}

function PatientSheet({ a, onClose, onDone, fail }) {      // a : patient à modifier ; sans a, nouveau patient
  const [f, setF] = useState({ code: a?.code || "", name: a?.name || "", username: a?.username || "" });
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault(); setErr(null); setBusy(true);
    const body = { name: f.name.trim() || null };
    try { onDone(await (a ? api(`/admin/patients/${a.id}`, json("PATCH", { ...body, code: f.code.trim(), username: f.username.trim() || null })) : api("/admin/patients", json("POST", body)))); }
    catch (x) { if (x.status === 401) return fail(x); setErr(x.message.includes("pattern") ? "Identifiant : lettres, chiffres, espace, point, tiret ou souligné." : x.message); setBusy(false); }
  };
  return (
    <Sheet title={a ? "Modifier le patient" : "Nouveau patient"} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        {a ? <label>Numéro de dossier<input required maxLength="40" value={f.code} onChange={set("code")} /></label>
          : <p className="muted small">Le numéro de dossier est attribué automatiquement.</p>}
        <label>Nom (facultatif)<input autoFocus maxLength="80" value={f.name} onChange={set("name")} /></label>
        {a?.username && <label>Identifiant de connexion<input required maxLength="80" value={f.username} onChange={set("username")} autoComplete="off" dir="ltr" /></label>}
        {err && <p className="error" role="alert">{err}</p>}
        <div className="actions"><button className="primary auto" disabled={busy}>{a ? "Enregistrer" : "Créer le compte"}</button><button type="button" className="secondary auto" onClick={onClose}>Annuler</button></div>
      </form>
    </Sheet>
  );
}

export function Accounts({ fail, go }) {
  const [list, setList] = useState(null);
  const [old, setOld] = useState([]);      // dossiers archivés
  const [tab, setTab] = useState("all");
  const [q, setQ] = useState("");
  const [secret, setSecret] = useState(null);
  const [note, setNote] = useState(null);
  const [sheet, setSheet] = useState(null);
  const [doctors, setDoctors] = useState([]);
  const load = () => Promise.all([api("/admin/accounts"), api("/admin/archives")]).then(([a, b]) => { setList(a); setOld(b); }).catch(fail);
  useEffect(() => { load(); api("/admin/doctors").then((r) => setDoctors(r.filter((d) => !d.is_admin && d.active))).catch(fail); }, []);
  const run = (question, call) => async () => {
    if (question && !ask(question)) return;
    try { const r = await call(); setSecret(r?.password ? r : null); setNote(null); load(); } catch (e) { fail(e); }
  };
  const assign = (a, id) => {
    const d = doctors.find((x) => String(x.id) === id);
    if (d) run(a.doctor_active ? `Confier ${a.code} à ${d.name} ? ${a.doctor} ne verra plus ce dossier.` : `Confier ${a.code} à ${d.name} ?`, () => api(`/admin/patients/${a.id}/doctor`, json("PUT", { doctor_id: d.id })))();
  };
  const close = () => setSheet(null);
  if (!list) return <Loading />;
  const lonely = list.filter((a) => !a.doctor_active), archived = tab === "archived", all = archived ? old : tab === "alone" ? lonely : list, rows = all.filter((a) => has(q, a.code, a.name, a.username, a.doctor));
  const access = (a, method) => () => api(`/admin/patients/${a.id}/access`, { method });
  const more = (a) => [{ label: "Historique des opérations", icon: "reports", run: () => go("journal", { role: "patient", id: a.id, name: a.name || a.code }) }, ...(a.username ? [
    { label: "Nouveau mot de passe", icon: "key", run: run(`Réinitialiser le mot de passe de ${a.code} ?`, access(a, "POST")) },
    a.active ? { label: "Désactiver l'accès", icon: "close", run: run(`Désactiver l'accès de ${a.code} ? Le patient ne pourra plus se connecter ; son dossier est conservé.`, () => api(`/admin/accounts/${a.id}`, json("PATCH", { active: false }))) }
      : { label: "Réactiver l'accès", icon: "check", run: run(null, () => api(`/admin/accounts/${a.id}`, json("PATCH", { active: true }))) },
  ] : [{ label: "Créer l'accès", icon: "key", run: run(null, access(a, "POST")) }])];
  return (
    <>
      <Head title="Patients" text="Créer, modifier ou supprimer les comptes des patients, et leur choisir un médecin."><button className="primary auto" onClick={() => { setSheet(["edit", null]); setSecret(null); }}>Ajouter un patient</button></Head>
      {secret && <Secret value={secret} onClose={() => setSecret(null)} />}
      {note && <p className="notice accepted" role="status">{note}</p>}
      <Filters value={tab} onPick={setTab} q={q} onSearch={setQ} placeholder="Rechercher un patient" options={[["all", "Tous", list.length], ["alone", "Sans médecin", lonely.length], ["archived", "Archivés", old.length]]} />
      {tab === "alone" && lonely.length > 0 && <p className="notice">Aucun médecin ne voit ces dossiers. Choisissez-en un, ou attendez que le patient le fasse à sa prochaine connexion.</p>}
      {!rows.length ? <p className="empty-state">{all.length ? "Aucun patient ne correspond." : archived ? "Aucun dossier archivé." : tab === "alone" ? "Tous les patients ont un médecin." : "Aucun patient enregistré."}</p> : archived ? (
        <div className="tablewrap">
          <table className="etable flat people">
            <thead><tr><th>Patient</th><th>Archivé le</th><th>Par</th><th>Actions</th></tr></thead>
            <tbody>{rows.map((a) => <tr key={a.id}><td><Person name={a.name || a.code} sub={a.name && a.code} /></td><td data-l={tr("Archivé le")}>{dFr(a.archived_at)}</td><td data-l={tr("Par")}>{a.archived_by}</td><td><button className="act" onClick={run(null, () => api(`/admin/patients/${a.id}/restore`, { method: "POST" }))}>Restaurer</button></td></tr>)}</tbody>
          </table>
        </div>
      ) : (
        <div className="tablewrap">
          <table className="etable flat people">
            <thead><tr><th>Patient</th><th>Médecin</th><th>État</th><th>Actions</th></tr></thead>
            <tbody>
              {rows.map((a) => (
                <tr key={a.id}>
                  <td><Person name={a.name || a.code} sub={<bdi translate="no">{[a.name && a.code, a.username !== a.code && a.username].filter(Boolean).join(" · ")}</bdi>} /></td>
                  <td><select className={`pick-doc ${a.doctor_active ? "" : "none"}`} aria-label="Médecin du patient" value={a.doctor_active ? a.doctor_id : ""} onChange={(e) => assign(a, e.target.value)}>{!a.doctor_active && <option value="">Sans médecin</option>}{doctors.map((d) => <option key={d.id} value={d.id} translate="no">{d.name}</option>)}</select></td>
                  <td>{!a.username ? <State color={OFF}>Aucun accès</State> : !a.active ? <State color={OFF}>Désactivé</State> : a.must_change ? <State color={WAIT}>Provisoire</State> : <State color={OK}>Actif</State>}</td>
                  <td><RowActions name={a.name || a.code} more={more(a)} onEdit={() => setSheet(["edit", a])} onDelete={() => setSheet(["delete", a])} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {sheet?.[0] === "edit" && <PatientSheet a={sheet[1]} onClose={close} fail={fail} onDone={(r) => { close(); setSecret(r.password ? r : null); load(); }} />}
      {sheet?.[0] === "delete" && <DeleteSheet title={tr("Supprimer le patient {a} ?", { a: sheet[1].name || sheet[1].code })} fail={fail} onClose={close} send={() => api(`/admin/patients/${sheet[1].id}`, { method: "DELETE" })}
        onDone={(r) => { close(); setSecret(null); setNote(r.archived ? "Compte supprimé. Le dossier médical est dans « Archivés »." : "Compte supprimé. Le dossier était vide, il est effacé."); load(); }}
        lines={["Le patient ne pourra plus se connecter ; ses conversations et ses rendez-vous à venir sont supprimés.", "S'il a des examens ou des mesures, son dossier médical part dans les archives et peut être restauré.", "Si son dossier est vide, il est effacé."]} />}
    </>
  );
}
