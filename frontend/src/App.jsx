import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import DoctorSpace from "./Doctor.jsx";
import PatientSpace from "./Patient.jsx";
import AdminSpace from "./Admin.jsx";
import Chatbot from "./Chatbot.jsx";
import { Icon, Logo } from "./ui.jsx";
import { reducedMotion } from "./shared.js";
import { LANGS, dir, htmlLang, setLang } from "./lang.js";

export default function App() {
  const [page, setPage] = useState("patient");
  const [visited, setVisited] = useState({});      // un espace n'est chargé qu'à sa première ouverture
  const [ctxDoctor, setCtxDoctor] = useState(null);
  const [users, setUsers] = useState({});          // compte ouvert dans chaque espace : l'assistant repart de zéro quand il change
  const [target, setTarget] = useState(null);      // dossier à ouvrir depuis l'assistant
  const [lang, setChoice] = useState(() => localStorage.getItem("langue") || "fr");      // la même pour les trois espaces
  setLang(lang);                                   // avant l'affichage des écrans ci-dessous
  useEffect(() => { document.documentElement.lang = htmlLang(); }, [lang]);
  const [theme, setTheme] = useState(() => localStorage.getItem("theme") || "light");
  useEffect(() => { document.documentElement.dataset.theme = theme; localStorage.setItem("theme", theme); }, [theme]);
  const changeLang = (l) => { localStorage.setItem("langue", l); setChoice(l); };
  const user = (space) => (id) => setUsers((u) => (u[space] === id ? u : { ...u, [space]: id }));
  const rtl = dir(), code = htmlLang();
  // Changement d'espace : la nouvelle page s'ouvre comme une pupille, depuis le bouton (si le navigateur le permet)
  const go = (p, e) => {
    if (p === page) return;
    const show = () => { flushSync(() => { setPage(p); setVisited((v) => ({ ...v, [p]: true })); }); window.scrollTo(0, 0); };
    if (!document.startViewTransition || reducedMotion()) return show();
    const b = e.currentTarget.getBoundingClientRect(), root = document.documentElement.style;
    root.setProperty("--x", `${b.left + b.width / 2}px`); root.setProperty("--y", `${b.top + b.height / 2}px`);
    document.startViewTransition(show);
  };
  return (
    <>
      <nav className="mainnav screen-only" aria-label="Navigation principale">
        <span className="logo"><Logo /><span>RetinaScan<small>Dépistage de la rétinopathie diabétique</small></span></span>
        <select className="lang" aria-label="Langue / Language / اللغة" value={lang} onChange={(e) => changeLang(e.target.value)}>
          {LANGS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <button className="theme" onClick={() => setTheme(theme === "dark" ? "light" : "dark")} title={theme === "dark" ? "Mode clair" : "Mode sombre"} aria-label={theme === "dark" ? "Mode clair" : "Mode sombre"}><Icon name={theme === "dark" ? "sun" : "moon"} /></button>
        <div className={`switch at-${page}`}>
          {[["patient", "patient"], ["doctor", "médecin"], ["admin", "admin"]].map(([k, label]) => (
            <button key={k} className={page === k ? "active" : ""} aria-pressed={page === k} onClick={(e) => go(k, e)}><span>Espace </span><span>{label}</span></button>
          ))}
        </div>
      </nav>
      <div className="space" lang={code} dir={rtl} style={{ display: page === "patient" ? "block" : "none" }}><PatientSpace onUser={user("patient")} /></div>
      {visited.doctor && <div className="space screen-only" lang={code} dir={rtl} style={{ display: page === "doctor" ? "block" : "none" }}><DoctorSpace active={page === "doctor"} onContext={setCtxDoctor} onUser={user("doctor")} target={target} /></div>}
      {visited.admin && <div className="space screen-only" lang={code} dir={rtl} style={{ display: page === "admin" ? "block" : "none" }}><AdminSpace active={page === "admin"} /></div>}
      {page !== "admin" && !(page === "patient" && users.patient) && <Chatbot key={`${page}-${lang}-${users[page]}`} mode={page} ctx={page === "doctor" ? ctxDoctor : null} onOpen={(id) => setTarget({ id })} />}
    </>
  );
}
