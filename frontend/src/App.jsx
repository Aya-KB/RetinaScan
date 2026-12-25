import { useState } from "react";
import { flushSync } from "react-dom";
import DoctorSpace from "./Doctor.jsx";
import PatientSpace from "./Patient.jsx";
import Chatbot from "./Chatbot.jsx";
import { Logo } from "./ui.jsx";
import { reducedMotion } from "./shared.js";

export default function App() {
  const [page, setPage] = useState("patient");
  const [visitedDoctor, setVisitedDoctor] = useState(false);
  const [ctxPatient, setCtxPatient] = useState(null);
  const [ctxDoctor, setCtxDoctor] = useState(null);
  // Changement d'espace : la nouvelle page s'ouvre comme une pupille, depuis le bouton (si le navigateur le permet)
  const go = (p, e) => {
    if (p === page) return;
    const show = () => { flushSync(() => { setPage(p); if (p === "doctor") setVisitedDoctor(true); }); window.scrollTo(0, 0); };
    if (!document.startViewTransition || reducedMotion()) return show();
    const b = e.currentTarget.getBoundingClientRect(), root = document.documentElement.style;
    root.setProperty("--x", `${b.left + b.width / 2}px`); root.setProperty("--y", `${b.top + b.height / 2}px`);
    document.startViewTransition(show);
  };
  return (
    <>
      <nav className="mainnav screen-only" aria-label="Navigation principale">
        <span className="logo"><Logo /><span>RetinaScan<small>Dépistage de la rétinopathie diabétique</small></span></span>
        <div className={`switch ${page}`}>
          <button className={page === "patient" ? "active" : ""} aria-pressed={page === "patient"} onClick={(e) => go("patient", e)}>Espace patient</button>
          <button className={page === "doctor" ? "active" : ""} aria-pressed={page === "doctor"} onClick={(e) => go("doctor", e)}>Espace médecin</button>
        </div>
      </nav>
      <div className="space" style={{ display: page === "patient" ? "block" : "none" }}><PatientSpace onContext={setCtxPatient} /></div>
      {visitedDoctor && <div className="space screen-only" style={{ display: page === "doctor" ? "block" : "none" }}><DoctorSpace onContext={setCtxDoctor} /></div>}
      <Chatbot ctx={page === "patient" ? ctxPatient : ctxDoctor} />
    </>
  );
}
