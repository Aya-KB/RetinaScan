// L'assistant, identique dans les espaces patient et médecin : un bouton flottant ouvre une fenêtre avec l'historique et la conversation.
// mode : "patient" ou "doctor". Il n'existe qu'une fois connecté.
import { useEffect, useState } from "react";
import { api } from "./shared.js";
import { ask, dir, htmlLang, locale, tr } from "./lang.js";
import { Avatar } from "./Account.jsx";
import { loadRecord } from "./PatientCards.jsx";
import Talk from "./Talk.jsx";
import { Icon, Loading, Logo } from "./ui.jsx";
import { canSpeak, hush } from "./voice.js";

const BASE = { patient: "/portal/chats", doctor: "/chats" };
const small = () => window.innerWidth <= 720;

// Dossier, examens et mesures du patient ; nom du médecin
async function loadData(mode) {
  if (mode === "doctor") return { name: (await api("/auth/status?space=doctor")).user?.name };
  const [{ record, exams }, measures] = await Promise.all([loadRecord(), api("/portal/measures")]);
  return { name: record.patient.name || record.patient.code, record, measures, exams };
}

// Heure si la conversation est du jour, date sinon
const when = (iso) => { const d = new Date(iso), now = new Date(); return d.toDateString() === now.toDateString() ? d.toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" }) : d.toLocaleDateString(locale(), { day: "2-digit", month: "2-digit" }); };

function ChatRow({ c, on, onOpen, onChange, onDelete }) {
  const [edit, setEdit] = useState(null);
  const [menu, setMenu] = useState(null);      // position du menu à l'écran
  const name = c.title || tr("Image envoyée");
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null), key = (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
    window.addEventListener("click", close); window.addEventListener("keydown", key, true); window.addEventListener("resize", close);
    return () => { window.removeEventListener("click", close); window.removeEventListener("keydown", key, true); window.removeEventListener("resize", close); };
  }, [menu]);
  const save = () => { const t = edit?.trim(); setEdit(null); if (t && t !== c.title) onChange({ title: t }); };
  if (edit !== null) return <li><input autoFocus aria-label="Nom de la conversation" maxLength="80" value={edit} onFocus={(e) => e.target.select()} onChange={(e) => setEdit(e.target.value)} onBlur={save} onKeyDown={(e) => { if (e.key === "Enter") save(); if (e.key === "Escape") { e.stopPropagation(); setEdit(null); } }} /></li>;
  const toggle = (e) => {
    e.stopPropagation();
    if (menu) return setMenu(null);
    const b = e.currentTarget.getBoundingClientRect(), up = b.bottom + 150 > window.innerHeight;
    setMenu({ top: up ? b.top - 146 : b.bottom + 4, left: Math.max(10, Math.min(b.right - 40, window.innerWidth - 190)) });
  };
  return (
    <li className={on ? "on" : ""}>
      <button className="name" dir="auto" translate="no" title={name} aria-current={on ? "true" : undefined} onClick={onOpen}><Icon name={c.pinned ? "pin" : "chat"} /><span>{name}</span><time>{when(c.updated_at)}</time></button>
      <button className="mini" title="Options" aria-label="Options" aria-haspopup="menu" aria-expanded={!!menu} onClick={toggle}><Icon name="more" /></button>
      {menu && (
        <div className="popmenu" role="menu" style={menu}>
          <button role="menuitem" onClick={() => onChange({ pinned: !c.pinned })}><Icon name="pin" />{c.pinned ? "Désépingler" : "Épingler"}</button>
          <button role="menuitem" onClick={() => setEdit(name)}><Icon name="edit" />Renommer</button>
          <button role="menuitem" className="danger" onClick={onDelete}><Icon name="trash" />Supprimer</button>
        </div>
      )}
    </li>
  );
}

const ABOUT = {
  patient: ["Explique un résultat, compare vos examens, montre votre évolution et résume votre dossier.", "Analyse une image de votre rétine, puis demande la vérification du médecin si vous le voulez.", "Répond aux questions sur la maladie, avec la source."],
  doctor: ["Retrouve des patients selon vos critères : degré, HbA1c, contrôle en retard…", "Cherche dans les sources cliniques et dans les documents de votre bibliothèque.", "Analyse une image et l'enregistre dans un dossier, avant votre validation."],
};
function About({ mode, onBack }) {
  return (
    <div className="about">
      <Logo />
      <h2>À propos de l'assistant</h2>
      <h3>Ce qu'il fait</h3>
      <ul>{ABOUT[mode].map((x) => <li key={x}>{x}</li>)}</ul>
      <h3>Ses limites</h3>
      <ul>
        <li>Il ne pose pas de diagnostic : la décision revient au médecin.</li>
        <li>Il reconnaît des mots-clés et retrouve des textes déjà écrits. Une phrase inhabituelle peut être mal comprise.</li>
        {mode === "patient" && <li>Le résultat automatique peut être faux : seule la vérification du médecin le confirme.</li>}
      </ul>
      <h3>Vos données</h3>
      <ul>
        <li>Vos conversations sont enregistrées sur le serveur de l'application. Vous seul les voyez dans l'application.</li>
        <li>L'administrateur voit seulement leur nombre et vos avis « J'aime », jamais leur contenu.</li>
        <li>La dictée utilise le service vocal du navigateur (Google ou Microsoft) : la voix quitte alors cet ordinateur.</li>
      </ul>
      <button className="secondary auto" onClick={onBack}>Retour à la conversation</button>
    </div>
  );
}

export default function Assistant({ mode, onLogout, onSent, onOpen, onAccount }) {      // onOpen : ouvre un dossier ou un examen (médecin)
  const [open, setOpen] = useState(false);
  const [used, setUsed] = useState(false);                     // la fenêtre garde son contenu une fois ouverte
  const [chats, setChats] = useState([]);
  const [cur, setCur] = useState({ key: 0, id: null });        // key change : la conversation affichée est rechargée
  const [data, setData] = useState(null);
  const [side, setSide] = useState(() => !small());
  const [full, setFull] = useState(() => localStorage.getItem("assistant-grand") === "1");
  const [about, setAbout] = useState(false);
  const [q, setQ] = useState("");
  const [err, setErr] = useState(null);
  const [autoRead, setAuto] = useState(() => localStorage.getItem("lecture") === "1");
  const fail = (e) => (e.status === 401 && onLogout ? onLogout() : setErr(e.message));
  const refresh = () => loadData(mode).then((d) => { setErr(null); setData(d); }).catch(fail);
  const loadChats = () => api(BASE[mode]).then(setChats).catch(fail);
  const close = () => { hush(); setOpen(false); if (small()) setSide(false); };
  useEffect(() => {
    if (!open) return;
    setAuto(localStorage.getItem("lecture") === "1"); setFull(localStorage.getItem("assistant-grand") === "1");      // réglages de « Mon compte »
    setUsed(true); refresh(); loadChats();
    const t = mode === "patient" && setInterval(refresh, 20000), esc = (e) => { if (e.key === "Escape" && !document.querySelector("dialog[open]")) close(); };
    window.addEventListener("keydown", esc);
    return () => { clearInterval(t); window.removeEventListener("keydown", esc); };
  }, [open]);
  const show = (id) => { setCur((o) => ({ key: o.key + 1, id })); setAbout(false); if (small()) setSide(false); };
  const change = async (c, body) => { try { await api(`${BASE[mode]}/${c.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); loadChats(); } catch (e) { fail(e); } };
  const remove = async (c) => {
    if (!ask("Supprimer cette conversation ? Les examens et les dossiers ne changent pas.")) return;
    try { await api(`${BASE[mode]}/${c.id}`, { method: "DELETE" }); if (cur.id === c.id) show(null); loadChats(); } catch (e) { fail(e); }
  };
  const flat = (s) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const shown = chats.filter((c) => flat(c.title || tr("Image envoyée")).includes(flat(q.trim()))), current = chats.find((c) => c.id === cur.id);
  const group = (title, list) => list.length > 0 && <><h3>{title}</h3><ul>{list.map((c) => <ChatRow key={c.id} c={c} on={cur.id === c.id && !about} onOpen={() => show(c.id)} onChange={(b) => change(c, b)} onDelete={() => remove(c)} />)}</ul></>;
  const grow = () => { setFull(!full); localStorage.setItem("assistant-grand", full ? "0" : "1"); };
  return (
    <div className={`chat screen-only ${open ? "is-open" : ""}`} lang={htmlLang()} dir={dir()}>
      {(open || used) && (
        <div className={`chat-panel ${side ? "with-side" : ""} ${full ? "full" : ""}`} role="dialog" aria-label="Assistant" hidden={!open}>
          {side && (
            <aside className="pside">
              <div className="side-top"><Logo /><b>Assistant</b><button className="ghost" onClick={() => setSide(false)} title="Masquer l'historique" aria-label="Masquer l'historique"><Icon name="side" /></button></div>
              <button className="newchat" onClick={() => show(null)}><Icon name="plus" />Nouvelle conversation</button>
              {chats.length > 4 && <input type="search" placeholder="Rechercher" aria-label="Rechercher une conversation" value={q} onChange={(e) => setQ(e.target.value)} />}
              <div className="pchats">
                {group("Épinglées", shown.filter((c) => c.pinned))}
                {group("Récentes", shown.filter((c) => !c.pinned))}
                {!shown.length && <p>{chats.length ? "Aucune conversation trouvée." : "Vos conversations apparaîtront ici."}</p>}
              </div>
              <div className="side-foot">
                <button className={about ? "on" : ""} onClick={() => { setAbout(!about); if (small()) setSide(false); }}><Icon name="info" />À propos</button>
                {data && <button onClick={() => onAccount("settings")} title="Paramètres"><Avatar name={data.name} /><span translate="no">{data.name}</span><Icon name="settings" /></button>}
              </div>
            </aside>
          )}
          <div className="pchat">
            <div className="chat-top">
              {!side && <button className="ghost" onClick={() => setSide(true)} title="Afficher l'historique" aria-label="Afficher l'historique"><Icon name="side" /></button>}
              <b dir="auto" translate={current?.title ? "no" : undefined}>{about ? "À propos" : current?.title || (cur.id ? "Image envoyée" : "Nouvelle conversation")}</b>
              {canSpeak && <button className={`ghost ${autoRead ? "on" : ""}`} aria-pressed={autoRead} onClick={() => { hush(); setAuto(!autoRead); localStorage.setItem("lecture", autoRead ? "0" : "1"); }} title="Lire les réponses à voix haute" aria-label="Lire les réponses à voix haute"><Icon name="sound" /></button>}
              <button className="ghost grow" onClick={grow} title={full ? "Réduire" : "Agrandir"} aria-label={full ? "Réduire" : "Agrandir"}><Icon name={full ? "shrink" : "grow"} /></button>
              <button className="ghost" onClick={close} title="Fermer l'assistant" aria-label="Fermer l'assistant"><Icon name="close" /></button>
            </div>
            {err && <p className="error" role="alert">{err}</p>}
            {about && <About mode={mode} onBack={() => setAbout(false)} />}
            <div className="talk-box" hidden={about}>
              {data ? <Talk key={cur.key} mode={mode} base={BASE[mode]} chat={cur.id} data={data} autoRead={autoRead} onLogout={onLogout} onData={async () => { await refresh(); onSent?.(); }}
                onOpen={(t) => { close(); onOpen(t); }} onChat={(c, live) => { loadChats(); if (live) setCur((o) => ({ ...o, id: c.id })); }} /> : !err && <Loading />}
            </div>
          </div>
        </div>
      )}
      <button className="chat-fab" onClick={() => (open ? close() : setOpen(true))} aria-expanded={open}>{open ? <Icon name="close" /> : <Logo />}{open ? "Fermer" : "Assistant"}</button>
    </div>
  );
}
