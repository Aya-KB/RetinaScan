// Compte de la personne connectée, identique dans les trois espaces : menu dans la barre du haut, puis fenêtre Profil, Paramètres, Sécurité.
import { useEffect, useRef, useState } from "react";
import { api } from "./shared.js";
import { LANGS, dir, htmlLang, locale, tr } from "./lang.js";
import { Icon } from "./ui.jsx";
import { canSpeak } from "./voice.js";
import { MyData } from "./Privacy.jsx";
import Signature from "./Signature.jsx";

const ROLE = { patient: "Patient", doctor: "Médecin", admin: "Administrateur" };
const TABS = [["profile", "Profil", "user"], ["settings", "Paramètres", "settings"], ["security", "Sécurité", "key"]];
const tabsOf = (space) => (space === "patient" ? [...TABS, ["data", "Vos données", "shield"]] : space === "doctor" ? [TABS[0], ["signature", "Signature et cachet", "edit"], ...TABS.slice(1)] : TABS);
const day = (iso) => (iso ? new Date(iso).toLocaleDateString(locale(), { day: "2-digit", month: "2-digit", year: "numeric" }) : "–");

export function Avatar({ name }) {
  const letters = (name || "?").replace(/^(dr|pr)\.?\s+/i, "").split(/[\s_.-]+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  return <span className="avatar" aria-hidden="true" translate="no">{letters}</span>;
}

export function AccountMenu({ space, user, onOpen, onLogout }) {
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  useEffect(() => {
    if (!open) return;
    const out = (e) => { if (!box.current?.contains(e.target)) setOpen(false); }, key = (e) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("click", out); window.addEventListener("keydown", key);
    return () => { window.removeEventListener("click", out); window.removeEventListener("keydown", key); };
  }, [open]);
  const pick = (f) => () => { setOpen(false); f(); };
  return (
    <div className="account" ref={box} lang={htmlLang()} dir={dir()}>
      <button className="account-btn" onClick={() => setOpen(!open)} aria-haspopup="menu" aria-expanded={open} aria-label="Mon compte" title="Mon compte"><Avatar name={user.name} /><span translate="no">{user.name}</span><Icon name="down" /></button>
      {open && (
        <div className="account-menu" role="menu">
          <div className="account-id"><Avatar name={user.name} /><p><b translate="no">{user.name}</b><span>{ROLE[space]}</span></p></div>
          {tabsOf(space).map(([k, label, icon]) => <button key={k} role="menuitem" onClick={pick(() => onOpen(k))}><Icon name={icon} />{label}</button>)}
          <button role="menuitem" className="danger" onClick={pick(onLogout)}><Icon name="logout" />Se déconnecter</button>
        </div>
      )}
    </div>
  );
}

function Profile({ space, user }) {
  const [p, setP] = useState(null);
  const [err, setErr] = useState(null);
  useEffect(() => { if (space === "patient") api("/portal/record").then((r) => setP({ ...r.patient, exams: r.exams.length })).catch((e) => setErr(e.message)); }, []);
  const rows = space === "patient"
    ? [["Nom complet", p?.name], ["Identifiant", user.username], ["Numéro de dossier", p?.code], ["Année de naissance", p?.birth_year], ["Diabète", p?.diabetes && tr(p.diabetes)], ["Diabétique depuis", p?.diabetes_since], ["Examens validés", p?.exams], ["Compte créé le", day(user.created_at)]]
    : [["Nom complet", user.name], ["Rôle", tr(ROLE[space])], ...(space === "doctor" ? [["Spécialité", user.specialty && tr(user.specialty)], ["Numéro d'Ordre", user.order_number], ["Lieu d'exercice", [user.workplace, user.city].filter(Boolean).join(", ") || null]] : []), ["Compte créé le", day(user.created_at)]];
  return (
    <>
      <div className="account-card"><Avatar name={user.name} /><p><b translate="no">{user.name}</b><span>{ROLE[space]}</span></p></div>
      <dl className="account-info">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd translate="no">{v ?? "–"}</dd></div>)}</dl>
      {err && <p className="error" role="alert">{err}</p>}
      <p className="muted small">{space === "patient" ? "Une information est fausse ? Demandez à votre médecin de la corriger." : "Votre nom sert aussi à vous connecter."}</p>
    </>
  );
}

function Choice({ label, value, options, onPick }) {
  return <div className="choice" role="group" aria-label={label}>{options.map(([k, l, icon]) => <button key={k} aria-pressed={value === k} onClick={() => onPick(k)}>{icon && <Icon name={icon} />}{l}</button>)}</div>;
}
function Toggle({ name, title, text }) {      // réglage gardé dans ce navigateur, relu par l'assistant à son ouverture
  const [on, setOn] = useState(() => localStorage.getItem(name) === "1");
  return <label className="toggle"><span><b>{title}</b>{text}</span><input type="checkbox" role="switch" checked={on} onChange={(e) => { setOn(e.target.checked); localStorage.setItem(name, e.target.checked ? "1" : "0"); }} /></label>;
}
function Preferences({ space, lang, onLang, theme, onTheme }) {
  return (
    <>
      <h3>Langue</h3>
      <Choice label="Langue" value={lang} onPick={onLang} options={LANGS} />
      <h3>Apparence</h3>
      <Choice label="Apparence" value={theme} onPick={onTheme} options={[["light", "Mode clair", "sun"], ["dark", "Mode sombre", "moon"]]} />
      {space !== "admin" && (
        <>
          <h3>Assistant</h3>
          {canSpeak && <Toggle name="lecture" title="Lire les réponses à voix haute" text="Chaque nouvelle réponse est lue automatiquement." />}
          <Toggle name="assistant-grand" title="Ouvrir en grand écran" text="L'assistant occupe toute la fenêtre." />
        </>
      )}
      <p className="muted small">Ces choix sont gardés dans ce navigateur.</p>
    </>
  );
}

function Password({ space }) {
  const empty = { current: "", next: "", confirm: "" };
  const [f, setF] = useState(empty);
  const [msg, setMsg] = useState(null);      // [texte, erreur ?]
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault(); setMsg(null);
    if (f.next.length < 8) return setMsg(["Nouveau mot de passe : 8 caractères minimum.", true]);
    if (f.next !== f.confirm) return setMsg(["Les deux mots de passe ne correspondent pas.", true]);
    try {
      await api(space === "patient" ? "/portal/password" : `/auth/password?space=${space}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ current: f.current, new: f.next }) });
      setF(empty); setMsg(["Votre mot de passe est changé. Vos autres appareils sont déconnectés."]);
    } catch (x) { setMsg([x.message, true]); }
  };
  return (
    <form className="stack" onSubmit={submit}>
      <h3>Changer mon mot de passe</h3>
      <label>Mot de passe actuel<input required type="password" value={f.current} onChange={set("current")} autoComplete="current-password" /></label>
      <label>Nouveau mot de passe<input required type="password" value={f.next} onChange={set("next")} autoComplete="new-password" /></label>
      <label>Confirmer<input required type="password" value={f.confirm} onChange={set("confirm")} autoComplete="new-password" /></label>
      {msg && <p className={msg[1] ? "error" : "notice accepted"} role={msg[1] ? "alert" : "status"}>{msg[0]}</p>}
      <button className="primary auto">Enregistrer</button>
    </form>
  );
}

export default function AccountDialog({ space, user, tab, onTab, onClose, onLogout, ...prefs }) {
  const box = useRef(null);
  useEffect(() => { box.current.showModal(); }, []);
  return (
    <dialog className="account-box" ref={box} onClose={onClose} onClick={(e) => { if (e.target === box.current) box.current.close(); }} aria-label="Mon compte" lang={htmlLang()} dir={dir()}>
      <div className="account-grid">
        <nav aria-label="Mon compte">
          <h2>Mon compte</h2>
          {tabsOf(space).map(([k, label, icon]) => <button key={k} className={tab === k ? "on" : ""} aria-current={tab === k ? "page" : undefined} onClick={() => onTab(k)}><Icon name={icon} />{label}</button>)}
          <button className="out" onClick={onLogout}><Icon name="logout" />Se déconnecter</button>
        </nav>
        <section>
          <header><h2>{tabsOf(space).find(([k]) => k === tab)[1]}</h2><button className="ghost" onClick={() => box.current.close()} title="Fermer" aria-label="Fermer"><Icon name="close" /></button></header>
          <div className="account-body" key={tab}>
            {tab === "profile" && <Profile space={space} user={user} />}
            {tab === "signature" && <Signature />}
            {tab === "settings" && <Preferences space={space} {...prefs} />}
            {tab === "security" && <Password space={space} />}
            {tab === "data" && <MyData onLogout={onLogout} />}
          </div>
        </section>
      </div>
    </dialog>
  );
}
