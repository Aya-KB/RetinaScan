// Preuves d'un médecin : champs à remplir à l'inscription, puis dossier examiné par l'administrateur
import { useState } from "react";
import { api } from "./shared.js";
import { dFr } from "./Doctor.jsx";
import { Icon } from "./ui.jsx";
import { tr } from "./lang.js";

const SPECIALTIES = ["Ophtalmologie", "Endocrinologie et diabétologie", "Médecine générale", "Médecine interne", "Autre"];
export const NO_PRO = { specialty: "", order_number: "", workplace: "", city: "", contact: "" };
export const proOf = (f) => Object.fromEntries(Object.keys(NO_PRO).map((k) => [k, (f[k] || "").trim()]));
const json = (method, body) => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

export function proError(f) {
  if (!f.specialty) return "Choisissez une spécialité.";
  if ((f.order_number.match(/\d/g) || []).length < 3) return "Numéro d'Ordre invalide : indiquez au moins 3 chiffres.";
  if (f.workplace.trim().length < 2 || f.city.trim().length < 2) return "Indiquez votre lieu d'exercice et la ville.";
  return f.contact.trim() ? null : "Indiquez un téléphone ou un e-mail professionnel valide.";
}

export function ProFields({ f, set }) {
  return (
    <>
      <div className="row2">
        <label>Spécialité<select value={f.specialty} onChange={set("specialty")}><option value="">Choisir…</option>{SPECIALTIES.map((s) => <option key={s} value={s}>{s}</option>)}</select></label>
        <label>Numéro d'Ordre<input value={f.order_number} onChange={set("order_number")} maxLength="30" autoComplete="off" /></label>
      </div>
      <div className="row2">
        <label>Hôpital, clinique ou cabinet<input value={f.workplace} onChange={set("workplace")} maxLength="120" autoComplete="organization" /></label>
        <label>Ville<input value={f.city} onChange={set("city")} maxLength="60" autoComplete="address-level2" /></label>
      </div>
      <label>Téléphone ou e-mail professionnel<input dir="ltr" value={f.contact} onChange={set("contact")} maxLength="120" autoComplete="off" /></label>
    </>
  );
}

const CHECKS = [["name_ok", "Le nom est le même sur le justificatif"], ["order_ok", "Le numéro d'Ordre correspond"], ["document_ok", "Le document est lisible et valide"]];
const REASONS = ["Document illisible", "Le nom ne correspond pas au justificatif", "Numéro d'Ordre introuvable ou différent", "Document expiré ou non valide"];

function Proof({ d }) {
  const url = `/api/admin/doctors/${d.id}/proof`;
  if (!d.proof) return <div className="proof none"><Icon name="reports" /><p>{d.verified_at ? "Justificatif contrôlé en main propre par l'administrateur." : "Aucun justificatif envoyé."}</p></div>;
  return (
    <div className="proof">
      {d.proof === "pdf" ? <div className="proof-pdf"><Icon name="reports" /><b>Document PDF</b></div> : <a href={url} target="_blank" rel="noreferrer"><img src={url} alt="Justificatif du médecin" /></a>}
      <a className="link" href={url} target="_blank" rel="noreferrer">Ouvrir le justificatif</a>
    </div>
  );
}

// Dossier d'un compte : demande à examiner, médecin non vérifié à compléter, ou simple consultation
export function Dossier({ d, onDone, onClose, fail }) {
  const [ok, setOk] = useState({});
  const [refusing, setRefusing] = useState(false);
  const [reason, setReason] = useState("");
  const [f, setF] = useState({ ...NO_PRO, ...proOf(d), seen: false });
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const send = async (path, opts) => {
    setBusy(true); setErr(null);
    try { await api(`/admin/doctors/${d.id}${path}`, opts); onDone(); } catch (e) { e.status === 401 ? fail(e) : setErr(e.message); setBusy(false); }
  };
  const doctor = !d.is_admin, incomplete = doctor && d.pending && !d.proof, complete = doctor && !d.pending && !d.verified_at;
  const ready = doctor && (!incomplete && CHECKS.every(([k]) => ok[k]));
  const save = (e) => { e.preventDefault(); const bad = proError(f); if (bad) return setErr(bad); send("/pro", json("PUT", { ...proOf(f), seen: f.seen })); };
  const rows = [["Spécialité", d.specialty && tr(d.specialty)], ["Numéro d'Ordre", d.order_number], ["Lieu d'exercice", d.workplace], ["Ville", d.city], ["Contact", d.contact && <bdi dir="ltr">{d.contact}</bdi>], [d.pending ? "Demande faite le" : "Compte créé le", dFr(d.created_at)]];
  return (
    <section className="card dossier" aria-label="Dossier du compte">
      <div className="concl-head"><h3><span translate="no">{d.name}</span></h3><button className="link" onClick={onClose}>Fermer</button></div>
      {complete ? (
        <form onSubmit={save}>
          <p className="muted">Ce médecin est à vérifier : son compte a été ouvert sans preuve, ou ses informations ont changé. Demandez-lui son justificatif, puis contrôlez ces informations.</p>
          <ProFields f={f} set={(k) => (e) => setF({ ...f, [k]: e.target.value })} />
          <label className="check"><input type="checkbox" checked={f.seen} onChange={(e) => setF({ ...f, seen: e.target.checked })} /> J'ai contrôlé son justificatif (carte, diplôme ou attestation)</label>
          {err && <p className="error" role="alert">{err}</p>}
          <div className="actions"><button className="primary auto" disabled={busy || !f.seen}>Marquer comme vérifié</button></div>
        </form>
      ) : (
        <div className={doctor ? "dossier-grid" : ""}>
          {doctor && <Proof d={d} />}
          <div className="dossier-info">
            {doctor ? <dl className="account-info">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd translate="no">{v || "–"}</dd></div>)}</dl>
              : <p>Demande de compte administrateur : refusez-la, car il ne peut y avoir qu'un seul administrateur.</p>}
            {d.verified_at && <p className="notice accepted">{tr("Vérifié par {a} le {b}.", { a: d.verified_by, b: dFr(d.verified_at) })}</p>}
            {incomplete && <p className="notice refused">Demande sans justificatif : refusez-la, le médecin pourra en refaire une complète.</p>}
            {d.pending && doctor && !incomplete && !refusing && (
              <fieldset className="checks"><legend>À contrôler sur le justificatif</legend>
                {CHECKS.map(([k, label]) => <label className="check" key={k}><input type="checkbox" checked={!!ok[k]} onChange={(e) => setOk({ ...ok, [k]: e.target.checked })} /> {label}</label>)}
                <p className="muted small">L'application ne peut pas confirmer seule un numéro d'Ordre : en cas de doute, contactez l'Ordre des médecins.</p>
              </fieldset>
            )}
            {refusing && (
              <div className="checks">
                <label className="notes">Motif du refus<textarea rows="2" maxLength="300" autoFocus value={reason} onChange={(e) => setReason(e.target.value)} /></label>
                {doctor && <div className="chips-r">{REASONS.map((r) => <button type="button" key={r} onClick={() => setReason(tr(r))}>{r}</button>)}</div>}
                <p className="muted small">Le demandeur verra ce motif. Sa demande et son justificatif seront effacés.</p>
              </div>
            )}
            {err && <p className="error" role="alert">{err}</p>}
            {d.pending && (refusing ? (
              <div className="actions"><button className="primary auto danger" disabled={busy || reason.trim().length < 5} onClick={() => send("/refuse", json("POST", { reason }))}>Confirmer le refus</button><button className="secondary auto" onClick={() => { setRefusing(false); setErr(null); }}>Annuler</button></div>
            ) : (
              <div className="actions"><button className="primary auto" disabled={busy || !ready} onClick={() => (doctor ? send("/accept", json("POST", ok)) : send("", json("PATCH", { active: true })))}>{doctor ? "Accepter ce médecin" : "Accepter cet administrateur"}</button><button className="secondary auto" onClick={() => setRefusing(true)}>Refuser</button></div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
