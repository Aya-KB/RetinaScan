import { useEffect, useState } from "react";
import { api } from "./shared.js";
import { FilePick, Loading } from "./ui.jsx";
import { Evolution, evolution, finalOf, dFr } from "./Doctor.jsx";
import { tr } from "./lang.js";

const AI_WARNING = "Estimation de l'IA non vérifiée par un médecin : consultez un ophtalmologue, même si le résultat semble rassurant.";
const EYES = ["Œil droit", "Œil gauche", "Non précisé"];
const localToday = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const describe = (e) => {
  const f = finalOf(e);
  return `${tr(f.detected ? "Signes de rétinopathie" : "Pas de signe détecté")}${f.grade != null ? `, ${tr("degré {n}", { n: f.grade })} / 4` : ""} ${tr(f.reviewed ? "(validé)" : "(IA)")}`;
};

export function AddImage({ onAdded, label = "Ajouter à mon suivi" }) {
  const [file, setFile] = useState(null);
  const [eye, setEye] = useState(EYES[0]);
  const [date, setDate] = useState(localToday);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const submit = async (ev) => {
    ev.preventDefault();
    const form = ev.target, body = new FormData();
    body.append("file", file); body.append("eye", eye); body.append("exam_date", date);
    setBusy(true); setErr(null);
    try { await api("/portal/timeline", { method: "POST", body }); setFile(null); form.reset(); onAdded(eye); }
    catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <form className="add-img" onSubmit={submit}>
      <FilePick file={file} onPick={setFile} busy={busy} accept="image/png,image/jpeg" />
      <label>Œil<select value={eye} onChange={(e) => setEye(e.target.value)}>{EYES.map((x) => <option key={x}>{x}</option>)}</select></label>
      <label>Date de la photo<input type="date" required max={localToday()} value={date} onChange={(e) => setDate(e.target.value)} /></label>
      <button className="primary auto" disabled={!file || busy}>{busy ? "Analyse en cours…" : label}</button>
      {err && <p className="error" role="alert">{err}</p>}
    </form>
  );
}

const MESSAGES = { worse: "Parlez-en rapidement à votre médecin.", better: "Poursuivez le suivi prévu avec votre médecin.",
  same: "Poursuivez le suivi prévu avec votre médecin.", unknown: "Demandez l'avis de votre médecin." };

function Compare({ exams }) {   // exams : du plus ancien au plus récent, même œil
  const [ia, setIa] = useState(exams[exams.length - 2].id);
  const [ib, setIb] = useState(exams[exams.length - 1].id);
  const pos = (id) => exams.findIndex((e) => e.id === id);
  const [old, recent] = [ia, ib].sort((x, y) => pos(x) - pos(y)).map((id) => exams[pos(id)]);
  const ev = evolution(old, recent);
  const picker = (label, value, set) => (
    <label>{label}<select value={value} onChange={(e) => set(Number(e.target.value))}>
      {exams.map((e) => <option key={e.id} value={e.id}>{dFr(e.exam_date)}</option>)}
    </select></label>
  );
  return (
    <div className="compare">
      <div className="cmp-pick">{picker("Premier examen", ia, setIa)}{picker("Second examen", ib, setIb)}</div>
      <p className={`evo-banner ${ia === ib ? "" : ev.tone}`}>{ia === ib ? "Choisissez deux examens différents." : `${ev.text}. ${finalOf(old).reviewed && finalOf(recent).reviewed ? tr(MESSAGES[ev.tone]) : tr(AI_WARNING)}`}</p>
      <div className="cmp-grid">
        {[old, recent].map((e, i) => (
          <figure key={i}>
            <img src={`/api/portal/timeline/${e.id}/image`} alt={tr("Examen du {d}", { d: dFr(e.exam_date) })} />
            <figcaption><b>{dFr(e.exam_date)}</b><br />{describe(e)}</figcaption>
          </figure>
        ))}
      </div>
    </div>
  );
}

export default function PatientEvolution({ onLogout }) {
  const [exams, setExams] = useState(null);
  const [eye, setEye] = useState(null);
  const [picked, setPicked] = useState(null);      // point choisi sur la courbe
  const [err, setErr] = useState(null);
  const fail = (e) => (e.status === 401 ? onLogout() : setErr(e.message));
  const load = () => api("/portal/timeline").then((x) => { setExams(x); setErr(null); }).catch(fail);
  useEffect(() => { load(); }, []);
  const remove = async (id) => {
    if (!window.confirm(tr("Supprimer cette image de votre suivi ?"))) return;
    try { await api(`/portal/timeline/${id}`, { method: "DELETE" }); load(); } catch (e) { fail(e); }
  };
  if (!exams) return err ? <p className="error doc-msg">{err}</p> : <Loading />;
  const eyes = [...new Set(exams.map((e) => e.eye))];
  const current = eyes.includes(eye) ? eye : exams[exams.length - 1]?.eye;
  const list = exams.filter((e) => e.eye === current);   // on ne compare jamais un œil avec l'autre
  const at = Math.max(0, list.some((e) => e.id === picked) ? list.findIndex((e) => e.id === picked) : list.length - 1), shown = list[at];
  return (
    <div className="portal">
      <div className="phead"><div><h2>Mon évolution</h2><p className="muted">Ajoutez vos images à différentes dates pour comparer les stades. Elles sont enregistrées dans votre dossier.</p></div></div>
      <AddImage onAdded={(x) => { setEye(x); load(); }} />
      {err && <p className="error" role="alert">{err}</p>}
      {!exams.length ? <p className="empty-state">Ajoutez une première image pour commencer.</p> : (
        <>
          {eyes.length > 1 && <div className="tabs-l">{eyes.map((x) => <button key={x} className={x === current ? "active" : ""} onClick={() => setEye(x)}>{x}</button>)}</div>}
          <Evolution exams={list} picked={shown.id} onPick={setPicked} />
          <figure className="picked" key={shown.id}>
            <img src={`/api/portal/timeline/${shown.id}/image`} alt={tr("Examen du {d}", { d: dFr(shown.exam_date) })} />
            <figcaption>
              <p className="muted small">Choisissez un point de la courbe pour revoir l'examen.</p>
              <h3>{dFr(shown.exam_date)}</h3>
              <p>{describe(shown)}</p>
              <div className="actions">
                <button className="secondary auto" disabled={at === 0} onClick={() => setPicked(list[at - 1].id)}>Plus ancien</button>
                <button className="secondary auto" disabled={at === list.length - 1} onClick={() => setPicked(list[at + 1].id)}>Plus récent</button>
              </div>
            </figcaption>
          </figure>
          <h3 className="sec">Comparer deux dates</h3>
          {list.length < 2 ? <p className="empty-state">Ajoutez une deuxième image du même œil pour comparer.</p> : <Compare key={`${current}-${list.length}`} exams={list} />}
          <h3 className="sec">Mes images</h3>
          <ul className="my-imgs">
            {list.map((e) => <li key={e.id}><span>{dFr(e.exam_date)} : {describe(e)}</span>{e.mine && e.status === "pending" && <button className="link danger" onClick={() => remove(e.id)}>Supprimer</button>}</li>)}
          </ul>
          <p className="muted small">L'IA peut se tromper et les images peuvent différer par l'appareil ou l'éclairage. Ce suivi n'est pas un diagnostic.</p>
        </>
      )}
    </div>
  );
}
