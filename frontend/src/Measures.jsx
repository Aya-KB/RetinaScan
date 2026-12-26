// Mesures cliniques dans le temps (HbA1c, glycémie, tension) : saisie, courbe et tableau. Utilisé par le médecin et par le patient.
import { useState } from "react";
import { dFr } from "./Doctor.jsx";
import { getLang, tr } from "./lang.js";

const KINDS = {
  hba1c: { label: "HbA1c", unit: "%", series: [["hba1c", "HbA1c", "#2b3fd6"]] },
  glycemia: { label: "Glycémie", unit: "g/L", series: [["glycemia", "Glycémie", "#2b3fd6"]] },
  pressure: { label: "Tension", unit: "mmHg", series: [["systolic", "Systolique", "#2b3fd6"], ["diastolic", "Diastolique", "#a02c86"]] },
};
const num = (v) => (getLang() === "fr" ? String(v).replace(".", ",") : String(v));
const localToday = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);

function Curve({ kind, rows }) {
  const [on, setOn] = useState(null);      // mesure survolée
  const k = KINDS[kind], keys = k.series.map((s) => s[0]);
  const W = window.innerWidth <= 720 ? 340 : 640, H = 210, L = 40, R = 18, T = 14, B = 30;
  const all = rows.flatMap((m) => keys.map((x) => m[x]));
  const span = Math.max(Math.max(...all) - Math.min(...all), kind === "pressure" ? 10 : 0.4);
  const step = [0.2, 0.5, 1, 2, 5, 10, 20, 50].find((s) => span / s <= 4) || 100;      // graduations rondes
  const lo = Math.floor(Math.min(...all) / step - 0.2) * step, hi = Math.ceil(Math.max(...all) / step + 0.2) * step;
  const ticks = Array.from({ length: Math.round((hi - lo) / step) + 1 }, (_, i) => lo + i * step);
  const time = (m) => new Date(`${m.day}T00:00:00`).getTime(), t0 = time(rows[0]), t1 = time(rows[rows.length - 1]);
  const x = (m) => (t1 === t0 ? (L + W - R) / 2 : L + 12 + ((time(m) - t0) / (t1 - t0)) * (W - L - R - 24)), y = (v) => T + ((hi - v) / (hi - lo)) * (H - T - B);
  const shown = on ?? rows[rows.length - 1];
  return (
    <figure className="curve" onPointerLeave={() => setOn(null)}>
      <figcaption><b dir="ltr">{keys.map((q) => num(shown[q])).join(" / ")} {k.unit}</b><span>{dFr(shown.day)}</span></figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={tr("Évolution : {k}", { k: tr(k.label) })}>
        {ticks.map((v, i) => (
          <g key={i}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="#e3e4f0" /><text x={L - 6} y={y(v) + 4} textAnchor="end" fontSize="12" fill="#5a5e7d">{num(v.toFixed(step < 1 ? 1 : 0))}</text></g>))}
        {on && <line x1={x(on)} x2={x(on)} y1={T} y2={H - B} stroke="#8f93bd" />}
        {k.series.map(([key, , color]) => (
          <g key={key}>
            {rows.length > 1 && <polyline fill="none" stroke={color} strokeWidth="2" points={rows.map((m) => `${x(m)},${y(m[key])}`).join(" ")} />}
            {rows.map((m) => <circle key={m.id} cx={x(m)} cy={y(m[key])} r={on === m ? 6 : 4.5} fill={color} stroke="#fff" strokeWidth="2" />)}
          </g>
        ))}
        {rows.map((m) => <rect key={m.id} x={x(m) - 14} y={T} width="28" height={H - T - B} fill="transparent" onPointerEnter={() => setOn(m)} onClick={() => setOn(m)} />)}
        <text x={L} y={H - 8} fontSize="12" fill="#5a5e7d">{dFr(rows[0].day)}</text>
        {t1 !== t0 && <text x={W - R} y={H - 8} fontSize="12" fill="#5a5e7d" textAnchor="end">{dFr(rows[rows.length - 1].day)}</text>}
      </svg>
      {k.series.length > 1 && <p className="muted small">{k.series.map(([key, label, color]) => <span key={key} className="leg"><i style={{ background: color }} />{label}</span>)}</p>}
    </figure>
  );
}

function MeasureForm({ onAdd }) {
  const empty = { day: localToday(), hba1c: "", glycemia: "", systolic: "", diastolic: "" };
  const [f, setF] = useState(empty);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault(); setErr(null); setBusy(true);
    const n = (v) => (v === "" ? null : Number(v));
    try { await onAdd({ day: f.day, hba1c: n(f.hba1c), glycemia: n(f.glycemia), systolic: n(f.systolic), diastolic: n(f.diastolic) }); setF(empty); }
    catch (x) { setErr(x.message.replace(/^Value error, /, "")); } finally { setBusy(false); }
  };
  return (
    <form className="measure-form" onSubmit={submit}>
      <label>Date<input type="date" required max={localToday()} value={f.day} onChange={set("day")} /></label>
      <label>HbA1c (%)<input type="number" step="0.1" min="3" max="20" value={f.hba1c} onChange={set("hba1c")} /></label>
      <label>Glycémie (g/L)<input type="number" step="0.01" min="0.2" max="10" value={f.glycemia} onChange={set("glycemia")} /></label>
      <label>Tension systolique<input type="number" min="60" max="260" value={f.systolic} onChange={set("systolic")} placeholder="130" /></label>
      <label>Tension diastolique<input type="number" min="30" max="160" value={f.diastolic} onChange={set("diastolic")} placeholder="80" /></label>
      <button className="primary auto" disabled={busy || ![f.hba1c, f.glycemia, f.systolic, f.diastolic].some((v) => v !== "")}>Ajouter</button>
      {err && <p className="error" role="alert">{tr(err)}</p>}
    </form>
  );
}

export default function Measures({ rows, onAdd, onDelete, patient = false }) {      // rows : du plus ancien au plus récent
  const has = (k) => rows.filter((m) => m[KINDS[k].series[0][0]] != null);
  const [kind, setKind] = useState(null);
  const current = kind || Object.keys(KINDS).find((k) => has(k).length) || "hba1c", list = has(current);
  return (
    <>
      <MeasureForm onAdd={onAdd} />
      {rows.length === 0 ? <p className="empty-state">Aucune mesure enregistrée. Ajoutez la première ci-dessus.</p> : (
        <>
          <div className="tabs-l">{Object.entries(KINDS).map(([k, v]) => <button key={k} type="button" className={k === current ? "active" : ""} onClick={() => setKind(k)}>{v.label}</button>)}</div>
          {list.length ? <Curve key={`${current}-${list.length}`} kind={current} rows={list} /> : <p className="empty-state">Aucune mesure de ce type.</p>}
          <details>
            <summary>{tr("Toutes les mesures ({n})", { n: rows.length })}</summary>
            <div className="tablewrap">
              <table className="etable flat">
                <thead><tr><th>Date</th><th>HbA1c</th><th>Glycémie</th><th>Tension</th><th>Saisie par</th><th /></tr></thead>
                <tbody>
                  {[...rows].reverse().map((m) => (
                    <tr key={m.id}>
                      <td>{dFr(m.day)}</td><td data-l={tr("HbA1c")}>{m.hba1c != null ? `${num(m.hba1c)} %` : "–"}</td><td data-l={tr("Glycémie")}>{m.glycemia != null ? `${num(m.glycemia)} g/L` : "–"}</td>
                      <td data-l={tr("Tension")}>{m.systolic != null ? `${m.systolic}/${m.diastolic}` : "–"}</td><td>{m.by_patient ? "Patient" : "Médecin"}</td>
                      <td>{(!patient || m.by_patient) && <button type="button" className="link danger" onClick={() => onDelete(m.id)}>Supprimer</button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
    </>
  );
}
