// Assistant du patient : un bouton flottant ouvre une fenêtre avec la conversation et l'historique, au-dessus de la page en cours.
import { useEffect, useState } from "react";
import { api } from "./shared.js";
import { ask, dir, tr } from "./lang.js";
import PatientChat from "./PatientChat.jsx";
import { Icon, Loading } from "./ui.jsx";
import { canSpeak, hush } from "./voice.js";

function ChatRow({ c, on, onOpen, onRename, onDelete }) {
  const [edit, setEdit] = useState(null);
  const name = c.title || tr("Image envoyée");
  const save = () => { const t = edit?.trim(); setEdit(null); if (t && t !== c.title) onRename(t); };
  if (edit !== null) return <li><input autoFocus aria-label="Nom de la conversation" maxLength="80" value={edit} onChange={(e) => setEdit(e.target.value)} onBlur={save} onKeyDown={(e) => { if (e.key === "Enter") save(); if (e.key === "Escape") { e.stopPropagation(); setEdit(null); } }} /></li>;
  return (
    <li className={on ? "on" : ""}>
      <button className="name" translate="no" title={name} aria-current={on ? "true" : undefined} onClick={onOpen}>{name}</button>
      <button className="mini" title="Renommer" aria-label="Renommer" onClick={() => setEdit(name)}><Icon name="edit" /></button>
      <button className="mini" title="Supprimer" aria-label="Supprimer" onClick={onDelete}><Icon name="trash" /></button>
    </li>
  );
}

export default function PatientAssistant({ onLogout, onSent }) {
  const [open, setOpen] = useState(false);
  const [used, setUsed] = useState(false);                     // la fenêtre garde son contenu une fois ouverte
  const [chats, setChats] = useState([]);
  const [cur, setCur] = useState({ key: 0, id: null });        // key change : la conversation affichée est rechargée
  const [data, setData] = useState(null);                      // dossier, examens et mesures
  const [list, setList] = useState(false);                     // historique, sur téléphone
  const [err, setErr] = useState(null);
  const [autoRead, setAuto] = useState(() => localStorage.getItem("lecture") === "1");
  const fail = (e) => (e.status === 401 ? onLogout() : setErr(e.message));
  const refresh = async () => {
    try {
      const [record, timeline, measures] = await Promise.all(["record", "timeline", "measures"].map((k) => api(`/portal/${k}`)));
      setErr(null);
      setData({ record, measures, exams: timeline.map((e) => { const r = record.exams.find((x) => x.id === e.id); return r ? { ...e, ...r } : { ...e, status: "pending" }; }) });
    } catch (e) { fail(e); }
  };
  const loadChats = () => api("/portal/chats").then(setChats).catch(fail);
  const close = () => { hush(); setOpen(false); setList(false); };
  useEffect(() => {
    if (!open) return;
    setUsed(true); refresh(); loadChats();
    const t = setInterval(refresh, 20000), esc = (e) => { if (e.key === "Escape") close(); };
    window.addEventListener("keydown", esc);
    return () => { clearInterval(t); window.removeEventListener("keydown", esc); };
  }, [open]);
  const show = (id) => { setCur((o) => ({ key: o.key + 1, id })); setList(false); };
  const rename = async (c, title) => { try { await api(`/portal/chats/${c.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title }) }); loadChats(); } catch (e) { fail(e); } };
  const remove = async (c) => {
    if (!ask("Supprimer cette conversation ? Vos examens et votre dossier ne changent pas.")) return;
    try { await api(`/portal/chats/${c.id}`, { method: "DELETE" }); if (cur.id === c.id) show(null); loadChats(); } catch (e) { fail(e); }
  };
  return (
    <div className="chat screen-only" dir={dir()}>
      {(open || used) && (
        <div className="chat-panel wide" role="dialog" aria-label="Assistant" hidden={!open}>
          <div className="chat-head">
            <button className="chat-x menu" onClick={() => setList(!list)} aria-expanded={list} title="Conversations" aria-label="Conversations"><Icon name="menu" /></button>
            <b>Assistant</b>
            <button className="chat-x" onClick={close} aria-label="Fermer l'assistant">×</button>
          </div>
          <div className="pwin">
            <aside className={`pside ${list ? "open" : ""}`}>
              <button className="newchat" onClick={() => show(null)}><Icon name="plus" />Nouvelle conversation</button>
              <h3>Conversations</h3>
              <ul className="pchats">
                {chats.map((c) => <ChatRow key={c.id} c={c} on={cur.id === c.id} onOpen={() => show(c.id)} onRename={(t) => rename(c, t)} onDelete={() => remove(c)} />)}
                {!chats.length && <li className="none">Vos conversations apparaîtront ici.</li>}
              </ul>
              {canSpeak && <label className="check"><input type="checkbox" checked={autoRead} onChange={(e) => { setAuto(e.target.checked); localStorage.setItem("lecture", e.target.checked ? "1" : "0"); }} />Lire les réponses à voix haute</label>}
            </aside>
            <div className="pchat">
              {err && <p className="error" role="alert">{err}</p>}
              {data ? <PatientChat key={cur.key} chat={cur.id} data={data} autoRead={autoRead} onData={async () => { await refresh(); onSent(); }} onLogout={onLogout} onChat={(c, live) => { loadChats(); if (live) setCur((o) => ({ ...o, id: c.id })); }} /> : !err && <Loading />}
            </div>
          </div>
        </div>
      )}
      <button className="chat-fab named" onClick={() => (open ? close() : setOpen(true))} aria-expanded={open}><Icon name="chat" /><span>{open ? "Fermer" : "Assistant"}</span></button>
    </div>
  );
}
