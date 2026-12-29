import { useEffect, useState } from "react";
import { GRADES, pct, api } from "./shared.js";
import { NewPatientForm, NewExamForm, ExamDetail, StatusBadge, Evolution, ExamTable, CompareExams, finalOf, dFr } from "./Doctor.jsx";
import { FollowupCard, Followups } from "./Followup.jsx";
import { DoctorVisits } from "./Visits.jsx";
import { Icon, CountUp, Donut, Grade, EyeThumb } from "./ui.jsx";
import { Alerts, ClinicalCard, EXAMPLES, FOLLOW, Library, PriorityBadge, change } from "./Insight.jsx";
import Retina from "./Retina.jsx";
import { buildReport, downloadReport } from "./report.js";
import { ask, getLang, tr, wordLocale } from "./lang.js";

const SECTIONS = [["dashboard", "Tableau de bord"], ["patients", "Gestion des patients"], ["records", "Dossiers médicaux"],
  ["exams", "Examens"], ["alerts", "Alertes"], ["visits", "Rendez-vous"], ["followups", "Suivi des contrôles"], ["reports", "Comptes rendus"], ["library", "Bibliothèque"], ["archives", "Archives"]];

const matches = (q, ...values) => values.some((v) => (v || "").toLowerCase().includes(q.trim().toLowerCase()));
const byPriority = (a, b) => (b.priority?.score ?? 0) - (a.priority?.score ?? 0);
const waiting = (items) => items.filter((v) => v.coming && v.state === "asked").length;
const who = (x) => `${x.code}${x.name ? ` · ${x.name}` : ""}`;

function Head({ title, text, children }) {
  return <div className="phead"><div><h2>{title}</h2><p className="muted">{text}</p></div>{children}</div>;
}

// Liste d'examens commune au tableau de bord, à la validation et aux comptes rendus
function ExamList({ exams, selected, onOpen, action, empty }) {
  if (!exams.length) return <p className="empty-state">{empty}</p>;
  const ranked = exams.some((e) => e.priority);
  return (
    <div className="tablewrap">
      <table className="etable">
        <thead><tr><th>Patient</th><th>Date</th><th>Œil</th><th>Degré</th>{ranked && <th>Priorité</th>}<th>Statut</th><th /></tr></thead>
        <tbody>
          {exams.map((e) => {
            const f = finalOf(e);
            return (
              <tr key={e.id} className={selected === e.id ? "on" : ""} onClick={() => onOpen(e)}>
                <td><span className="with-eye"><EyeThumb id={e.id} />{who(e)}</span></td><td>{dFr(e.exam_date)}</td><td>{e.eye}</td>
                <td><Grade g={f.grade} discordant={!f.reviewed && e.ai_discordant} note={f.reviewed ? null : "IA"} /></td>
                {ranked && <td className="prio">{e.priority ? <><PriorityBadge p={e.priority} />{e.uncertainty === "élevée" && <small>Incertitude élevée</small>}</> : "–"}</td>}
                <td><StatusBadge e={e} /></td>
                <td><button className="link" onClick={(ev) => { ev.stopPropagation(); onOpen(e); }}>{action}</button></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// 1. Tableau de bord
function Dashboard({ user, patients, exams, overdue, alerts, asked, onExam, go }) {
  const pending = exams.filter((e) => e.status === "pending" && !e.ai_only);
  const reviewed = exams.filter((e) => e.status !== "pending").length, total = reviewed + pending.length;      // sans les images dont la vérification n'est pas demandée
  const rate = total ? Math.round((reviewed / total) * 100) : 0;
  const counts = GRADES.map((_, i) => exams.filter((e) => finalOf(e).grade === i).length);
  const max = Math.max(1, ...counts);
  const kpis = [["Patients suivis", patients.length, "patients"], ["Examens réalisés", exams.length, "exams"],
    ["En attente de validation", pending.length, "exams"], ["Alertes à traiter", alerts, "alerts", true], ["Rendez-vous à confirmer", asked, "visits", true], ["Contrôles en retard", overdue, "followups", true]];
  return (
    <>
      <header className="hero-band">
        <div>
          <p>{new Date().toLocaleDateString(wordLocale(), { weekday: "long", day: "numeric", month: "long", year: "numeric" })}</p>
          <h2>Bonjour {user.name}</h2>
          <p className="lead">{pending.length === 0 ? "Aucun examen n'attend votre avis." : pending.length === 1 ? "Un examen attend votre avis." : `${pending.length} examens attendent votre avis.`}</p>
          <div className="actions">
            <button className="light" onClick={() => go("exams")}>{pending.length ? "Commencer la relecture" : "Nouvel examen"}</button>
          </div>
        </div>
        <div className="eye"><Retina /></div>
      </header>
      <div className="kpis">{kpis.map(([label, n, to, hot]) => <button key={label} className={hot && n > 0 ? "hot" : ""} onClick={() => go(to)}><b><CountUp value={n} /></b><span>{label}</span></button>)}</div>
      <div className="dash">
        <div className="card">
          <h3>Répartition par degré</h3>
          <div className="columns">
            {GRADES.map((g, i) => <div key={g.name}><b>{counts[i]}</b><i style={{ height: `${(counts[i] / max) * 130 + 4}px`, background: g.color, animationDelay: `${i * 0.08}s` }} /><span>{i} · {i ? g.name : "Aucune"}</span></div>)}
          </div>
        </div>
        <div className="card center">
          <h3>Validation médicale</h3>
          <Donut value={rate} />
          <p className="muted small">{reviewed} examen(s) vérifié(s) sur {total}</p>
        </div>
      </div>
      <div className="card">
        <h3>{pending.length ? "À relire en priorité" : "Derniers examens"}</h3>
        <ExamList exams={pending.length ? [...pending].sort(byPriority).slice(0, 5) : exams.slice(0, 5)} onOpen={onExam} action={pending.length ? "Examiner" : "Ouvrir"} empty="Aucun examen pour le moment." />
      </div>
    </>
  );
}

// 2. Gestion des patients
function Patients({ patients, onOpen, onCreated }) {
  const [q, setQ] = useState("");
  const [adding, setAdding] = useState(false);
  const [found, setFound] = useState(null);      // réponse de la recherche en langage naturel
  const [err, setErr] = useState(null);
  const search = async (text) => {
    if (!text.trim()) return;
    setErr(null);
    try { setFound(await api(`/search?q=${encodeURIComponent(text)}`)); } catch (e) { setFound(null); setErr(e.message); }
  };
  const list = patients.filter((p) => matches(q, p.code, p.name));
  return (
    <>
      <Head title="Gestion des patients" text="Vos patients : ceux que vous avez ajoutés et ceux qui vous ont choisi. Les autres médecins ne les voient pas."><button className="primary auto" onClick={() => setAdding(true)}>Ajouter un patient</button></Head>
      {adding && <NewPatientForm onCancel={() => setAdding(false)} onCreated={(p) => { setAdding(false); onCreated(p); }} />}
      <form className="ask" onSubmit={(e) => { e.preventDefault(); search(q); }}>
        <input placeholder="Un nom, ou une demande : patients avec aggravation et sans rendez-vous" aria-label="Rechercher un patient" value={q} onChange={(e) => { setQ(e.target.value); setFound(null); setErr(null); }} />
        <button className="secondary auto" disabled={!q.trim()}>Chercher dans les dossiers</button>
      </form>
      {!q && <div className="chips-q">{EXAMPLES.map((x) => <button key={x} onClick={() => { setQ(tr(x)); search(tr(x)); }}>{x}</button>)}</div>}
      {err && <p className="notice" role="status">{err}</p>}
      {found ? <Found r={found} onOpen={onOpen} /> : <>
      {list.length === 0 ? <p className="empty-state">{patients.length ? "Aucun patient ne correspond." : "Aucun patient. Ajoutez le premier."}</p> : (
        <div className="tablewrap">
          <table className="etable">
            <thead><tr><th>Patient</th><th>Naissance</th><th>Diabète</th><th>Examens</th><th>Dernier examen</th><th /></tr></thead>
            <tbody>
              {list.map((p) => (
                <tr key={p.id} onClick={() => onOpen(p.id)}>
                  <td><span className="with-eye"><EyeThumb id={p.last?.id} />{who(p)}</span></td><td data-l="Naissance">{p.birth_year || "–"}</td><td data-l="Diabète">{p.diabetes || "–"}</td>
                  <td data-l="Examens">{p.exams_count}{p.pending > 0 ? ` (${p.pending} à valider)` : ""}</td><td data-l="Dernier">{p.last ? dFr(p.last.exam_date) : "–"}</td>
                  <td><button className="link" onClick={(ev) => { ev.stopPropagation(); onOpen(p.id); }}>Ouvrir le dossier</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}</>}
    </>
  );
}

// Résultat d'une recherche en langage naturel : les critères compris sont toujours affichés
function Found({ r, onOpen }) {
  return (
    <>
      <p className="understood">{r.rows.length} dossier(s). Critères compris : {r.filters.map((x) => <b key={x}>{x}</b>)}</p>
      {!r.rows.length ? <p className="empty-state">Aucun patient ne remplit tous ces critères.</p> : (
        <div className="tablewrap">
          <table className="etable">
            <thead><tr><th>Patient</th><th>Degré</th><th>Évolution</th><th>HbA1c</th><th>Contrôle</th><th /></tr></thead>
            <tbody>{r.rows.map((x) => (
              <tr key={x.patient_id} onClick={() => onOpen(x.patient_id)}>
                <td>{who(x)}</td><td><Grade g={x.grade} note={x.unreviewed ? "à valider" : null} /></td><td data-l="Évolution">{x.change == null ? "–" : change(x.change)}</td>
                <td data-l="HbA1c">{x.hba1c == null ? "–" : `${getLang() === "fr" ? String(x.hba1c).replace(".", ",") : x.hba1c} %`}</td><td data-l="Contrôle">{FOLLOW[x.state] || "–"}{x.due ? <small>{dFr(x.due)}</small> : ""}</td>
                <td><button className="link" onClick={(e) => { e.stopPropagation(); onOpen(x.patient_id); }}>Ouvrir le dossier</button></td>
              </tr>))}</tbody>
          </table>
        </div>
      )}
    </>
  );
}

// Accès du patient à son espace personnel
function PatientAccess({ pid, fail }) {
  const [access, setAccess] = useState(null);
  const [password, setPassword] = useState(null);
  useEffect(() => { api(`/patients/${pid}/access`).then(setAccess).catch(fail); }, [pid]);
  const create = async () => {
    if (access.username && !ask("Réinitialiser le mot de passe de ce patient ?")) return;
    try { const r = await api(`/patients/${pid}/access`, { method: "POST" }); setAccess({ username: r.username }); setPassword(r.password); } catch (e) { fail(e); }
  };
  const remove = async () => {
    if (!ask("Retirer l'accès de ce patient à son espace ?")) return;
    try { await api(`/patients/${pid}/access`, { method: "DELETE" }); setAccess({ username: null }); setPassword(null); } catch (e) { fail(e); }
  };
  if (!access) return null;
  return (
    <div className="access">
      <b>Espace patient</b>
      <span>{access.username ? `Accès actif. Identifiant : ${access.username}` : "Aucun accès créé."}</span>
      <button className="secondary auto" onClick={create}>{access.username ? "Réinitialiser le mot de passe" : "Créer l'accès"}</button>
      {access.username && <button className="link danger" onClick={remove}>Retirer l'accès</button>}
      {password && <p>Mot de passe provisoire : <code>{password}</code>. Notez-le et remettez-le au patient : il ne sera plus affiché.</p>}
    </div>
  );
}

// 3. Dossiers médicaux
function Records({ patients, patientId, setPatientId, version, onExam, onNewExam, onArchived, refresh, fail }) {
  const [detail, setDetail] = useState(null);
  const [edit, setEdit] = useState(false);
  useEffect(() => {
    setDetail(null); setEdit(false);
    let live = true;
    if (patientId) api(`/patients/${patientId}`).then((d) => live && setDetail(d)).catch(fail);
    return () => { live = false; };
  }, [patientId, version]);
  const p = detail?.patient, exams = detail?.exams || [];
  const archive = async () => {
    if (!ask(`Archiver le dossier ${p.code} et ses ${exams.length} examen(s) ? Rien n'est effacé, mais le patient ne pourra plus se connecter tant que le dossier est archivé.`)) return;
    try { await api(`/patients/${p.id}/archive`, { method: "POST" }); onArchived(); } catch (e) { fail(e); }
  };
  return (
    <>
      <Head title="Dossiers médicaux" text="Consulter les informations et les historiques." />
      <label className="pick">Patient
        <select value={patientId || ""} onChange={(e) => setPatientId(Number(e.target.value) || null)}>
          <option value="">Choisir un patient</option>
          {patients.map((x) => <option key={x.id} value={x.id}>{who(x)}</option>)}
        </select>
      </label>
      {p && (
        <>
          <Head title={who(p)} text={`Dossier créé le ${dFr(p.created_at)}`}><div className="person-acts"><button className="act" onClick={() => setEdit(!edit)}><Icon name="edit" />Modifier</button><button className="act" onClick={archive}>Archiver le dossier</button></div></Head>
          {edit && <NewPatientForm key={`e${p.id}`} patient={p} onCancel={() => setEdit(false)} onCreated={() => { setEdit(false); refresh(); }} />}
          <dl className="infos">
            {[["Année de naissance", p.birth_year || "–"], ["Diabète", p.diabetes || "Non précisé"], ["Diabétique depuis", p.diabetes_since || "–"], ["Examens", exams.length],
              ["Dernier score IA", exams.length ? pct(exams[exams.length - 1].ai_probability) : "–"]].map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
          </dl>
          {exams.length > 0 && <FollowupCard key={`f${p.id}`} pid={p.id} version={version} onChanged={refresh} fail={fail} />}
          <PatientAccess key={p.id} pid={p.id} fail={fail} />
          <div className="sec-row"><h3 className="sec">Historique et évolution</h3><button className="secondary auto" onClick={() => onNewExam(p.id)}>Ajouter un examen</button></div>
          {exams.length === 0 ? <p className="empty-state">Aucun examen dans ce dossier.</p> : (
            <>
              <Evolution exams={exams} />
              <ExamTable exams={exams} onOpen={(id) => onExam({ id, patient_id: p.id })} />
              {exams.length >= 2 && (<><h3 className="sec">Comparer deux dates</h3><CompareExams key={`${p.id}-${exams.length}`} exams={exams} /></>)}
            </>
          )}
          <h3 className="sec">Données cliniques</h3>
          <ClinicalCard key={`c${p.id}`} pid={p.id} version={version} fail={fail} />
        </>
      )}
    </>
  );
}

// 4. Examens et validation
function Validation({ patients, exams, examId, setExamId, patientId, setPatientId, refresh, expired, fail }) {
  const [filter, setFilter] = useState("pending");
  const list = exams.filter((e) => filter === "all" || (filter === "ai" ? e.ai_only : filter === "pending" ? e.status === "pending" && !e.ai_only : e.status !== "pending"));
  if (filter === "pending") list.sort(byPriority);
  const patient = patients.find((p) => p.id === patientId);
  const archive = async () => {
    if (!ask("Archiver cet examen ? Il quitte le dossier, mais reste disponible dans les archives.")) return;
    try { await api(`/exams/${examId}/archive`, { method: "POST" }); setExamId(null); refresh(); } catch (e) { fail(e); }
  };
  return (
    <>
      <Head title="Examens et validation" text="Examiner les images et valider les résultats de l'IA." />
      <label className="pick">Nouvel examen pour
        <select value={patientId || ""} onChange={(e) => setPatientId(Number(e.target.value) || null)}>
          <option value="">Choisir un patient</option>
          {patients.map((x) => <option key={x.id} value={x.id}>{who(x)}</option>)}
        </select>
      </label>
      {patient && <NewExamForm key={patient.id} patient={patient} onCreated={(ex) => { refresh(); setExamId(ex.id); }} />}
      <div className="tabs-l">
        {[["pending", "À valider"], ["done", "Validés ou corrigés"], ["ai", "IA seule"], ["all", "Tous"]].map(([k, l]) => <button key={k} className={filter === k ? "active" : ""} onClick={() => setFilter(k)}>{l}</button>)}
      </div>
      {filter === "pending" && list.length > 0 && <p className="muted small">Classés par priorité : degré estimé, macula, incertitude, aggravation, HbA1c et attente. Cet ordre est une aide, il n'a pas été validé cliniquement.</p>}
      <ExamList exams={list} selected={examId} onOpen={(e) => setExamId(e.id)} action="Examiner" empty="Aucun examen dans cette liste." />
      {examId && (
        <>
          <div className="sec-row"><h3 className="sec">{(() => { const e = exams.find((x) => x.id === examId); return e ? who(e) : "Examen sélectionné"; })()}</h3><button className="link" onClick={archive}>Archiver l'examen</button></div>
          <ExamDetail key={examId} id={examId} onChanged={refresh} onUnauthorized={expired} />
        </>
      )}
    </>
  );
}

// 5. Comptes rendus
function Reports({ exams, me, fail }) {
  const [q, setQ] = useState("");
  const [report, setReport] = useState(null);   // { id, html, name }
  const [busy, setBusy] = useState(false);
  const done = exams.filter((e) => e.status !== "pending" && matches(q, e.code, e.name));
  const open = async (x, sign = false) => {      // sign : ajoute la signature du médecin à un compte rendu qu'il a déjà vérifié
    setBusy(true); if (!sign) setReport(null);
    try {
      const e = await (sign ? api(`/exams/${x.id}/sign`, { method: "POST" }) : api(`/exams/${x.id}`));
      setReport({ id: e.id, mine: e.reviewed_by_id === me, signed: !!e.signature, html: await buildReport({ ...e, followup: (await api(`/patients/${e.patient.id}/followup`)).followup }), name: `compte-rendu_${e.patient.code.replace(/[^A-Za-z0-9_-]+/g, "-")}_${e.exam_date}.html` });
    } catch (err) { fail(err); } finally { setBusy(false); }
  };
  const print = () => { const w = document.getElementById("report-frame").contentWindow; w.focus(); w.print(); };
  return (
    <>
      <Head title="Comptes rendus" text="Consulter, télécharger et imprimer les rapports des examens validés ou corrigés." />
      <input className="search" placeholder="Rechercher par identifiant ou nom" aria-label="Rechercher un compte rendu" value={q} onChange={(e) => setQ(e.target.value)} />
      <ExamList exams={done} selected={report?.id} onOpen={(x) => open(x)} action="Consulter" empty="Aucun compte rendu. Validez d'abord un examen." />
      {busy && <p className="muted">Préparation du compte rendu…</p>}
      {report && (
        <>
          <div className="actions">
            <button className="primary auto" onClick={print}>Imprimer ou enregistrer en PDF</button>
            <button className="secondary auto" onClick={() => downloadReport(report.html, report.name)}>Télécharger (HTML)</button>
            {report.mine && <button className="secondary auto" disabled={busy} onClick={() => open(report, true)}>{report.signed ? "Mettre à jour ma signature" : "Ajouter ma signature"}</button>}
            <button className="link" onClick={() => setReport(null)}>Fermer</button>
          </div>
          <iframe id="report-frame" className="report-frame" title="Aperçu du compte rendu" srcDoc={report.html} />
        </>
      )}
    </>
  );
}

// 6. Archives : dossiers et examens retirés des listes, jamais supprimés
function Archives({ fail }) {
  const [d, setD] = useState(null);
  const load = () => api("/archives").then(setD).catch(fail);
  useEffect(() => { load(); }, []);
  const restore = async (kind, id) => { try { await api(`/${kind}/${id}/restore`, { method: "POST" }); load(); } catch (e) { fail(e); } };
  const table = (kind, rows, head, cells) => (
    <div className="tablewrap">
      <table className="etable flat">
        <thead><tr><th>Patient</th><th>{head}</th><th>Archivé le</th><th /></tr></thead>
        <tbody>{rows.map((x) => <tr key={x.id}><td>{who(x)}</td><td>{cells(x)}</td><td>{dFr(x.archived_at)}<small>par {x.archived_by}</small></td><td><button className="link" onClick={() => restore(kind, x.id)}>Restaurer</button></td></tr>)}</tbody>
      </table>
    </div>
  );
  return (
    <>
      <Head title="Archives" text="Les dossiers et examens archivés sont conservés avec leurs images. Restaurez-les pour les consulter." />
      {d && !d.patients.length && !d.exams.length && <p className="empty-state">Aucune archive.</p>}
      {d?.patients.length > 0 && <><h3 className="sec">Dossiers</h3>{table("patients", d.patients, "Examens", (x) => x.exams_count)}</>}
      {d?.exams.length > 0 && <><h3 className="sec">Examens</h3>{table("exams", d.exams, "Examen", (x) => `${dFr(x.exam_date)}, ${x.eye}`)}</>}
    </>
  );
}

export default function Workspace({ user, target, onLogout }) {
  const [section, setSection] = useState("dashboard");
  const [patients, setPatients] = useState([]);
  const [exams, setExams] = useState([]);
  const [patientId, setPatientId] = useState(null);
  const [examId, setExamId] = useState(null);
  const [version, setVersion] = useState(0);
  const [overdue, setOverdue] = useState(0);   // contrôles en retard
  const [alerts, setAlerts] = useState([]);
  const [asked, setAsked] = useState(0);       // demandes de rendez-vous à confirmer
  const [err, setErr] = useState(null);
  const fail = (e) => (e.status === 401 ? onLogout(true) : setErr(e.status === 405 || e.status === 404 ? `${e.message} : vérifiez que l'API a été relancée.` : e.message));
  const loadLists = () => Promise.all([api("/patients"), api("/exams"), api("/followups"), api("/alerts"), api("/appointments")])
    .then(([p, x, f, a, v]) => { setAsked(waiting(v.items)); setPatients(p); setExams(x); setAlerts(a); setOverdue(f.filter((y) => y.state === "overdue").length); setErr(null); }).catch(fail);
  const refresh = () => { setVersion((v) => v + 1); loadLists(); };
  useEffect(refresh, [section]);
  const openRecord = (id) => { setPatientId(id); setSection("records"); };
  const openExam = (e) => { setExamId(e.id); setPatientId(e.patient_id); setSection("exams"); };
  useEffect(() => { if (target?.exam) { openExam({ id: target.exam, patient_id: target.id }); refresh(); } else if (target) openRecord(target.id); }, [target]);
  const pending = exams.filter((e) => e.status === "pending" && !e.ai_only).length;
  return (
    <div className="clinic">
      <aside className="plist">
        <nav className="sidenav" aria-label="Espace médecin" style={{ "--i": SECTIONS.findIndex(([k]) => k === section) }}>
          {SECTIONS.map(([k, label]) => (
            <button key={k} className={section === k ? "on" : ""} aria-current={section === k ? "page" : undefined} onClick={() => setSection(k)}>
              <Icon name={k} /><span>{label}</span>{k === "exams" && pending > 0 && <i>{pending}</i>}{k === "followups" && overdue > 0 && <i title="Contrôles en retard">{overdue}</i>}{k === "visits" && asked > 0 && <i title="Demandes à confirmer">{asked}</i>}{k === "alerts" && alerts.length > 0 && <i className="hot">{alerts.length}</i>}
            </button>
          ))}
        </nav>
      </aside>
      <section className="pmain" key={section}>
        {err && <p className="error" role="alert">{err}</p>}
        {section === "dashboard" && <Dashboard user={user} patients={patients} exams={exams} overdue={overdue} alerts={alerts.length} asked={asked} onExam={openExam} go={setSection} />}
        {section === "patients" && <Patients patients={patients} onOpen={openRecord} onCreated={(p) => { refresh(); openRecord(p.id); }} />}
        {section === "records" && <Records patients={patients} patientId={patientId} setPatientId={setPatientId} version={version} onExam={openExam} refresh={loadLists} fail={fail}
          onNewExam={(id) => { setPatientId(id); setExamId(null); setSection("exams"); }} onArchived={() => { setPatientId(null); setExamId(null); refresh(); }} />}
        {section === "exams" && <Validation patients={patients} exams={exams} examId={examId} setExamId={setExamId} patientId={patientId} setPatientId={setPatientId}
          refresh={refresh} expired={() => onLogout(true)} fail={fail} />}
        {section === "alerts" && <Alerts list={alerts} onChange={setAlerts} onExam={openExam} onRecord={openRecord} fail={fail} />}
        {section === "archives" && <Archives fail={fail} />}
        {section === "library" && <Library fail={fail} />}
        {section === "followups" && <Followups onOpen={openRecord} fail={fail} />}
        {section === "visits" && <DoctorVisits onOpen={openRecord} onChange={(items) => setAsked(waiting(items))} fail={fail} />}
        {section === "reports" && <Reports exams={exams} me={user.id} fail={fail} />}
      </section>
    </div>
  );
}
