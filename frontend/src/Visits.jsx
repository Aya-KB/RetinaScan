// Rendez-vous : le patient choisit un créneau libre, le médecin confirme ou refuse et règle ses horaires
import { useEffect, useState } from "react";
import { api } from "./shared.js";
import { ask, locale, tr, wordLocale } from "./lang.js";
import { Loading } from "./ui.jsx";
import { dFr } from "./Doctor.jsx";

const send = (path, body, method = "POST") => api(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
export const whenFr = (at) => new Date(at).toLocaleString(wordLocale(), { weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });
const hour = (at) => new Date(at).toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" });
const longDay = (iso) => new Date(iso + "T00:00:00").toLocaleDateString(wordLocale(), { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const STATE = { asked: ["En attente de confirmation", "#a96f0c"], confirmed: ["Confirmé", "#2e8b6a"], refused: ["Refusé", "#b3342a"], cancelled: ["Annulé", "#6b6d8f"], missed: ["Sans réponse", "#6b6d8f"], done: ["Passé", "#6b6d8f"] };
const stateOf = (v) => (v.coming ? v.state : v.state === "asked" ? "missed" : v.state === "confirmed" ? "done" : v.state);
const Badge = ({ v }) => { const [label, color] = STATE[stateOf(v)]; return <span className="st-badge" style={{ "--s": color }}>{label}</span>; };
const active = (v) => v.coming && ["asked", "confirmed"].includes(v.state);

// ------------------------------------------------------------------ patient
function Booking({ data, onDone, fail }) {
  const [day, setDay] = useState(null);
  const [time, setTime] = useState(null);
  const [reason, setReason] = useState(data.reasons[0]);
  const [message, setMessage] = useState("");
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const days = more ? data.slots : data.slots.slice(0, 10), times = data.slots.find((d) => d.day === day)?.times;
  if (!data.slots.length) return <p className="empty-state">{tr("{n} n'a pas de créneau libre pour le moment. Réessayez plus tard ou appelez son cabinet.", { n: data.doctor.name })}</p>;
  const submit = async (e) => {
    e.preventDefault(); setBusy(true);
    try { onDone(await send("/portal/appointments", { at: `${day}T${time}`, reason, message })); } catch (x) { setTime(null); fail(x); } finally { setBusy(false); }
  };
  return (
    <form className="card book" onSubmit={submit}>
      <h3>Demander un rendez-vous</h3>
      <p className="muted" translate="no">{[data.doctor.name, data.doctor.specialty && tr(data.doctor.specialty), data.doctor.workplace, data.doctor.city].filter(Boolean).join(", ")}</p>
      <fieldset><legend>Choisissez un jour</legend>
        <div className="slots days">{days.map((d) => <button type="button" key={d.day} aria-pressed={day === d.day} onClick={() => { setDay(d.day); setTime(null); }}>{new Date(d.day + "T00:00:00").toLocaleDateString(wordLocale(), { weekday: "short", day: "numeric", month: "short" })}</button>)}</div>
        {!more && data.slots.length > 10 && <button type="button" className="link" onClick={() => setMore(true)}>Voir plus de jours</button>}
      </fieldset>
      {times && <fieldset><legend>Choisissez une heure</legend><div className="slots">{times.map((t) => <button type="button" key={t} aria-pressed={time === t} onClick={() => setTime(t)}>{hour(`${day}T${t}`)}</button>)}</div></fieldset>}
      {time && (
        <>
          <label>Motif<select value={reason} onChange={(e) => setReason(e.target.value)}>{data.reasons.map((r) => <option key={r} value={r}>{r}</option>)}</select></label>
          <label>Message au médecin (facultatif)<textarea rows="2" maxLength="300" value={message} onChange={(e) => setMessage(e.target.value)} /></label>
          <p>{tr("Rendez-vous demandé : {d}.", { d: whenFr(`${day}T${time}`) })}</p>
          <button className="primary auto" disabled={busy}>Envoyer la demande</button>
        </>
      )}
    </form>
  );
}

export function VisitCard({ v, onCancel }) {
  return (
    <div className={`next-visit ${v.state === "asked" ? "soon" : ""}`}>
      <div className="sec-row"><b>{whenFr(v.at)}</b><Badge v={v} /></div>
      <p translate="no">{[v.doctor, v.workplace, v.city].filter(Boolean).join(", ")}</p>
      <p>{v.reason}. {v.state === "asked" ? "Le médecin doit encore confirmer ce rendez-vous." : "Apportez vos anciennes images et vos résultats d'analyses."}</p>
      {v.answer && <p>{tr("Message du médecin :")} <span translate="no">{v.answer}</span></p>}
      {onCancel && <div className="actions">{v.state === "confirmed" && <a className="link" href={`/api/portal/appointments/${v.id}/agenda.ics`} download>Ajouter à mon agenda</a>}<button className="link danger" onClick={onCancel}>Annuler le rendez-vous</button></div>}
    </div>
  );
}

export function PatientVisits({ onLogout }) {
  const [data, setData] = useState(null);
  const [msg, setMsg] = useState(null);      // [texte, erreur ?]
  const load = () => api("/portal/appointments").then(setData);
  const fail = (e) => { if (e.status === 401) return onLogout(); setMsg([e.message, true]); if (e.status === 409) load().catch(() => {}); };
  useEffect(() => { load().catch(fail); const t = setInterval(() => load().catch(() => {}), 30000); return () => clearInterval(t); }, []);
  if (!data) return msg ? <p className="error doc-msg">{msg[0]}</p> : <Loading />;
  const next = data.items.find(active), past = data.items.filter((v) => v !== next);
  const cancel = async () => { if (!ask("Annuler ce rendez-vous ?")) return; try { setData(await send(`/portal/appointments/${next.id}/cancel`)); setMsg(["Votre rendez-vous est annulé."]); } catch (e) { fail(e); } };
  return (
    <div className="portal">
      <div className="phead"><div><h2>Rendez-vous</h2><p className="muted">Choisissez un créneau libre de votre médecin. Il confirme ensuite votre demande.</p></div></div>
      <p className="urgent-note">En cas de baisse soudaine de la vue ou de douleur, n'attendez pas un rendez-vous : consultez en urgence.</p>
      {msg && <p className={msg[1] ? "error" : "notice accepted"} role={msg[1] ? "alert" : "status"}>{msg[0]}</p>}
      {next ? <VisitCard v={next} onCancel={cancel} /> : data.doctor ? <Booking data={data} onDone={(d) => { setData(d); setMsg(["Demande envoyée. La réponse du médecin s'affichera ici et dans vos notifications."]); }} fail={fail} />
        : <p className="empty-state">Choisissez d'abord votre médecin dans « Mon compte », puis « Vos données ».</p>}
      {past.length > 0 && (
        <>
          <h3 className="sec">Historique</h3>
          <ul className="notes-list">{past.map((v) => <li key={v.id}><div><b>{whenFr(v.at)}</b><p><span translate="no">{v.doctor}</span> · {v.reason}{v.answer && <><br /><span translate="no">{tr(v.answer)}</span></>}</p></div><Badge v={v} /></li>)}</ul>
        </>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ médecin
const DAYS = ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"];

function Hours({ agenda, onSave, fail }) {
  const [a, setA] = useState(agenda);
  const [off, setOff] = useState("");
  const [ok, setOk] = useState(false);
  const set = (x) => { setA({ ...a, ...x }); setOk(false); };
  const save = async (e) => { e.preventDefault(); try { onSave(await send("/appointments/agenda", a, "PUT")); setOk(true); } catch (x) { fail(x); } };
  const part = (k, title, base) => (
    <div className="part">
      <label className="check"><input type="checkbox" checked={!!a[k]} onChange={(e) => set({ [k]: e.target.checked ? base : null })} /> {title}</label>
      {a[k] && <div className="row2">{["De", "À"].map((l, i) => <label key={l}>{l}<input type="time" required step="300" value={a[k][i]} onChange={(e) => set({ [k]: a[k].map((h, j) => (j === i ? e.target.value : h)) })} /></label>)}</div>}
    </div>
  );
  return (
    <form className="card book" onSubmit={save}>
      <h3>Mes horaires de rendez-vous</h3>
      <label className="check"><input type="checkbox" checked={a.open} onChange={(e) => set({ open: e.target.checked })} /> Accepter les demandes de rendez-vous de mes patients</label>
      {a.open && (
        <>
          <fieldset><legend>Jours de consultation</legend><div className="slots">{DAYS.map((d, i) => <button type="button" key={d} aria-pressed={a.days.includes(i)} onClick={() => set({ days: a.days.includes(i) ? a.days.filter((x) => x !== i) : [...a.days, i] })}>{d}</button>)}</div></fieldset>
          <div className="parts">{part("morning", "Matin", ["09:00", "12:00"])}{part("afternoon", "Après-midi", ["14:00", "17:00"])}
            <label>Durée d'un rendez-vous<select value={a.minutes} onChange={(e) => set({ minutes: Number(e.target.value) })}>{[15, 20, 30, 45, 60].map((m) => <option key={m} value={m}>{`${m} min`}</option>)}</select></label></div>
          <div className="v-off"><label>Ajouter un jour d'absence<input type="date" value={off} onChange={(e) => setOff(e.target.value)} /></label>
            <button type="button" className="secondary auto" disabled={!off} onClick={() => { set({ off: [...new Set([...a.off, off])].sort() }); setOff(""); }}>Ajouter</button></div>
          {a.off.length > 0 && <div className="chips-r">{a.off.map((d) => <button type="button" key={d} onClick={() => set({ off: a.off.filter((x) => x !== d) })} aria-label={tr("Retirer l'absence du {d}", { d: dFr(d) })}>{dFr(d)} ×</button>)}</div>}
        </>
      )}
      {ok && <p className="notice accepted" role="status">Vos horaires sont enregistrés.</p>}
      <button className="primary auto">Enregistrer mes horaires</button>
      <p className="muted small">Les rendez-vous déjà pris ne changent pas : annulez-les un par un si vous êtes absent.</p>
    </form>
  );
}

function Request({ v, onAnswer, onOpen }) {
  const [no, setNo] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const go = async (action) => { setBusy(true); await onAnswer(v.id, action, text); setBusy(false); };
  const waiting = v.state === "asked";
  return (
    <article className="visit">
      <div className="v-when"><b>{hour(v.at)}</b><small dir="ltr">{v.minutes} min</small></div>
      <div className="v-who">
        <button className="link" onClick={() => onOpen(v.patient_id)} translate="no">{v.code}{v.name ? ` · ${v.name}` : ""}</button>
        <p>{v.reason}</p>{v.message && <p className="muted" translate="no">« {v.message} »</p>}
        {no && (
          <div className="v-no">
            <label>Message au patient<textarea rows="2" maxLength="300" autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder="ex. Je suis absent ce jour-là, choisissez un autre créneau." /></label>
            <div className="actions"><button className="primary auto danger" disabled={!text.trim() || busy} onClick={() => go(waiting ? "refuse" : "cancel")}>{waiting ? "Refuser la demande" : "Annuler ce rendez-vous"}</button><button className="link" onClick={() => setNo(false)}>Retour</button></div>
          </div>
        )}
      </div>
      {!no && <div className="actions">{waiting && <button className="primary auto" disabled={busy} onClick={() => go("confirm")}>Confirmer</button>}<button className="link danger" disabled={busy} onClick={() => setNo(true)}>{waiting ? "Refuser" : "Annuler"}</button></div>}
    </article>
  );
}

function Days({ list, ...rest }) {
  return [...new Set(list.map((v) => v.at.slice(0, 10)))].map((d) => <div className="card v-day" key={d}><h4>{longDay(d)}</h4>{list.filter((v) => v.at.startsWith(d)).map((v) => <Request key={v.id + v.state} v={v} {...rest} />)}</div>);
}

export function DoctorVisits({ onOpen, onChange, fail }) {
  const [data, setData] = useState(null);
  const [tab, setTab] = useState("agenda");
  const show = (d) => { setData(d); onChange(d.items); };
  const load = () => api("/appointments").then(show).catch(fail);
  useEffect(() => { load(); const t = setInterval(load, 30000); return () => clearInterval(t); }, []);
  if (!data) return <Loading />;
  const asked = data.items.filter((v) => v.coming && v.state === "asked"), ok = data.items.filter((v) => v.coming && v.state === "confirmed"), past = data.items.filter((v) => !active(v)).reverse();
  const answer = async (id, action, text) => { try { show(await send(`/appointments/${id}/answer`, { action, text })); } catch (e) { fail(e); if (e.status === 409) load(); } };
  return (
    <>
      <div className="phead"><div><h2>Rendez-vous</h2><p className="muted">Vos patients demandent un créneau libre. Vous confirmez ou refusez.</p></div></div>
      <div className="tabs-l">{[["agenda", "Agenda"], ["past", "Historique"], ["hours", "Mes horaires"]].map(([k, l]) => <button key={k} className={tab === k ? "active" : ""} onClick={() => setTab(k)}>{l}</button>)}</div>
      {tab === "agenda" && (
        <>
          <h3 className="sec">{tr("Demandes à confirmer ({n})", { n: asked.length })}</h3>
          {asked.length ? <Days list={asked} onAnswer={answer} onOpen={onOpen} /> : <p className="empty-state">Aucune demande en attente.</p>}
          <h3 className="sec">{tr("Rendez-vous confirmés ({n})", { n: ok.length })}</h3>
          {ok.length ? <Days list={ok} onAnswer={answer} onOpen={onOpen} /> : <p className="empty-state">Aucun rendez-vous confirmé à venir.</p>}
        </>
      )}
      {tab === "past" && (past.length ? (
        <div className="tablewrap"><table className="etable"><thead><tr><th>Patient</th><th>Date</th><th>Motif</th><th>État</th></tr></thead>
          <tbody>{past.map((v) => <tr key={v.id} onClick={() => onOpen(v.patient_id)}><td translate="no">{v.code}{v.name ? ` · ${v.name}` : ""}</td><td>{whenFr(v.at)}</td><td>{v.reason}{v.answer && <small translate="no">{v.answer}</small>}</td><td><Badge v={v} /></td></tr>)}</tbody></table></div>
      ) : <p className="empty-state">Aucun rendez-vous passé, refusé ou annulé.</p>)}
      {tab === "hours" && <Hours agenda={data.agenda} onSave={show} fail={fail} />}
    </>
  );
}
