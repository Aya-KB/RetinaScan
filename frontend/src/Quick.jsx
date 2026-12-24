import { useEffect, useRef, useState } from "react";
import { GRADES, REVIEW, pct, summarize, cautionsOf, triageOf, gradeText, adviceFor, api } from "./shared.js";
import { LesionsImage, LesionsControls } from "./Lesions.jsx";
import { Warnings } from "./Doctor.jsx";

const VIEWS = [
  { id: "original", label: "Image" },
  { id: "gradcam", label: "Grad-CAM" },
  { id: "occlusion", label: "Occlusion" },
  { id: "pair", label: "Côte à côte" },
  { id: "slider", label: "Curseur" },
  { id: "lesions", label: "Lésions" },
];



function exportCsv(items, customThr) {
  const head = ["identifiant", "oeil", "fichier", "date", "score", "seuil", "detection", "degre", "fiabilite_stade", "priorite",
    "p_stade0", "p_stade1", "p_stade2", "p_stade3", "p_stade4", "nettete", "luminosite", "notes"];
  const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const rows = items.map((it) => {
    const a = summarize(it.res, customThr);
    const cells = [it.patient.id, it.patient.eye, it.label, it.date, it.res.probability.toFixed(4), a.thr.toFixed(2),
      a.detected ? "oui" : "non", a.probs ? (a.discordant ? "non determine" : a.idx) : "", a.conf || "", triageOf(a).triage,
      ...(a.probs ? a.probs.map((p) => p.toFixed(3)) : ["", "", "", "", ""]),
      it.res.quality.sharpness, it.res.quality.brightness, it.notes || ""];
    return cells.map(q).join(";");
  });
  const blob = new Blob(["\ufeff" + [head.join(";"), ...rows].join("\r\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url; link.download = "analyses_retinopathie.csv"; link.click();
  URL.revokeObjectURL(url);
}

function Probability({ value, threshold }) {
  return (
    <div className="prob" aria-label={`Score de détection : ${pct(value)}`}>
      <div className="prob-track">
        <div className="prob-fill" style={{ width: `${value * 100}%` }} />
        <div className="prob-mark" style={{ left: `${threshold * 100}%` }} title="Seuil de décision" />
      </div>
      <div className="prob-legend"><span>0 %</span><span>seuil {(threshold * 100).toFixed(0)} %</span><span>100 %</span></div>
    </div>
  );
}

function SeverityScale({ idx }) {
  return (
    <ol className="scale" aria-label="Échelle de gravité de 0 à 4">
      {GRADES.map((g, i) => (
        <li key={g.name} className={i === idx ? "on" : ""} style={{ "--c": g.color }}>
          <b>{i}</b><span>{g.name}</span>
        </li>
      ))}
    </ol>
  );
}

function Conclusion({ a, modified }) {
  const t = triageOf(a);
  return (
    <div className="conclusion" style={{ "--c": t.color }}>
      <div className="concl-head">
        <p className="kicker">Conclusion de l'analyse</p>
        <span className="badge" style={{ background: t.color }}>Priorité : {t.triage}</span>
      </div>
      <p className="verdict">{a.detected ? "Signes de rétinopathie détectés" : "Pas de rétinopathie détectée"}</p>
      {a.probs && (
        <p className="grade">
          {a.discordant ? "Degré non déterminé" : <>Degré <b>{a.idx}</b> / 4 · {GRADES[a.idx].name}</>}
        </p>
      )}
      {a.probs && !a.discordant && <SeverityScale idx={a.idx} />}
      {a.discordant && (
        <p className="discord">
          Attention : les deux modèles ne concordent pas (détection « {a.detected ? "malade" : "sain"} », stade estimé « {GRADES[a.idx].name} »).
        </p>
      )}
      {modified && <p className="discord">Seuil de décision modifié (mode expert) : ce réglage n'a pas été validé.</p>}
      <p className="advice">{adviceFor(a)}</p>
      <p className="muted small">Orientation indicative, à confirmer par un ophtalmologue.</p>
    </div>
  );
}

function StageBars({ res, a }) {
  return (
    <div className="stages">
      <h3>Probabilité par stade</h3>
      {res.stage.probs.map((s, i) => (
        <div className={`stage-row ${i === a.idx ? "top" : ""}`} key={s.label}>
          <span>{s.label}</span>
          <div className="bar"><i style={{ width: `${s.p * 100}%`, background: GRADES[i].color }} /></div>
          <b>{(s.p * 100).toFixed(0)} %</b>
        </div>
      ))}
      <p className="muted small">
        Fiabilité du stade : <b>{a.conf}</b> ({pct(a.top, 0)} pour le stade en tête). Seuils indicatifs : 70 % et plus = élevée, 50 à 70 % = moyenne.
      </p>
    </div>
  );
}

function ThresholdPanel({ res, customThr, setCustomThr, info }) {
  const val = customThr ?? res.threshold;
  const rows = info ? [["Seuil de validation", info.validation], ["Seuil standard 0,50", info.standard]].filter((r) => r[1]) : [];
  return (
    <details className="expert">
      <summary>Mode expert : seuil de décision</summary>
      <div className="expert-body">
        <label>Seuil : <b>{val.toFixed(2)}</b>
          <input type="range" min="0.05" max="0.99" step="0.01" value={val} onChange={(e) => setCustomThr(Number(e.target.value))} />
        </label>
        <div className="presets">
          <button className="link" onClick={() => setCustomThr(null)}>seuil de validation ({res.threshold.toFixed(2)})</button>
          <button className="link" onClick={() => setCustomThr(0.5)}>seuil 0,50</button>
        </div>
        {rows.length > 0 && (
          <table className="ttable">
            <thead><tr><th>Réglage</th><th>Seuil</th><th>Sensibilité</th><th>Spécificité</th></tr></thead>
            <tbody>
              {rows.map(([name, r]) => (
                <tr key={name}><td>{name}</td><td>{Number(r.threshold).toFixed(2)}</td><td>{pct(r.sensitivity)}</td><td>{pct(r.specificity)}</td></tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="muted small">
          Résultats mesurés sur le jeu de test pour les deux réglages de référence. Abaisser le seuil détecte plus de malades mais peut multiplier les fausses alertes ;
          tout autre réglage n'a pas été évalué. Le réglage s'applique à toute la session.
        </p>
      </div>
    </details>
  );
}

function Viewer({ res, view, setView, lesions, lesLoading, lesError }) {
  const [showAtt, setShowAtt] = useState(true);
  const [showCand, setShowCand] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [pos, setPos] = useState(50);
  const [method, setMethod] = useState("gradcam");
  const [bright, setBright] = useState(100);
  const [contrast, setContrast] = useState(100);
  const im = res ? res.images : null;
  const w = { width: `${zoom * 100}%`, maxWidth: "none", filter: `brightness(${bright}%) contrast(${contrast}%)` };
  const reset = () => { setZoom(1); setBright(100); setContrast(100); };
  return (
    <section className="viewer" aria-label="Explication visuelle">
      <div className="viewer-bar">
        <h2>Où le modèle regarde</h2>
        <div className="tabs" role="tablist">
          {VIEWS.map((v) => (
            <button key={v.id} role="tab" aria-selected={view === v.id} className={view === v.id ? "active" : ""}
              disabled={!res} onClick={() => setView(v.id)}>{v.label}</button>
          ))}
        </div>
      </div>

      <div className="screen">
        {!res && <p className="empty">Les cartes d'explication apparaîtront ici après l'analyse.</p>}
        {res && view === "pair" && (
          <div className="pair" style={w}>
            <figure><img src={im.gradcam} alt="Grad-CAM" /><figcaption>Grad-CAM</figcaption></figure>
            <figure><img src={im.occlusion} alt="Occlusion" /><figcaption>Occlusion</figcaption></figure>
          </div>
        )}
        {res && view === "slider" && (
          <div className="slider-box" style={w}>
            <img src={im.original} alt="Image originale" />
            <img className="over" src={im[method]} alt="Carte d'influence" style={{ clipPath: `inset(0 ${100 - pos}% 0 0)` }} />
            <span className="handle" style={{ left: `${pos}%` }} />
          </div>
        )}
        {res && view === "lesions" && (
          lesLoading ? <p className="empty">Localisation en cours…</p>
          : lesError ? <p className="empty">{lesError}</p>
          : lesions ? <LesionsImage src={im.original} lesions={lesions} showAtt={showAtt} showCand={showCand} style={w} />
          : <p className="empty">Ouvrez cet onglet après l'analyse pour lancer la localisation.</p>
        )}
        {res && !["pair", "slider", "lesions"].includes(view) && <img src={im[view]} alt={`Vue ${view}`} style={w} />}
      </div>

      {res && (
        <div className="tools">
          <label>Zoom
            <input type="range" min="1" max="3" step="0.25" value={zoom} onChange={(e) => setZoom(Number(e.target.value))} />
          </label>
          <label>Luminosité
            <input type="range" min="50" max="200" value={bright} onChange={(e) => setBright(Number(e.target.value))} />
          </label>
          <label>Contraste
            <input type="range" min="50" max="200" value={contrast} onChange={(e) => setContrast(Number(e.target.value))} />
          </label>
          {view === "slider" && (
            <>
              <label>Avant / après
                <input type="range" min="0" max="100" value={pos} onChange={(e) => setPos(Number(e.target.value))} />
              </label>
              <label>Méthode
                <select value={method} onChange={(e) => setMethod(e.target.value)}>
                  <option value="gradcam">Grad-CAM</option>
                  <option value="occlusion">Occlusion</option>
                </select>
              </label>
            </>
          )}
          <button className="link" onClick={reset}>réinitialiser</button>
        </div>
      )}

      {res && view === "lesions" && lesions && (
        <LesionsControls lesions={lesions} showAtt={showAtt} setShowAtt={setShowAtt} showCand={showCand} setShowCand={setShowCand} />
      )}

      {res && view !== "lesions" && (
        <div className="viewer-foot">
          <div className="legend"><span>influence faible</span><i /><span>influence forte</span></div>
          <p>
            Accord entre les deux méthodes :{" "}
            {res.agreement.pearson === null
              ? "non calculable (une des cartes est uniforme, l'explication est peu informative). "
              : `corrélation ${res.agreement.pearson.toFixed(2)}, recouvrement des zones les plus chaudes ${pct(res.agreement.iou_top20, 0)}. `}
            Un accord entre méthodes ne prouve pas que l'explication est juste : ces cartes montrent ce qui influence le modèle, pas une preuve clinique. Vérifiez toujours les lésions sur l'image.
          </p>
        </div>
      )}
    </section>
  );
}

function History({ items, customThr, sort, setSort, sel, toggleSel, onOpen, onClear, onExport, onCompare }) {
  if (!items.length) return null;
  const rated = items.map((it) => { const a = summarize(it.res, customThr); return { it, a, t: triageOf(a) }; });
  const list = sort ? [...rated].sort((x, y) => y.t.rank - x.t.rank) : rated;
  const chips = [...GRADES, REVIEW].filter((g) => rated.some((r) => r.t.triage === g.triage));
  return (
    <div className="history">
      <div className="history-head"><h3>Analyses de la session ({items.length})</h3><button className="link" onClick={onClear}>effacer</button></div>
      <div className="chips" aria-label="Synthèse par priorité">
        {chips.map((g) => (
          <span key={g.triage} className="chip" style={{ borderColor: g.color, color: g.color }}>
            {g.triage} <b>{rated.filter((r) => r.t.triage === g.triage).length}</b>
          </span>
        ))}
      </div>
      <div className="history-tools">
        <label className="check"><input type="checkbox" checked={sort} onChange={(e) => setSort(e.target.checked)} /> trier par priorité</label>
        <button className="link" onClick={onExport}>exporter en CSV</button>
        {sel.length === 2 && <button className="link strong" onClick={onCompare}>comparer les 2 sélectionnées</button>}
      </div>
      <ul>
        {list.map(({ it, a, t }) => (
          <li key={it.id}>
            <input type="checkbox" aria-label="Sélectionner pour comparer" checked={sel.includes(it.id)} onChange={() => toggleSel(it.id)} />
            <button onClick={() => onOpen(it)} title="Rouvrir cette analyse">
              <img src={it.res.images.original} alt="" />
              <span>
                <b>{it.patient.id || it.label}</b> · {it.patient.eye}<br />
                <small>{it.date} · {a.probs ? (a.discordant ? "degré incertain" : `degré ${a.idx}`) : a.detected ? "malade" : "sain"}</small>
              </span>
              <em style={{ color: t.color, borderColor: t.color }}>{t.triage}</em>
            </button>
          </li>
        ))}
      </ul>
      <p className="muted small">Ces données restent dans la page : elles disparaissent au rechargement. Le CSV contient des données de santé : conservez-le avec précaution.</p>
    </div>
  );
}

function Compare({ items, customThr, onClose }) {
  const [x, y] = [...items].sort((p, q) => p.id - q.id);        // x = la plus ancienne, y = la plus récente
  const ax = summarize(x.res, customThr), ay = summarize(y.res, customThr);
  const diff = ax.probs && ay.probs && !ax.discordant && !ay.discordant ? ay.idx - ax.idx : null;
  return (
    <div className="modal" role="dialog" aria-modal="true" aria-label="Comparaison de deux analyses">
      <div className="modal-card">
        <div className="modal-head"><h2>Comparaison de deux analyses</h2><button className="link" onClick={onClose}>fermer</button></div>
        <div className="cmp">
          {[x, y].map((it, k) => {
            const a = k === 0 ? ax : ay, t = triageOf(a);
            return (
              <div className="cmp-col" key={it.id} style={{ "--c": t.color }}>
                <h3>{it.patient.id || it.label} · {it.patient.eye}</h3>
                <p className="muted small">{it.date}{k === 0 ? " (plus ancienne)" : " (plus récente)"}</p>
                <img src={it.res.images.original} alt="" />
                <p className="verdict">{a.detected ? "Signes de rétinopathie" : "Pas de rétinopathie"}</p>
                <p>Degré : {gradeText(a)}</p>
                <p className="muted">Score {pct(it.res.probability)} · priorité <b>{t.triage}</b></p>
                {it.notes && <p className="note">{it.notes}</p>}
              </div>
            );
          })}
        </div>
        <p className="muted small">
          {diff === null ? "Écart de degré non calculable (degré non disponible ou incertain). " : `Écart de degré entre l'analyse la plus récente et la plus ancienne : ${diff > 0 ? "+" : ""}${diff}. `}
          Comparaison indicative : elle n'a de sens que pour des images de qualité comparable, et ne remplace pas un suivi clinique.
        </p>
      </div>
    </div>
  );
}

function Report({ res, a, patient, date, elapsed, notes, modified }) {
  return (
    <section className="print-only report">
      <h1>Compte rendu d'analyse : dépistage de la rétinopathie diabétique</h1>
      <p className="muted">Prototype de recherche, non destiné à un usage clinique · {date}</p>
      <table className="rtable">
        <tbody>
          <tr><th>Identifiant patient</th><td>{patient.id || "non renseigné"}</td><th>Œil</th><td>{patient.eye}</td></tr>
          <tr><th>Détection</th><td>{a.detected ? "Signes de rétinopathie" : "Pas de rétinopathie"} (score {pct(res.probability)})</td><th>Seuil</th><td>{pct(a.thr, 0)}{modified ? " (modifié, non validé)" : ""}</td></tr>
          <tr><th>Degré estimé</th><td colSpan="3">{gradeText(a)}{a.conf && !a.discordant ? ` (fiabilité ${a.conf})` : ""}</td></tr>
          <tr><th>Priorité (aide au tri)</th><td colSpan="3">{triageOf(a).triage}</td></tr>
          <tr><th>Qualité d'image</th><td colSpan="3">Netteté {res.quality.sharpness} · luminosité {res.quality.brightness}{res.quality.warnings.length ? " · " + res.quality.warnings.join(" ") : ""}</td></tr>
          {cautionsOf(res).length > 0 && <tr><th>Prudence</th><td colSpan="3">{cautionsOf(res).join(" ")}</td></tr>}
        </tbody>
      </table>
      <p><b>Orientation indicative :</b> {adviceFor(a)} À confirmer par un ophtalmologue.</p>
      {res.stage && (
        <table className="rtable">
          <thead><tr>{res.stage.probs.map((s) => <th key={s.label}>{s.label}</th>)}</tr></thead>
          <tbody><tr>{res.stage.probs.map((s) => <td key={s.label}>{(s.p * 100).toFixed(0)} %</td>)}</tr></tbody>
        </table>
      )}
      {notes && <p><b>Notes du clinicien :</b> {notes}</p>}
      <div className="rimgs">
        <figure><img src={res.images.original} alt="" /><figcaption>Image analysée</figcaption></figure>
        <figure><img src={res.images.gradcam} alt="" /><figcaption>Grad-CAM</figcaption></figure>
        <figure><img src={res.images.occlusion} alt="" /><figcaption>Occlusion</figcaption></figure>
      </div>
      <p className="muted small">
        Les cartes montrent ce qui influence le modèle, pas une preuve clinique. Analyse réalisée en {elapsed != null ? elapsed.toFixed(1) : "–"} s.
        Ce document ne remplace pas l'avis d'un professionnel de santé.
      </p>
    </section>
  );
}

export default function Quick({ onContext }) {
  const [files, setFiles] = useState([]);
  const [preview, setPreview] = useState(null);
  const [res, setRes] = useState(null);
  const [currentId, setCurrentId] = useState(null);
  const [notes, setNotes] = useState("");
  const [view, setView] = useState("gradcam");
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState(null);
  const [error, setError] = useState(null);
  const [drag, setDrag] = useState(false);
  const [server, setServer] = useState(null);
  const [thrInfo, setThrInfo] = useState(null);
  const [customThr, setCustomThr] = useState(null);
  const [patient, setPatient] = useState({ id: "", eye: "Non précisé" });
  const [history, setHistory] = useState([]);
  const [sort, setSort] = useState(true);
  const [sel, setSel] = useState([]);
  const [compareOpen, setCompareOpen] = useState(false);
  const [elapsed, setElapsed] = useState(null);
  const [date, setDate] = useState("");
  const [lesLoading, setLesLoading] = useState(false);
  const [lesError, setLesError] = useState(null);
  const input = useRef(null);

  useEffect(() => {
    fetch("/api/health").then((r) => r.json()).then(setServer).catch(() => setServer(false));
    fetch("/api/threshold-info").then((r) => (r.ok ? r.json() : null)).then(setThrInfo).catch(() => setThrInfo(null));
  }, []);

  const current = history.find((it) => it.id === currentId);

  // chargement paresseux de la localisation (une fois par image)
  useEffect(() => {
    if (view !== "lesions" || !current || current.lesions || !current.file) return;
    const id = current.id;
    (async () => {
      setLesLoading(true); setLesError(null);
      try {
        const body = new FormData();
        body.append("file", current.file);
        const data = await api("/lesions", { method: "POST", body });
        setHistory((h) => h.map((it) => (it.id === id ? { ...it, lesions: data } : it)));
      } catch (e) {
        setLesError(e.status === 404 ? "Localisation indisponible : mettez à jour l'API (voir les instructions)." : e.message);
      } finally { setLesLoading(false); }
    })();
  }, [view, currentId]);

  // contexte transmis au chatbot (pour « Que signifie le résultat affiché ? »)
  useEffect(() => {
    if (!onContext) return;
    if (!res) return onContext(null);
    const s = summarize(res, customThr);
    onContext({ detected: s.detected, idx: s.idx, discordant: s.discordant, conf: s.conf, score: res.probability });
  }, [res, customThr]);

  const pick = (list) => {
    const imgs = Array.from(list || []).filter((f) => f.type.startsWith("image/"));
    if (!imgs.length) return setError("Choisissez un ou plusieurs fichiers image (JPG ou PNG).");
    setFiles(imgs); setPreview(URL.createObjectURL(imgs[0])); setRes(null); setCurrentId(null); setError(null); setProgress(null);
  };

  const show = (it) => {
    setRes(it.res); setCurrentId(it.id); setNotes(it.notes || ""); setPatient(it.patient);
    setElapsed(it.elapsed); setDate(it.date); setView("gradcam");
  };
  const open = (it) => { show(it); setPreview(it.res.images.original); setFiles([]); };

  const analyseOne = async (f) => {
    const body = new FormData();
    body.append("file", f);
    const t0 = performance.now();
    const r = await fetch("/api/predict", { method: "POST", body });
    const j = await r.json();
    if (!r.ok) throw new Error(j.detail || "Erreur du serveur.");
    return { id: Date.now() + Math.random(), file: f, lesions: null, res: j, patient: { ...patient }, label: f.name, date: new Date().toLocaleString("fr-FR"), elapsed: (performance.now() - t0) / 1000, notes: "" };
  };

  const analyse = async () => {
    setLoading(true); setError(null); setProgress({ done: 0, total: files.length, failed: 0 });
    let last = null, failed = 0, msg = null;
    for (let i = 0; i < files.length; i++) {
      try {
        const it = await analyseOne(files[i]);
        last = it;
        setHistory((h) => [it, ...h].slice(0, 50));
      } catch (e) {
        failed += 1;
        msg = e.message === "Failed to fetch" ? "Le serveur ne répond pas. Lancez l'API (uvicorn api.main:app --port 8000)." : e.message;
      }
      setProgress({ done: i + 1, total: files.length, failed });
    }
    if (last) show(last);
    if (failed) setError(`${failed} image(s) en échec : ${msg}`);
    setLoading(false);
  };

  const updateNotes = (text) => {
    setNotes(text);
    setHistory((h) => h.map((it) => (it.id === currentId ? { ...it, notes: text } : it)));
  };
  const toggleSel = (id) => setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id].slice(-2)));
  const clearHistory = () => { setHistory([]); setSel([]); setCompareOpen(false); };

  const a = res ? summarize(res, customThr) : null;
  const modified = res != null && customThr != null && Math.abs(customThr - res.threshold) > 1e-9;
  const batch = files.length > 1;

  return (
    <>
      <div className="app screen-only">
        <header className="top">
          <div className="brand">
            <svg width="30" height="30" viewBox="0 0 32 32" aria-hidden="true">
              <circle cx="16" cy="16" r="14" fill="none" stroke="currentColor" strokeWidth="2" />
              <circle cx="16" cy="16" r="5" fill="currentColor" />
              <path d="M16 2v9M16 21v9" stroke="currentColor" strokeWidth="1.5" opacity=".5" />
            </svg>
            <div>
              <h1>Dépistage de la rétinopathie diabétique</h1>
              <p>Prototype d'aide à la décision à partir d'images de fond d'œil</p>
            </div>
          </div>
          <span className={`status ${server ? "on" : "off"}`}>
            {server === null ? "Connexion…" : server ? `API connectée · ${Object.keys(server.models).length} modèle(s)` : "API hors ligne"}
          </span>
        </header>

        <p className="notice">Outil de recherche : ne remplace pas l'avis d'un ophtalmologue et n'est pas un dispositif médical. Les images restent sur cet ordinateur.</p>

        <main className="layout">
          <section className="side" aria-label="Analyse">
            <h2>1. Votre image</h2>
            <div className="patient">
              <label>Identifiant
                <input type="text" value={patient.id} placeholder="ex. P-0042 (facultatif)" onChange={(e) => setPatient({ ...patient, id: e.target.value })} />
              </label>
              <label>Œil
                <select value={patient.eye} onChange={(e) => setPatient({ ...patient, eye: e.target.value })}>
                  <option>Non précisé</option><option>Œil droit</option><option>Œil gauche</option>
                </select>
              </label>
            </div>
            <div
              className={`drop ${drag ? "drag" : ""}`}
              onClick={() => input.current.click()}
              onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
              onDragLeave={() => setDrag(false)}
              onDrop={(e) => { e.preventDefault(); setDrag(false); pick(e.dataTransfer.files); }}
              role="button" tabIndex={0}
              onKeyDown={(e) => e.key === "Enter" && input.current.click()}
            >
              <input ref={input} type="file" accept="image/*" multiple hidden onChange={(e) => pick(e.target.files)} />
              {preview ? <img src={preview} alt="Fond d'œil à analyser" /> : <p>Déposez une ou plusieurs images de fond d'œil ici<br /><small>ou cliquez pour parcourir (JPG, PNG)</small></p>}
              {batch && <span className="dropcount">{files.length} images sélectionnées</span>}
            </div>
            <button className="primary" disabled={!files.length || loading} onClick={analyse}>
              {loading ? `Analyse ${Math.min(progress.done + 1, progress.total)} / ${progress.total}…` : batch ? `Analyser ${files.length} images (lot)` : "Analyser l'image"}
            </button>
            {loading && progress.total > 1 && <div className="progress"><i style={{ width: `${(progress.done / progress.total) * 100}%` }} /></div>}
            {error && <p className="error" role="alert">{error}</p>}

            {res && (
              <div className="result">
                <h2>2. Résultat</h2>
                <Conclusion a={a} modified={modified} />
                <p className="muted">
                  Score de détection {pct(res.probability)} (seuil {pct(a.thr, 0)}{modified ? ", modifié" : ", réglé sur le jeu de validation"}). {res.probability_calibrated != null ? `Probabilité calibrée : ${pct(res.probability_calibrated, 0)}, estimée sur le jeu APTOS.` : "Ce score n'est pas un risque calibré."}
                </p>
                <Probability value={res.probability} threshold={a.thr} />
                {res.stage && <StageBars res={res} a={a} />}
                <Warnings list={[...res.quality.warnings, ...cautionsOf(res)]} />
                <p className="muted small">
                  Netteté {res.quality.sharpness} · luminosité {res.quality.brightness}
                  {elapsed != null && ` · analyse en ${elapsed.toFixed(1)} s`}
                </p>
                <label className="notes">Mes notes (ajoutées au compte rendu)
                  <textarea rows="3" value={notes} placeholder="Observations, décision, suite à donner…" onChange={(e) => updateNotes(e.target.value)} />
                </label>
                
                <button className="secondary" onClick={() => window.print()}>Imprimer / enregistrer le compte rendu (PDF)</button>
              </div>
            )}
            <History items={history} customThr={customThr} sort={sort} setSort={setSort} sel={sel} toggleSel={toggleSel}
              onOpen={open} onClear={clearHistory} onExport={() => exportCsv(history, customThr)} onCompare={() => setCompareOpen(true)} />
          </section>

          <Viewer res={res} view={view} setView={setView} lesions={current ? current.lesions : null} lesLoading={lesLoading} lesError={lesError} />
        </main>
        
        {compareOpen && sel.length === 2 && (
          <Compare items={history.filter((it) => sel.includes(it.id))} customThr={customThr} onClose={() => setCompareOpen(false)} />
        )}
      </div>
      {res && <Report res={res} a={a} patient={patient} date={date} elapsed={elapsed} notes={notes} modified={modified} />}
    </>
  );
}
