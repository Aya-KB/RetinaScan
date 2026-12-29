// Espace administrateur : voir et supprimer les comptes des médecins et des patients
import { useEffect, useState } from "react";
import { api } from "./shared.js";
import { dFr } from "./Doctor.jsx";
import { Dossier } from "./Credentials.jsx";
import { Avatar } from "./Account.jsx";
import { Icon, Loading, MoreMenu, Sheet, useProfile } from "./ui.jsx";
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
      <p>{value.username ? "Identifiant" : "Nom"} : <code>{value.username || value.name}</code> Mot de passe provisoire : <code>{value.password}</code><br />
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

function RowActions({ name, onDelete, more }) {
  return (
    <div className="person-acts">
      {onDelete && <button className="act danger" onClick={onDelete} aria-label={`${tr("Supprimer")} ${name}`}><Icon name="trash" />Supprimer</button>}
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

export function Doctors({ fail, go, person }) {      // person : { open, q }, dossier ou recherche demandés par une notification
  const [list, setList] = useState(null);
  const [tab, setTab] = useState("doctors");
  const [q, setQ] = useState(person?.q || "");
  const [secret, setSecret] = useState(null);
  const [sheet, setSheet] = useState(null);      // [nom de la fenêtre, compte]
  const [open, setOpen] = useState(null);      // compte dont le dossier est affiché
  const load = () => api("/admin/doctors").then((r) => { setList(r); return r; }).catch(fail);
  useEffect(() => { load().then((r) => person?.open && setOpen(r?.find((d) => d.id === person.open) || null)); }, []);
  useProfile(load);
  const run = (question, call) => async () => {
    if (question && !ask(question)) return;
    try { const r = await call(); setSecret(r.password ? r : null); load(); } catch (e) { fail(e); }
  };
  const show = (d) => { setOpen(d); setSecret(null); window.scrollTo({ top: 0, behavior: "smooth" }); };
  const close = () => setSheet(null);
  const saved = () => { close(); setSecret(null); load(); };
  if (!list) return <Loading />;
  const waiting = list.filter((d) => d.pending), known = list.filter((d) => !d.pending), admins = tab === "admins";
  const all = known.filter((d) => d.is_admin === admins), rows = all.filter((d) => has(q, d.name, d.specialty, d.city, d.order_number));
  const state = (d) => (!d.active ? <State color={OFF}>Désactivé</State> : d.must_change ? <State color={WAIT}>Provisoire</State> : <State color={OK}>Actif</State>);
  const more = (d) => [
    { label: "Historique des opérations", icon: "reports", run: () => go("journal", { role: d.is_admin ? "admin" : "doctor", id: d.id, name: d.name }) },
    !d.is_admin && { label: d.verified_at ? "Voir son dossier" : "Vérifier son justificatif", icon: "shield", run: () => show(d) },
    !d.me && d.active && { label: "Nouveau mot de passe", icon: "key", run: run(`Réinitialiser le mot de passe de ${d.name} ? Sa session sera fermée.`, () => api(`/admin/doctors/${d.id}/reset`, { method: "POST" })) },
  ].filter(Boolean);
  return (
    <>
      <Head title="Médecins" text="Voir et supprimer les comptes des médecins, et examiner les demandes." />
      {secret && <Secret value={secret} onClose={() => setSecret(null)} />}
      {open && <Dossier key={open.id} d={open} fail={fail} onClose={() => setOpen(null)} onDone={() => { setOpen(null); load(); }} />}
      {waiting.length > 0 && !open && (
        <section className="card waiting" aria-label="Demandes à examiner"><h3>Demandes à examiner</h3>
          {waiting.map((d) => <div key={d.id}><Person name={d.name} sub={<>{d.is_admin ? "Administrateur" : d.specialty || "Médecin"} · {dFr(d.created_at)}</>} /><button className="primary auto" onClick={() => show(d)}>Examiner la demande</button></div>)}
        </section>
      )}
      <Filters value={tab} onPick={setTab} q={q} onSearch={setQ} placeholder="Rechercher un nom" options={[["doctors", "Médecins", known.filter((d) => !d.is_admin).length], ...(known.filter((d) => d.is_admin).length > 1 ? [["admins", "Administrateurs", known.filter((d) => d.is_admin).length]] : [])]} />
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
                  <td><RowActions name={d.name} more={more(d)} onDelete={d.me ? null : () => setSheet(["delete", d])} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="muted small">« Provisoire » : la personne n'a pas encore choisi son mot de passe. « Supprimer » est définitif.</p>
      {sheet?.[0] === "delete" && <DeleteSheet title={tr("Supprimer le compte de {a} ?", { a: sheet[1].name })} fail={fail} onClose={close} onDone={saved} send={() => api(`/admin/doctors/${sheet[1].id}`, { method: "DELETE" })}
        lines={sheet[1].is_admin ? ["Cette personne ne pourra plus se connecter.", "Cette action est définitive."]
          : ["Cette personne ne pourra plus se connecter.", tr("Ses patients ({a}) n'auront plus de médecin : ils en choisiront un autre à leur prochaine connexion.", { a: sheet[1].patients }), "Un patient sans compte ne pourra plus être suivi : demandez d'abord au médecin de lui créer un accès.", "Ses rendez-vous à venir sont annulés et les patients sont prévenus.", "Les comptes rendus déjà signés gardent son nom.", "Cette action est définitive."]} />}
    </>
  );
}

export function Accounts({ fail, go, person }) {
  const [list, setList] = useState(null);
  const [old, setOld] = useState([]);      // dossiers archivés
  const [tab, setTab] = useState("all");
  const [q, setQ] = useState(person?.q || "");
  const [secret, setSecret] = useState(null);
  const [note, setNote] = useState(null);
  const [sheet, setSheet] = useState(null);
  const load = () => Promise.all([api("/admin/accounts"), api("/admin/archives")]).then(([a, b]) => { setList(a); setOld(b); }).catch(fail);
  useEffect(() => { load(); }, []);
  const run = (question, call) => async () => {
    if (question && !ask(question)) return;
    try { const r = await call(); setSecret(r?.password ? r : null); setNote(null); load(); } catch (e) { fail(e); }
  };
  const close = () => setSheet(null);
  if (!list) return <Loading />;
  const lonely = list.filter((a) => !a.doctor_active), archived = tab === "archived", all = archived ? old : tab === "alone" ? lonely : list, rows = all.filter((a) => has(q, a.code, a.name, a.username, a.doctor));
  const more = (a) => [{ label: "Historique des opérations", icon: "reports", run: () => go("journal", { role: "patient", id: a.id, name: a.name || a.code }) },
    a.username && { label: "Nouveau mot de passe", icon: "key", run: run(`Réinitialiser le mot de passe de ${a.code} ?`, () => api(`/admin/patients/${a.id}/access`, { method: "POST" })) }].filter(Boolean);
  return (
    <>
      <Head title="Patients" text="Voir et supprimer les comptes des patients." />
      {secret && <Secret value={secret} onClose={() => setSecret(null)} />}
      {note && <p className="notice accepted" role="status">{note}</p>}
      <Filters value={tab} onPick={setTab} q={q} onSearch={setQ} placeholder="Rechercher un patient" options={[["all", "Tous", list.length], ["alone", "Sans médecin", lonely.length], ["archived", "Archivés", old.length]]} />
      {tab === "alone" && lonely.length > 0 && <p className="notice">Aucun médecin ne voit ces dossiers. Le patient choisit son médecin à sa prochaine connexion.</p>}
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
                  <td>{a.doctor_active ? <bdi translate="no">{a.doctor}</bdi> : <span className="muted">Sans médecin</span>}</td>
                  <td>{!a.username ? <State color={OFF}>Aucun accès</State> : !a.active ? <State color={OFF}>Désactivé</State> : a.must_change ? <State color={WAIT}>Provisoire</State> : <State color={OK}>Actif</State>}</td>
                  <td><RowActions name={a.name || a.code} more={more(a)} onDelete={() => setSheet(["delete", a])} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {sheet?.[0] === "delete" && <DeleteSheet title={tr("Supprimer le patient {a} ?", { a: sheet[1].name || sheet[1].code })} fail={fail} onClose={close} send={() => api(`/admin/patients/${sheet[1].id}`, { method: "DELETE" })}
        onDone={(r) => { close(); setSecret(null); setNote(r.archived ? "Compte supprimé. Le dossier médical est dans « Archivés »." : "Compte supprimé. Le dossier était vide, il est effacé."); load(); }}
        lines={["Le patient ne pourra plus se connecter ; ses conversations et ses rendez-vous à venir sont supprimés.", "S'il a des examens ou des mesures, son dossier médical part dans les archives et peut être restauré.", "Si son dossier est vide, il est effacé."]} />}
    </>
  );
}
