import { useState } from "react";
import DoctorSpace from "./Doctor.jsx";
import PatientSpace from "./Patient.jsx";
import Chatbot from "./Chatbot.jsx";
import { Logo } from "./ui.jsx";

export default function App() {
  const [page, setPage] = useState("patient");
  const [visitedDoctor, setVisitedDoctor] = useState(false);
  const [ctxPatient, setCtxPatient] = useState(null);
  const [ctxDoctor, setCtxDoctor] = useState(null);
  const go = (p) => { setPage(p); window.scrollTo(0, 0); if (p === "doctor") setVisitedDoctor(true); };
  return (
    <>
      <nav className="mainnav screen-only" aria-label="Navigation principale">
        <span className="logo"><Logo /><span>RetinaScan<small>Dépistage de la rétinopathie diabétique</small></span></span>
        <div className={`switch ${page}`}>
          <button className={page === "patient" ? "active" : ""} aria-pressed={page === "patient"} onClick={() => go("patient")}>Espace patient</button>
          <button className={page === "doctor" ? "active" : ""} aria-pressed={page === "doctor"} onClick={() => go("doctor")}>Espace médecin</button>
        </div>
      </nav>
      <div className="space" style={{ display: page === "patient" ? "block" : "none" }}><PatientSpace onContext={setCtxPatient} /></div>
      {visitedDoctor && <div className="space screen-only" style={{ display: page === "doctor" ? "block" : "none" }}><DoctorSpace onContext={setCtxDoctor} /></div>}
      <Chatbot ctx={page === "patient" ? ctxPatient : ctxDoctor} />
    </>
  );
}
