import { useEffect, useRef, useState } from "react";
import { NEED_GMAIL, isGmail, GRADES, pct, summarize, cautionsOf, api } from "./shared.js";
import { LesionsImage, LesionsControls } from "./Lesions.jsx";
import { FollowupCard } from "./Followup.jsx";
import { Gauge, Severity, Loading, FilePick, Grade, EyeThumb, useProfile } from "./ui.jsx";
import { RetinaStages } from "./Retina.jsx";
import { NO_PRO, ProFields, proError, proOf } from "./Credentials.jsx";
import Workspace from "./Workspace.jsx";
import { ExamInsight, LesionTable } from "./Insight.jsx";
import { locale, tr } from "./lang.js";

const EYES = ["Non précisé", "Œil droit", "Œil gauche"];
const DIABETES = ["Non précisé", "Type 1", "Type 2", "Gestationnel", "Autre"];
const STATUS = { ai: "IA seule", pending: "À valider", validated: "Validé", corrected: "Corrigé" };
const STATUS_COLOR = { ai: "#5a5e7d", pending: "#d9962b", validated: "#2e8b6a", corrected: "#2b3fd6" };
const EYE_COLOR = { "Œil droit": "#2b3fd6", "Œil gauche": "#a02c86", "Non précisé": "#5a5e7d" };
const today = () => new Date().toISOString().slice(0, 10);
export const dFr = (iso) => (iso ? new Date(iso.length === 10 ? iso + "T00:00:00" : iso).toLocaleDateString(locale()) : "–");
export const dtFr = (iso) => (iso ? new Date(iso).toLocaleString(locale()) : "–");

// Résultat de référence d'un examen : celui du médecin s'il existe, sinon celui de l'IA (non validé)
export function finalOf(e) {
  const reviewed = e.status !== "pending";
  return { reviewed, detected: reviewed ? e.final_detected : e.ai_detected, grade: reviewed ? e.final_grade : e.ai_grade };
}
export const gradeLabel = (g, discordant) => (g == null ? (discordant ? "incertain" : "n.d.") : `${g} · ${GRADES[g].name}`);

// Évolution entre deux examens (a = le plus ancien, b = le plus récent)
export function evolution(a, b) {
  const x = finalOf(a), y = finalOf(b);
  const out = (text, tone, n) => ({ text: tr(text, { n }) + (x.reviewed && y.reviewed ? "" : ` ${tr("(inclut des résultats non vérifiés)")}`), tone });
  if (x.grade == null || y.grade == null) {
    if (x.detected !== y.detected) return y.detected ? out("Apparition de signes de rétinopathie", "worse") : out("Disparition des signes détectés", "better");
    return out("Évolution non évaluable : degré indisponible", "unknown");
  }
  const d = y.grade - x.grade;
  if (d > 0) return out(d > 1 ? "Aggravation de {n} degrés" : "Aggravation de 1 degré", "worse", d);
  if (d < 0) return out(d < -1 ? "Amélioration de {n} degrés" : "Amélioration de 1 degré", "better", -d);
  return out("Degré stable", "same");
}

export function Warnings({ list }) {
  return list.length > 0 && <ul className="warnings">{list.map((w) => <li key={w}>{w}</li>)}</ul>;
}

export function StatusBadge({ e }) {      // « IA seule » : image du patient, vérification non demandée
  const status = e.ai_only ? "ai" : e.status;
  return <span className="st-badge" style={{ "--s": STATUS_COLOR[status] }}>{STATUS[status]}</span>;
}

// ------------------------------------------------------------------ connexion / création du premier compte
// Changement de mot de passe d'un médecin (obligatoire après un mot de passe provisoire)
export function DoctorPassword({ space = "doctor", forced, onDone, onCancel }) {
  const [f, setF] = useState({ current: "", next: "", confirm: "" });
  const [err, setErr] = useState(null);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault(); setErr(null);
    if (f.next.length < 8) return setErr("Nouveau mot de passe : 8 caractères minimum.");
    if (f.next !== f.confirm) return setErr("Les deux mots de passe ne correspondent pas.");
    try {
      await api(`/auth/password?space=${space}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ current: f.current, new: f.next }) });
      onDone();
    } catch (x) { setErr(x.message); }
  };
  return (
    <form className="stack" onSubmit={submit}>
      <h2>{forced ? "Choisissez votre mot de passe" : "Changer mon mot de passe"}</h2>
      {forced && <p className="muted">Le mot de passe reçu est provisoire : remplacez-le pour continuer.</p>}
      <label>{forced ? "Mot de passe provisoire" : "Mot de passe actuel"}<input type="password" value={f.current} onChange={set("current")} autoComplete="current-password" /></label>
      <label>Nouveau mot de passe<input type="password" value={f.next} onChange={set("next")} autoComplete="new-password" /></label>
      <label>Confirmer<input type="password" value={f.confirm} onChange={set("confirm")} autoComplete="new-password" /></label>
      {err && <p className="error" role="alert">{err}</p>}
      <div className="actions"><button className="primary auto">Enregistrer</button><button type="button" className="secondary auto" onClick={onCancel}>{forced ? "Se déconnecter" : "Annuler"}</button></div>
    </form>
  );
}

export function AuthForm({ status, onDone, admin = false, active = true }) {
  const [asking, setAsking] = useState(false);      // demande de compte, à accepter par un administrateur
  const [req, setReq] = useState(status.request);      // suite donnée à la demande faite depuis ce navigateur
  const setup = admin && status.first, create = setup || asking, space = admin ? "admin" : "doctor";      // le premier compte est toujours un administrateur
  const [f, setF] = useState({ name: "", username: "", password: "", confirm: "", ...NO_PRO });
  const [proof, setProof] = useState(null);      // justificatif joint par un médecin
  const pro = asking;      // seul un médecin peut demander un compte : l'administrateur est unique, créé au premier lancement
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault(); setErr(null);
    if (create) {
      if (f.name.trim().length < 2 || f.name.includes("@")) return setErr("Indiquez votre nom.");
      if (!isGmail(f.username)) return setErr(NEED_GMAIL);
      if (f.password.length < 8) return setErr("Mot de passe : 8 caractères minimum.");
      if (f.password !== f.confirm) return setErr("Les deux mots de passe ne correspondent pas.");
    }
    if (pro) {
      const bad = proError(f) || (!proof && "Ajoutez un justificatif : carte professionnelle, diplôme ou attestation de l'Ordre.");
      if (bad) return setErr(bad);
    }
    setBusy(true);
    try {
      const id = f.username.trim(), who = create ? { name: f.name.trim(), username: id, password: f.password } : { name: id, password: f.password };
      if (asking) {
        const form = new FormData();
        Object.entries(pro ? { ...who, ...proOf(f) } : who).forEach(([k, v]) => form.append(k, v));
        if (pro) form.append("proof", proof);
        await api(`/auth/register?space=${space}`, { method: "POST", body: form });
      } else await api(setup ? "/auth/setup" : `/auth/login?space=${space}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(who) });
      if (!asking) return onDone();
      setAsking(false); setReq({ name: f.name.trim(), state: "pending" }); setF({ ...NO_PRO, name: f.name, username: id, password: "", confirm: "" }); setProof(null);
    } catch (x) { setErr(x.message); } finally { setBusy(false); }
  };
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const waiting = req?.state === "pending";
  useEffect(() => {      // la réponse de l'administrateur s'affiche sans recharger la page
    if (!waiting) return;
    const t = setInterval(() => api(`/auth/status?space=${space}`).then((s) => {
      if (!s.request || s.request.state === "pending") return;
      setReq(s.request); setErr(null);
    }).catch(() => {}), 5000);
    return () => clearInterval(t);
  }, [waiting, space]);
  const seen = useRef(false);
  useEffect(() => {      // « Compte accepté » ne s'affiche qu'une fois : il disparaît quand on quitte ou recharge la page
    if (req?.state !== "accepted") return;
    if (active && !seen.current) { seen.current = true; api(`/auth/request?space=${space}`, { method: "DELETE" }).catch(() => {}); }
    else if (!active && seen.current) setReq(null);
  }, [req?.state, active, space]);
  const forget = () => { setReq(null); api(`/auth/request?space=${space}`, { method: "DELETE" }).catch(() => {}); };
  const swap = () => { setAsking(!asking); setErr(null); setF({ ...f, password: "", confirm: "" }); };
  return (
    <div className={`login ${pro ? "long" : ""}`}>
    {admin ? <RetinaStages title="Gérer les accès en toute clarté." text="Vérifiez les médecins, suivez l'activité et sauvegardez les données de l'application." />
      : <RetinaStages title="L'IA propose, le médecin décide." text="Relisez les images, validez ou corrigez chaque résultat, puis programmez le prochain contrôle." />}
    <form onSubmit={submit}>
      <h2>{setup ? "Créer le compte administrateur" : asking ? "Créer un compte médecin" : admin ? "Espace admin" : "Espace médecin"}</h2>
      <p className="muted">{setup ? "Premier lancement : ce compte gère l'application et examine les demandes des médecins." : pro ? "Un administrateur vérifie votre identité et votre numéro d'Ordre avant d'ouvrir le compte." : admin ? "Accès réservé à l'administrateur." : "Accès réservé aux médecins autorisés."}</p>
      {!admin && status.first && <p className="notice">Commencez par créer le compte administrateur dans l'espace admin.</p>}
      {req && !asking && (
        <div className={`notice req ${req.state}`} role="status">
          <b>{{ pending: "Demande envoyée, en attente", accepted: "Compte accepté", refused: "Demande refusée" }[req.state]}</b>
          <span>{{ pending: `La réponse à la demande de ${req.name} s'affichera ici.`, accepted: `${req.name}, vous pouvez maintenant vous connecter avec votre mot de passe.`,
            refused: `L'administrateur n'a pas accepté la demande de ${req.name}.${req.reason ? "" : " Contactez-le pour en savoir plus."}` }[req.state]}</span>
          {req.reason && <span>Motif : <b translate="no">{req.reason}</b></span>}
          {req.state === "refused" && <button type="button" className="link" onClick={() => { forget(); setAsking(true); setErr(null); setF({ ...f, name: req.name }); }}>Refaire une demande</button>}
        </div>
      )}
      {create && <label>Nom complet<input value={f.name} onChange={set("name")} placeholder={admin ? "Votre nom" : "Dr Martin"} maxLength="80" autoComplete="name" /></label>}
      <label>{create ? "Identifiant (adresse Gmail)" : "Identifiant"}<input value={f.username} onChange={set("username")} placeholder="nom@gmail.com" maxLength="80" autoComplete="username" inputMode="email" autoCapitalize="none" spellCheck="false" /></label>
      <label>Mot de passe<input type="password" value={f.password} onChange={set("password")} autoComplete={create ? "new-password" : "current-password"} /></label>
      {create && <label>Confirmer le mot de passe<input type="password" value={f.confirm} onChange={set("confirm")} autoComplete="new-password" /></label>}
      {pro && <><h3>Votre activité</h3><ProFields f={f} set={set} />
        <h3>Votre justificatif</h3><FilePick file={proof} onPick={(x) => { setProof(x); setErr(null); }} busy={false} accept="image/png,image/jpeg,application/pdf" label="Carte professionnelle, diplôme ou attestation" hint="Photo JPG ou PNG, ou PDF, 10 Mo maximum" />
        <p className="muted small">Seul l'administrateur peut voir ce document.</p></>}
      {err && <p className="error" role="alert">{err}</p>}
      <button className="primary" disabled={busy}>{busy ? "Vérification…" : pro ? "Envoyer la demande" : create ? "Créer le compte" : "Se connecter"}</button>
      {!status.first && !admin && <p className="signup">{asking ? "Vous avez déjà un compte ?" : "Pas encore de compte ?"} <button type="button" className="link" onClick={swap}>{asking ? "Se connecter" : "Créer un compte"}</button></p>}
    </form>
    </div>
  );
}

export function NewPatientForm({ onCreated, onCancel, patient }) {      // patient : dossier à corriger ; sans lui, nouveau dossier
  const [f, setF] = useState({ name: patient?.name || "", birth_year: patient?.birth_year || "", diabetes: patient?.diabetes || "Non précisé", since: patient?.diabetes_since || "" });
  const [err, setErr] = useState(null);
  const submit = async (e) => {
    e.preventDefault(); setErr(null);
    try {
      const p = await api(patient ? `/patients/${patient.id}` : "/patients", { method: patient ? "PUT" : "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: f.name.trim() || null, birth_year: f.birth_year ? Number(f.birth_year) : null, diabetes: f.diabetes === "Non précisé" ? null : f.diabetes, diabetes_since: f.since ? Number(f.since) : null }) });
      onCreated(p);
    } catch (x) { setErr(x.message); }
  };
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (
    <form className="mini-form" onSubmit={submit}>
      <h3>{patient ? "Modifier le patient" : "Nouveau patient"}</h3>
      {!patient && <p className="muted small">Le numéro de dossier est attribué automatiquement.</p>}
      <label>Nom (facultatif)<input value={f.name} onChange={set("name")} /></label>
      <div className="row2">
        <label>Année de naissance<input type="number" min="1900" max="2100" value={f.birth_year} onChange={set("birth_year")} /></label>
        <label>Diabète<select value={f.diabetes} onChange={set("diabetes")}>{DIABETES.map((d) => <option key={d}>{d}</option>)}</select></label>
        <label>Diabétique depuis (année)<input type="number" min="1920" max={new Date().getFullYear()} value={f.since} onChange={set("since")} /></label>
      </div>
      {err && <p className="error">{err}</p>}
      <div className="row2"><button className="primary">{patient ? "Enregistrer" : "Créer"}</button><button type="button" className="secondary" onClick={onCancel}>Annuler</button></div>
    </form>
  );
}

// ------------------------------------------------------------------ nouvel examen
export function NewExamForm({ patient, onCreated }) {
  const [file, setFile] = useState(null);
  const [eye, setEye] = useState("Non précisé");
  const [date, setDate] = useState(today());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const submit = async (e) => {
    e.preventDefault(); setErr(null); setBusy(true);
    try {
      const body = new FormData();
      body.append("file", file); body.append("eye", eye); body.append("exam_date", date);
      const exam = await api(`/patients/${patient.id}/exams`, { method: "POST", body });
      setFile(null); e.target.reset(); onCreated(exam);
    } catch (x) { setErr(x.message); } finally { setBusy(false); }
  };
  return (
    <details className="newexam" open>
      <summary>Nouvel examen (analyse d'une image)</summary>
      <form onSubmit={submit} className="newexam-form">
        <FilePick file={file} onPick={setFile} busy={busy} />
        <label>Œil<select value={eye} onChange={(e) => setEye(e.target.value)}>{EYES.map((x) => <option key={x}>{x}</option>)}</select></label>
        <label>Date de l'examen<input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} /></label>
        <button className="primary" disabled={!file || busy}>{busy ? "Analyse en cours…" : "Analyser et enregistrer"}</button>
      </form>
      {err && <p className="error" role="alert">{err}</p>}
      <p className="muted small">Pour comparer des dates, indiquez la vraie date de chaque examen, y compris pour d'anciennes images.</p>
    </details>
  );
}

// ------------------------------------------------------------------ évolution et tableau des examens
export function Evolution({ exams }) {      // onPick : points cliquables (espace patient)
  const [wide, setWide] = useState(window.innerWidth);      // dessin adapté à l'écran : textes lisibles, rien de coupé
  useEffect(() => {
    const on = () => setWide(window.innerWidth);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  const pts = exams.map((e) => ({ e, t: new Date(e.exam_date + "T00:00:00").getTime(), g: finalOf(e).grade })).filter((p) => p.g != null);
  if (!pts.length) return <p className="muted">Aucun degré disponible pour tracer l'évolution.</p>;
  const W = wide <= 720 ? 340 : wide <= 1240 ? 640 : 1000, H = 220, L = 104, R = 16, T = 14, B = 34;
  const t0 = Math.min(...pts.map((p) => p.t)), t1 = Math.max(...pts.map((p) => p.t));
  const x = (t) => (t1 === t0 ? (L + W - R) / 2 : L + 16 + ((t - t0) / (t1 - t0)) * (W - L - R - 32));
  const y = (g) => T + ((4 - g) / 4) * (H - T - B);
  const groups = {};
  pts.forEach((p) => { (groups[p.e.eye] = groups[p.e.eye] || []).push(p); });
  return (
    <div className="evo">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Évolution du degré de rétinopathie dans le temps">
        {GRADES.map((g, i) => (
          <g key={g.name}>
            <line x1={L} x2={W - R} y1={y(i)} y2={y(i)} stroke="#d9daea" strokeDasharray="3 3" />
            <text x={L - 8} y={y(i) + 4} textAnchor="end" fontSize="12" fill="#5a5e7d">{`${i} · ${tr(g.name.replace("Pas de rétinopathie", "Aucune"))}`}</text>
          </g>
        ))}
        {Object.entries(groups).map(([eye, list]) => (
          <g key={eye}>
            {list.length > 1 && <polyline className="trace" pathLength="1" fill="none" stroke={EYE_COLOR[eye]} strokeWidth="2" points={list.map((p) => `${x(p.t)},${y(p.g)}`).join(" ")} />}
            {list.map((p) => (
              <circle key={p.e.id} cx={x(p.t)} cy={y(p.g)} r={6} stroke={EYE_COLOR[eye]} strokeWidth="2.5" fill={finalOf(p.e).reviewed ? EYE_COLOR[eye] : "#fff"}>
                <title>{`${dFr(p.e.exam_date)} · ${tr(eye)} · ${tr("degré {n}", { n: p.g })} ${tr(finalOf(p.e).reviewed ? "(validé)" : "(non vérifié)")}`}</title>
              </circle>
            ))}
          </g>
        ))}
        <text x={L} y={H - 8} fontSize="12" fill="#5a5e7d">{dFr(pts.find((p) => p.t === t0).e.exam_date)}</text>
        <text x={W - R} y={H - 8} fontSize="12" fill="#5a5e7d" textAnchor="end">{t1 === t0 ? "" : dFr(pts.find((p) => p.t === t1).e.exam_date)}</text>
      </svg>
      <p className="muted small">
        {Object.keys(groups).map((eye) => <span key={eye} className="leg"><i style={{ background: EYE_COLOR[eye] }} />{eye}</span>)}
        {pts.some((p) => !finalOf(p.e).reviewed) && "Point plein : résultat vérifié par un médecin ; point creux : résultat non vérifié."}
      </p>
    </div>
  );
}

export function ExamTable({ exams, selected, onOpen }) {
  return (
    <div className="tablewrap">
      <table className="etable">
        <thead><tr><th>Date</th><th>Œil</th><th>IA : détection</th><th>IA : degré</th><th>Résultat médecin</th><th>Statut</th></tr></thead>
        <tbody>
          {[...exams].reverse().map((e) => (
            <tr key={e.id} className={selected === e.id ? "on" : ""} onClick={() => onOpen(e.id)} tabIndex={0} onKeyDown={(k) => k.key === "Enter" && onOpen(e.id)}>
              <td><span className="with-eye"><EyeThumb id={e.id} />{dFr(e.exam_date)}</span></td><td>{e.eye}</td>
              <td data-l="IA">{e.ai_detected ? "Détectée" : "Non détectée"} ({pct(e.ai_probability, 0)})</td>
              <td data-l="Degré IA"><Grade g={e.ai_grade} discordant={e.ai_discordant} /></td>
              <td data-l="Médecin">{e.status === "pending" ? "–" : <Grade g={e.final_grade} />}</td>
              <td><StatusBadge e={e} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ------------------------------------------------------------------ comparaison de deux dates
const KINDS = [["original", "Image analysée"], ["gradcam", "Grad-CAM"], ["occlusion", "Occlusion"], ["raw", "Image d'origine"]];

export function CompareExams({ exams }) {
  const sameEye = exams.filter((e) => e.eye === exams[exams.length - 1].eye);
  const base = sameEye.length >= 2 ? sameEye : exams;
  const [ia, setIa] = useState(base[base.length - 2].id);
  const [ib, setIb] = useState(base[base.length - 1].id);
  const [kind, setKind] = useState("original");
  const [a, b] = [exams.find((e) => e.id === ia), exams.find((e) => e.id === ib)];
  if (!a || !b) return null;
  const [old, recent] = [a, b].sort((p, q) => (p.exam_date + String(p.id).padStart(8, "0")).localeCompare(q.exam_date + String(q.id).padStart(8, "0")));
  const ev = evolution(old, recent);
  const opt = (e) => <option key={e.id} value={e.id}>{dFr(e.exam_date)} · {e.eye}</option>;
  return (
    <div className="compare">
      <div className="cmp-pick">
        <label>Examen A<select value={ia} onChange={(e) => setIa(Number(e.target.value))}>{exams.map(opt)}</select></label>
        <label>Examen B<select value={ib} onChange={(e) => setIb(Number(e.target.value))}>{exams.map(opt)}</select></label>
        <div className="tabs-l" role="tablist">{KINDS.map(([k, l]) => <button key={k} className={kind === k ? "active" : ""} onClick={() => setKind(k)}>{l}</button>)}</div>
      </div>
      <p className={`evo-banner ${ev.tone}`}>{ia === ib ? "Choisissez deux examens différents." : `${ev.text} (du ${dFr(old.exam_date)} au ${dFr(recent.exam_date)})`}</p>
      <div className="cmp-grid">
        {[a, b].map((e, k) => {
          const f = finalOf(e);
          return (
            <figure key={e.id}>
              <img src={`/api/exams/${e.id}/image/${kind}`} alt={`Examen ${k ? "B" : "A"}`} />
              <figcaption>
                <b>{k ? "B" : "A"} · {dFr(e.exam_date)} · {e.eye}</b><br />
                {f.detected ? "Rétinopathie" : "Pas de rétinopathie"}, degré {f.grade ?? "n.d."} {f.reviewed ? "(validé)" : "(non vérifié)"}<br />
                <small>Score IA {pct(e.ai_probability)}</small>
              </figcaption>
            </figure>
          );
        })}
      </div>
      <p className="muted small">Les deux images ne sont pas alignées entre elles et peuvent différer par la caméra, l'éclairage ou la netteté : comparez les lésions avec prudence. Le résultat de l'IA peut varier d'un examen à l'autre sans changement réel ; l'interprétation relève du médecin.</p>
    </div>
  );
}

// ------------------------------------------------------------------ détail d'un examen
export function ReviewForm({ exam, onDone }) {
  const initial = exam.status === "pending" ? { d: exam.ai_detected, g: exam.ai_grade } : { d: exam.final_detected, g: exam.final_grade };
  const [det, setDet] = useState(initial.d);
  const [grade, setGrade] = useState(initial.g == null ? "" : String(initial.g));
  const [comment, setComment] = useState("");
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const g = grade === "" ? null : Number(grade);
  const same = det === exam.ai_detected && g === exam.ai_grade;
  const incoherent = (!det && (g || 0) > 0) || (det && g === 0);
  const send = async (action) => {
    setErr(null); setBusy(true);
    try {
      await api(`/exams/${exam.id}/review`, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, final_detected: det, final_grade: g, comment: comment.trim() || null }) });
      setComment(""); onDone();
    } catch (x) { setErr(x.message); } finally { setBusy(false); }
  };
  return (
    <div className="review">
      <h3>Validation médicale</h3>
      <p className="muted small">L'IA propose : {exam.ai_detected ? "rétinopathie détectée" : "pas de rétinopathie"}, degré {gradeLabel(exam.ai_grade, exam.ai_discordant)}.{exam.ai_discordant ? " Les deux modèles divergent : précisez le degré." : ""}</p>
      <div className="row2">
        <label>Détection
          <select value={det ? "oui" : "non"} onChange={(e) => { const v = e.target.value === "oui"; setDet(v); if (!v && grade !== "") setGrade("0"); if (v && grade === "0") setGrade(""); }}>
            <option value="oui">Rétinopathie présente</option><option value="non">Pas de rétinopathie</option>
          </select>
        </label>
        <label>Degré (0 à 4)
          <select value={grade} onChange={(e) => { const v = e.target.value; setGrade(v); if (v !== "") setDet(v !== "0"); /* le degré choisi règle la détection */ }}>
            <option value="">Non précisé</option>
            {GRADES.map((x, i) => <option key={x.name} value={i}>{i} · {x.name}</option>)}
          </select>
        </label>
      </div>
      <label>Message au patient {same ? "(facultatif)" : "(obligatoire pour une correction)"}
        <textarea rows="2" value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Justification, conduite à tenir…" />
      </label>
      {incoherent && <p className="error">Détection et degré incohérents (degré 0 = pas de rétinopathie).</p>}
      {err && <p className="error" role="alert">{err}</p>}
      <div className="row2">
        <button className="primary" disabled={busy || !same || incoherent} onClick={() => send("validate")}>Valider le résultat de l'IA</button>
        <button className="secondary" disabled={busy || same || incoherent || !comment.trim()} onClick={() => send("correct")}>Enregistrer la correction</button>
      </div>
      <p className="muted small">Chaque validation ou correction est conservée dans l'historique de l'examen. Votre signature, si elle est enregistrée dans « Mon compte », est placée sur le compte rendu.</p>
    </div>
  );
}

// Résultat IA : verdict, score face au seuil, échelle de gravité et étape de validation
function AiResult({ ai, s, status }) {
  const grade = s.probs && !s.discordant ? s.idx : null;
  const steps = [["Image reçue", true], ["Analyse IA", true], ["Validation médicale", status !== "pending"]];
  return (
    <div className="ai">
      <ol className="steps">{steps.map(([l, ok]) => <li key={l} className={ok ? "ok" : ""}>{l}</li>)}</ol>
      <div className={`verdict ${ai.dr_detected ? "pos" : "neg"}`}>
        <p><small>Proposition de l'IA</small><b>{ai.dr_detected ? "Signes de rétinopathie détectés" : "Pas de rétinopathie détectée"}</b></p>
        <Gauge value={ai.probability} threshold={ai.threshold} color={ai.dr_detected ? "var(--alert)" : "var(--clear)"} />
      </div>
      {s.discordant && <p className="discord"><b>À vérifier : les deux modèles se contredisent.</b> Le modèle de gravité estime « {s.idx} · {GRADES[s.idx].name} » ({pct(s.top, 0)}). Relisez l'image attentivement.</p>}
      <p className="muted small">Le repère indique le seuil de décision.{ai.probability_calibrated != null && ` Probabilité calibrée : ${pct(ai.probability_calibrated, 0)}.`}{ai.stability && ` Décision identique pour ${ai.stability.agree} orientations de l'image sur ${ai.stability.n}.`}</p>
      {s.probs && (
        <>
          <p className="row"><span>Degré estimé · fiabilité {s.conf}</span><b>{grade == null ? "Modèles discordants" : `${grade} · ${GRADES[grade].name}`}</b></p>
          <Severity idx={grade} probs={s.probs} />
        </>
      )}
    </div>
  );
}

export function ExamDetail({ id, onChanged, onUnauthorized }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [kind, setKind] = useState("original");
  const [showAtt, setShowAtt] = useState(false);
  const [showCand, setShowCand] = useState(true);
  const [note, setNote] = useState("");
  const load = () => api(`/exams/${id}`).then((d) => { setData(d); setErr(null); }).catch((e) => (e.status === 401 ? onUnauthorized() : setErr(e.message)));
  useEffect(() => { setData(null); setKind("original"); load(); }, [id]);
  if (err) return <p className="error">{err}</p>;
  if (!data) return <Loading text="Chargement de l'examen…" />;
  const ai = data.ai;
  const s = summarize({ probability: ai.probability, threshold: ai.threshold, stage: ai.stage });
  const done = () => { load(); onChanged(); };
  const addComment = async (e) => {
    e.preventDefault();
    if (!note.trim()) return;
    try { await api(`/exams/${id}/comments`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: note }) }); setNote(""); done(); }
    catch (x) { setErr(x.message); }
  };
  return (
    <div className="exam">
      <div className="exam-head">
        <h3>Examen du {dFr(data.exam_date)} · {data.eye}</h3>
        <StatusBadge e={data} />
      </div>
      <div className="exam-grid">
        <div className="film">
          <div className="tabs-l" role="tablist">
            {KINDS.map(([k, l]) => <button key={k} className={kind === k ? "active" : ""} onClick={() => setKind(k)}>{l}</button>)}
            <button className={kind === "zones" ? "active" : ""} onClick={() => setKind("zones")}>Lésions</button>
          </div>
          <div className="exam-img">
            {kind === "zones"
              ? <LesionsImage src={`/api/exams/${id}/image/original`} lesions={data.lesions} macula={data.insight.macula} showAtt={showAtt} showCand={showCand} />
              : <img key={kind} src={`/api/exams/${id}/image/${kind}`} alt={`Examen, vue ${kind}`} />}
          </div>
          {kind === "zones" && <div><LesionTable stats={data.insight.lesions} /><LesionsControls lesions={data.lesions} showAtt={showAtt} setShowAtt={setShowAtt} showCand={showCand} setShowCand={setShowCand} /></div>}
          {kind !== "zones" && <p className="muted small">« Image d'origine » : fichier envoyé, sans traitement. Les cartes montrent ce qui influence le modèle, pas une preuve de lésion.</p>}
        </div>
        <div>
          {data.ai_only && <p className="notice">Le patient a envoyé cette image et voit le résultat de l'IA. Il n'a pas demandé de vérification, mais vous pouvez donner votre avis.</p>}
          <AiResult ai={ai} s={s} status={data.status} />
          <ExamInsight x={data.insight} onZones={() => setKind("zones")} />
          <Warnings list={[...ai.quality.warnings, ...cautionsOf(ai)]} />
          {data.status !== "pending" && (
            <div className="final">
              <b>Résultat retenu par le médecin :</b> {data.final_detected ? "rétinopathie" : "pas de rétinopathie"}, degré {data.final_grade ?? "non précisé"}<br />
              <small>{data.status === "validated" ? "Validé" : "Corrigé"} par {data.reviewed_by} le {dtFr(data.reviewed_at)}</small>
            </div>
          )}
          <ReviewForm key={`${data.id}-${data.reviews.length}`} exam={data} onDone={done} />
        </div>
      </div>
      {data.status !== "pending" && <FollowupCard pid={data.patient.id} version={data.reviews.length} onChanged={onChanged} fail={(e) => (e.status === 401 ? onUnauthorized() : setErr(e.message))} />}
      <div className="exam-bottom">
        <div>
          <h3>Commentaires (visibles par le patient)</h3>
          {data.comments.length === 0 && <p className="muted small">Aucun commentaire.</p>}
          <ul className="thread">{data.comments.map((c) => <li key={c.id}><b>{c.doctor}</b> <small>{dtFr(c.created_at)}</small><p translate="no">{c.text}</p></li>)}</ul>
          <form onSubmit={addComment} className="comment-form">
            <textarea rows="2" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ajouter un commentaire…" aria-label="Nouveau commentaire" />
            <button className="secondary" disabled={!note.trim()}>Ajouter</button>
          </form>
        </div>
        <div>
          <h3>Historique des validations</h3>
          {data.reviews.length === 0 && <p className="muted small">Pas encore validé.</p>}
          <ul className="thread">
            {[...data.reviews].reverse().map((r) => (
              <li key={r.id}>
                <b>{r.doctor}</b> <small>{dtFr(r.created_at)}</small>
                <p>{r.action === "validate" ? "A validé le résultat de l'IA" : "A corrigé"} : {r.final_detected ? "rétinopathie" : "pas de rétinopathie"}, degré {r.final_grade ?? "non précisé"}{r.comment && <span translate="no">{` · « ${r.comment} »`}</span>}</p>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}

export default function DoctorSpace({ onUser, target, active }) {      // target : dossier ou examen demandé depuis l'assistant
  const [status, setStatus] = useState(null);
  const [error, setError] = useState(null);
  const load = () => api("/auth/status?space=doctor").then((s) => { setStatus(s); onUser(s.user && !s.user.must_change ? s.user : null); setError(null); })
    .catch((e) => setError(e.status === 404 ? "L'espace médecin nécessite la mise à jour de l'API (voir les instructions d'installation)." : "L'API ne répond pas. Lancez-la (uvicorn api.main:app --port 8000)."));
  useEffect(() => { if (active) load(); }, [active]);
  useProfile(load);
  const logout = async (expired) => { if (!expired) await api("/auth/logout?space=doctor", { method: "POST" }).catch(() => {}); load(); };
  if (error) return <p className="error doc-msg">{error}</p>;
  if (!status) return <Loading />;
  if (!status.user) return <AuthForm status={status} onDone={load} active={active} />;
  if (status.user.must_change) return <div className="gate"><div className="mini-form"><DoctorPassword forced onDone={load} onCancel={() => logout(false)} /></div></div>;
  return <Workspace key={status.user.id} user={status.user} target={target} onLogout={logout} />;
}
