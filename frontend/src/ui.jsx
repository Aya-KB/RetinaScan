// Petits éléments communs : icônes, compteurs animés, jauge, anneau, choix de fichier, balayage pendant l'analyse
import { useEffect, useRef, useState } from "react";
import { GRADES, pct, reducedMotion } from "./shared.js";
import { tr } from "./lang.js";

const ICONS = {
  dashboard: "M4 13h6V4H4zM14 20h6V4h-6zM4 20h6v-3H4z",
  patients: "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM3 20c0-3.6 2.6-6 6-6s6 2.4 6 6M16 4.6a3.5 3.5 0 0 1 0 5.8M18 14.6c1.9.9 3 2.9 3 5.4",
  records: "M4 6.5V19h16V8h-8.5L9.5 5H4zM8 13h8",
  exams: "M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  followups: "M4 6h16v14H4zM4 10h16M8 3.5V7M16 3.5V7M9 15l2 2 4-4",
  visits: "M12 20.500a8.500 8.500 0 1 0 0-17 8.500 8.500 0 0 0 0 17zM12 7.500V12l3 2",
  reports: "M6 3.5h8l4 4V20.5H6zM14 3.5v4h4M9 12h6M9 16h6",
  monitoring: "M3.5 12.5h4l2.5-7 4 13 2.5-6h4",
  upload: "M12 16V4.5M7.5 9 12 4.5 16.5 9M4.5 15v4.5h15V15",
  chat: "M4 5h16v11.5h-9L6.5 20v-3.5H4z",
  alerts: "M12 4a6 6 0 0 0-6 6v4l-1.500 3h15L18 14v-4a6 6 0 0 0-6-6zM10 20h4",
  library: "M5 4.500h5a2 2 0 0 1 2 2V20a2 2 0 0 0-2-2H5zM19 4.500h-5a2 2 0 0 0-2 2V20a2 2 0 0 1 2-2h5z",
  settings: "M4 7h9M17 7h3M4 17h3M11 17h9M15 9.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5zM9 19.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5z",
  key: "M8 15.500a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 11.500h9M17.500 11.500v3.500M21 11.500v2.500",
  system: "M4 5h16v6H4zM4 13h16v6H4zM7.500 8h.01M7.500 16h.01",
  archives: "M4 5h16v4H4zM5.500 9v10.500h13V9M10 13h4",
  plus: "M12 5v14M5 12h14", menu: "M4 7h16M4 12h16M4 17h16", check: "M5 12.5l4.500 4.500L19 7.500", send: "M12 19V5M6 11l6-6 6 6", stop: "M7 7h10v10H7z",
  edit: "M4.500 19.500l1-4L16 5l3 3L8.500 18.500zM14 7l3 3", trash: "M5 7h14M9.500 7V4.500h5V7M7 7l1 12.500h8L17 7M10.500 10.500v5.500M13.500 10.500v5.500",
  mic: "M12 14.500a3 3 0 0 0 3-3V6.500a3 3 0 0 0-6 0v5a3 3 0 0 0 3 3zM6 11.500a6 6 0 0 0 12 0M12 17.500V21M9 21h6", sound: "M4 9.500v5h3.500L12 18.500v-13L7.500 9.500zM15.500 9a4.200 4.200 0 0 1 0 6M18 6.500a8 8 0 0 1 0 11",
  picture: "M4 5h16v14H4zM4 16l4.500-4.500 3.500 3.500 3-3 5 5M15.500 9.500h.01", sun: "M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2.500v2M12 19.500v2M2.500 12h2M19.500 12h2M5.300 5.300l1.400 1.400M17.300 17.300l1.400 1.400M18.700 5.300l-1.400 1.400M6.700 17.300l-1.400 1.400",
  moon: "M20 14.500A8.500 8.500 0 0 1 9.500 4a8.500 8.500 0 1 0 10.500 10.500z",
  like: "M7.500 11v9H4v-9zM7.500 11l3.800-7.500c1.600 0 2.700 1.100 2.700 2.700V10h5a1.600 1.600 0 0 1 1.600 1.900l-1.200 6.500a2 2 0 0 1-2 1.600H7.500", dislike: "M7.500 13V4H4v9zM7.500 13l3.800 7.500c1.600 0 2.700-1.100 2.700-2.700V14h5a1.600 1.600 0 0 0 1.600-1.900l-1.200-6.500a2 2 0 0 0-2-1.600H7.500",
  more: "M6 12h.01M12 12h.01M18 12h.01", pin: "M9 4h6l-.8 6 3.300 3.500H6.500L9.800 10zM12 13.500V20", copy: "M9 9h11v11H9zM5.500 15H4V4h11v1.500", info: "M12 20.500a8.500 8.500 0 1 0 0-17 8.500 8.500 0 0 0 0 17zM12 11v5.500M12 7.700h.01",
  side: "M4 5h16v14H4zM9.500 5v14", close: "M6 6l12 12M18 6 6 18", grow: "M14 4.500h5.500V10M10 19.500H4.500V14M19.500 4.500l-6 6M4.500 19.500l6-6", shrink: "M19.500 9.500h-5v-5M4.500 14.500h5v5M14.500 9.500l5.500-5.500M9.500 14.500 4 20",
  user: "M12 11.500a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.500 20.500c0-4 3.200-6.500 7.500-6.500s7.500 2.500 7.500 6.500", down: "M7 10l5 5 5-5", compare: "M4 5h7v14H4zM13 5h7v14h-7z", shield: "M12 3.500l7 2.500v5.500c0 4.500-3 7.500-7 9-4-1.500-7-4.500-7-9V6zM9 12l2 2 4-4",
  logout: "M14 4.5H5v15h9M10 12h10.5M17 8.5l3.5 3.5-3.5 3.5",
};
export function Icon({ name }) {
  return <svg className="icon" viewBox="0 0 24 24" aria-hidden="true"><path d={ICONS[name]} /></svg>;
}

// Bouton « … » qui ouvre une liste d'actions : items = [{ label, icon, danger, run }]
export function MoreMenu({ items, width = 180, children, ...button }) {
  const [menu, setMenu] = useState(null);      // position du menu à l'écran
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null), key = (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
    window.addEventListener("click", close); window.addEventListener("keydown", key, true); window.addEventListener("resize", close); window.addEventListener("scroll", close, true);
    return () => { window.removeEventListener("click", close); window.removeEventListener("keydown", key, true); window.removeEventListener("resize", close); window.removeEventListener("scroll", close, true); };
  }, [menu]);
  const toggle = (e) => {
    e.stopPropagation();
    if (menu) return setMenu(null);
    const b = e.currentTarget.getBoundingClientRect(), high = items.length * 40 + 14, up = b.bottom + high > window.innerHeight, small = b.width < 60, rtl = document.dir === "rtl" || getComputedStyle(e.currentTarget).direction === "rtl";
    const left = small ? (rtl ? b.left : b.right - width) : rtl ? b.right - width : b.left;
    setMenu({ width, top: up ? b.top - high - 4 : b.bottom + 4, left: Math.max(10, Math.min(left, window.innerWidth - width - 10)) });
  };
  return (
    <>
      <button {...button} aria-haspopup="menu" aria-expanded={!!menu} onClick={toggle}>{children}</button>
      {menu && <div className="popmenu" role="menu" style={menu}>{items.map((x) => <button key={x.label} role="menuitem" className={x.danger ? "danger" : ""} onClick={x.run}><Icon name={x.icon} />{x.label}</button>)}</div>}
    </>
  );
}

// Fenêtre au centre de l'écran, fermée par Échap ou par un clic à côté
export function Sheet({ title, onClose, children }) {
  const box = useRef(null);
  useEffect(() => { box.current.showModal(); }, []);
  return (
    <dialog className="sheet" ref={box} onClose={onClose} onMouseDown={(e) => { if (e.target === box.current) box.current.close(); }} aria-label={title}>
      <header><h2>{title}</h2><button onClick={() => box.current.close()} title="Fermer" aria-label="Fermer"><Icon name="close" /></button></header>
      <div>{children}</div>
    </dialog>
  );
}

// Nom ou informations modifiés : l'espace ouvert et la barre du haut se mettent à jour
export const profileChanged = () => window.dispatchEvent(new Event("profil"));
export function useProfile(load) {
  const now = useRef(load);
  now.current = load;
  useEffect(() => { const f = () => now.current(); window.addEventListener("profil", f); return () => window.removeEventListener("profil", f); }, []);
}

export function Logo() {
  return (
    <svg className="logo-mark" viewBox="0 0 40 40" aria-hidden="true">
      <circle cx="20" cy="20" r="19" fill="#e0692f" /><circle cx="12.500" cy="19.500" r="4.200" fill="#ffe7ad" />
      <path d="M12.500 19C14 11 21 7.500 32 11M12.500 20C14 28.500 21 32.500 32 29M12 18.500C11 12 8.500 9 6 7.500M12 21C11 27.500 8.500 31 6.500 32.500" fill="none" stroke="#7a1d14" strokeWidth="1.900" strokeLinecap="round" />
    </svg>
  );
}

// Nombre qui monte jusqu'à sa valeur
export function CountUp({ value, format = (v) => Math.round(v) }) {
  const [v, setV] = useState(reducedMotion() ? value : 0);
  const last = useRef(0);
  useEffect(() => {
    if (reducedMotion()) return setV(value);
    const from = last.current, t0 = performance.now();
    let id = requestAnimationFrame(function step(t) {
      const k = Math.min(1, Math.max(0, (t - t0) / 900)), x = from + (value - from) * (1 - (1 - k) ** 3);
      last.current = x; setV(k === 1 ? value : x);
      if (k < 1) id = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(id);
  }, [value]);
  return <>{format(v)}</>;
}

// Score du modèle (arc) face au seuil de décision (repère)
export function Gauge({ value, threshold, color }) {
  const a = Math.PI * (1 - threshold), at = (r) => [100 + Math.cos(a) * r, 100 - Math.sin(a) * r];
  const [x1, y1] = at(72), [x2, y2] = at(98);
  return (
    <div className="gauge" style={{ "--c": color }}>
      <svg viewBox="0 0 200 106" role="img" aria-label={tr("Score du modèle : {a}, seuil de décision : {b}", { a: pct(value), b: pct(threshold, 0) })}>
        <path d="M15 100A85 85 0 0 1 185 100" className="g-track" />
        <path d="M15 100A85 85 0 0 1 185 100" pathLength="100" className="g-value" style={{ strokeDasharray: `${value * 100} 200` }} />
        <line x1={x1} y1={y1} x2={x2} y2={y2} className="g-mark" />
      </svg>
      <p><b><CountUp value={value} format={(v) => pct(v)} /></b><span>{tr("score du modèle, seuil à {p}", { p: pct(threshold, 0) })}</span></p>
    </div>
  );
}

export function Severity({ idx, probs }) {
  return (
    <ol className="scale" aria-label="Échelle de gravité de 0 à 4">
      {GRADES.map((g, i) => (
        <li key={g.name} className={i === idx ? "on" : ""} aria-current={i === idx ? "true" : undefined} style={{ "--g": g.color }}>
          <b>{i}</b><span>{probs ? pct(probs[i], 0) : g.name.replace("Pas de rétinopathie", "Aucune")}</span>
        </li>
      ))}
    </ol>
  );
}

// Degré avec sa couleur, et miniature du fond d'œil (listes et tableaux)
export function Grade({ g, discordant, note }) {
  if (g == null) return <span className="gr"><i className="unsure">?</i>{discordant ? "À vérifier" : "Non précisé"}</span>;
  return <span className="gr"><i style={{ "--g": GRADES[g].color }}>{g}</i>{GRADES[g].name.replace("Pas de rétinopathie", "Aucune")}{note && <small>{note}</small>}</span>;
}
export function EyeThumb({ id }) {
  return <span className="thumb sm">{id && <img src={`/api/exams/${id}/image/original`} alt="" loading="lazy" />}</span>;
}

export function Donut({ value }) {
  return (
    <div className="donut">
      <svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="50" /><circle cx="60" cy="60" r="50" pathLength="100" className="d-value" style={{ strokeDasharray: `${value} 200` }} /></svg>
      <b><CountUp value={value} format={(v) => `${Math.round(v)} %`} /></b>
    </div>
  );
}

export function Loading({ text = "Chargement…" }) {
  return <p className="loading" role="status"><i />{text}</p>;
}

function useSeconds(on) {
  const [s, setS] = useState(0);
  useEffect(() => {
    if (!on) return;
    setS(0);
    const t0 = Date.now(), t = setInterval(() => setS(Math.floor((Date.now() - t0) / 1000)), 500);
    return () => clearInterval(t);
  }, [on]);
  return s;
}

// Choix d'une image avec aperçu (formulaires du médecin et du patient)
export function FilePick({ file, onPick, busy, accept = "image/*", label = "Choisir une image de fond d'œil", hint = "Fichier JPG ou PNG" }) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    if (!file || !file.type.startsWith("image/")) return setUrl(null);
    const u = URL.createObjectURL(file);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);
  return (
    <label className={`filepick ${file ? "has" : ""}`}>
      <input type="file" accept={accept} disabled={busy} onChange={(e) => onPick(e.target.files[0] || null)} />
      <span className="thumb">{url ? <img src={url} alt="" /> : <Icon name={file ? "reports" : "upload"} />}{busy && <i className="beam" />}</span>
      <span><b>{file ? file.name : label}</b><small>{busy ? "Analyse en cours…" : file ? "Cliquez pour changer d'image" : hint}</small></span>
    </label>
  );
}
