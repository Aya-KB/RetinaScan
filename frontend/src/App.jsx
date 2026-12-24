import { useState } from "react";
import DoctorSpace from "./Doctor.jsx";
import PatientSpace from "./Patient.jsx";
import "./theme.css";
import Chatbot from "./Chatbot.jsx";

export default function App() {
  const [page, setPage] = useState("patient");
  const [visitedDoctor, setVisitedDoctor] = useState(false);
  const [ctxPatient, setCtxPatient] = useState(null);
  const [ctxDoctor, setCtxDoctor] = useState(null);
  const go = (p) => { setPage(p); if (p === "doctor") setVisitedDoctor(true); };
  return (
    <>
      <nav className="mainnav screen-only" aria-label="Navigation principale">
        <span className="logo"><i />RetinaScan<small>Dépistage de la rétinopathie diabétique</small></span>
        <button className={page === "patient" ? "active" : ""} onClick={() => go("patient")}>Espace patient</button>
        <button className={page === "doctor" ? "active" : ""} onClick={() => go("doctor")}>Espace médecin</button>
      </nav>
      <div style={{ display: page === "patient" ? "block" : "none" }}><PatientSpace onContext={setCtxPatient} /></div>
      {visitedDoctor && <div className="screen-only" style={{ display: page === "doctor" ? "block" : "none" }}><DoctorSpace onContext={setCtxDoctor} /></div>}
      <Chatbot ctx={page === "patient" ? ctxPatient : ctxDoctor} />
    </>
  );
}
