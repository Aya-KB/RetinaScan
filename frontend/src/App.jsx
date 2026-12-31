import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import DoctorSpace from "./Doctor.jsx";
import PatientSpace from "./Patient.jsx";
import AdminSpace from "./Admin.jsx";
import Assistant from "./Assistant.jsx";
import AccountDialog, { AccountMenu } from "./Account.jsx";
import { Icon, Logo } from "./ui.jsx";
import { api, reducedMotion } from "./shared.js";
import { LANGS, dir, htmlLang, setLang } from "./lang.js";

export default function App() {
  const [page, setPage] = useState(() => { const p = sessionStorage.getItem("espace"); return ["doctor", "admin"].includes(p) ? p : "patient"; });      // gardé si la page est rechargée
  const [visited, setVisited] = useState({ [page]: true });      // un espace n'est chargé qu'à sa première ouverture
  const [users, setUsers] = useState({});          // personne connectée dans chaque espace
  const [target, setTarget] = useState(null);      // dossier ou examen à ouvrir depuis l'assistant
  const [lang, setChoice] = useState(() => localStorage.getItem("langue") || "fr");      // la même pour les trois espaces
  setLang(lang);                                   // avant l'affichage des écrans ci-dessous
  useEffect(() => { document.documentElement.lang = htmlLang(); }, [lang]);
  const [theme, setTheme] = useState(() => localStorage.getItem("theme") || "light");
  useEffect(() => { document.documentElement.dataset.theme = theme; localStorage.setItem("theme", theme); }, [theme]);
  const changeLang = (l) => { localStorage.setItem("langue", l); setChoice(l); };
  const [rounds, setRounds] = useState({});        // change à chaque déconnexion : l'espace est rechargé
  const [account, setAccount] = useState(null);    // onglet ouvert dans la fenêtre « Mon compte »
  const onUser = (space) => (user) => { setUsers((u) => ({ ...u, [space]: user })); if (!user) setAccount(null); };
  const end = (space) => { onUser(space)(null); setRounds((r) => ({ ...r, [space]: (r[space] || 0) + 1 })); };
  const logout = async (space) => { await api(space === "patient" ? "/portal/logout" : `/auth/logout?space=${space}`, { method: "POST" }).catch(() => {}); end(space); };
  const moving = useRef(false);
  const me = users[page];
  const rtl = dir(), code = htmlLang();
  // Changer d'espace ferme toutes les sessions : chaque espace redemande une connexion.
  const closeAll = () => Promise.all(["/portal/logout", "/auth/logout?space=doctor", "/auth/logout?space=admin"].map((p) => api(p, { method: "POST" }).catch(() => {})));
  // La nouvelle page s'ouvre comme une pupille, depuis le bouton (si le navigateur le permet)
  const go = async (p, e) => {
    if (p === page || moving.current) return;
    const b = e.currentTarget.getBoundingClientRect(), root = document.documentElement.style;
    moving.current = true; await closeAll(); moving.current = false; sessionStorage.setItem("espace", p);
    const show = () => { flushSync(() => { setPage(p); setVisited({ [p]: true }); setUsers({ [p]: null }); setAccount(null); setTarget(null); setRounds((r) => Object.fromEntries(["patient", "doctor", "admin"].map((k) => [k, (r[k] || 0) + 1]))); }); window.scrollTo(0, 0); };
    if (!document.startViewTransition || reducedMotion()) return show();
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
        {/* Choix de l'espace : seulement avant la connexion (null : personne n'est connecté ; false : connecté, mais accord ou mot de passe à compléter ; undefined : pas encore vérifié) */}
        {me === null && <div className={`switch at-${page}`}>
          {[["patient", "patient"], ["doctor", "médecin"], ["admin", "admin"]].map(([k, label]) => (
            <button key={k} className={page === k ? "active" : ""} aria-pressed={page === k} onClick={(e) => go(k, e)}><span>Espace </span><span>{label}</span></button>
          ))}
        </div>}
        {me && <AccountMenu key={page + me.id} space={page} user={me} onOpen={setAccount} onLogout={() => logout(page)} />}
      </nav>
      {me && account && <AccountDialog space={page} user={me} tab={account} onTab={setAccount} onClose={() => setAccount(null)} onLogout={() => logout(page)} lang={lang} onLang={changeLang} theme={theme} onTheme={setTheme} />}
      {page === "patient" && <div className="space" lang={code} dir={rtl}><PatientSpace key={rounds.patient} onUser={onUser("patient")} onAccount={setAccount} /></div>}
      {visited.doctor && <div className="space screen-only" lang={code} dir={rtl} style={{ display: page === "doctor" ? "block" : "none" }}><DoctorSpace key={rounds.doctor} active={page === "doctor"} onUser={onUser("doctor")} target={target} /></div>}
      {visited.admin && <div className="space screen-only" lang={code} dir={rtl} style={{ display: page === "admin" ? "block" : "none" }}><AdminSpace key={rounds.admin} active={page === "admin"} onUser={onUser("admin")} /></div>}
      {page === "doctor" && users.doctor && <Assistant key={users.doctor.id} mode="doctor" onLogout={() => end("doctor")} onAccount={setAccount} onOpen={setTarget} />}
    </>
  );
}
