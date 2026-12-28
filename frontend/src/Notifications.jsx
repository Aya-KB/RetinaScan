// Notifications et rappel de contrôle du patient. Le serveur n'envoie que le type et la date : le texte suit la langue choisie.
import { useEffect } from "react";
import { api } from "./shared.js";
import { dFr, dtFr } from "./Doctor.jsx";
import { tr } from "./lang.js";
import { whenFr } from "./Visits.jsx";

const TEXT = {
  review: ["Votre médecin a donné son avis", "Examen du {d}"], comment: ["Nouveau message de votre médecin", "Examen du {d}"], followup: ["Contrôle programmé", "Date prévue : {d}"],
  visit_yes: ["Rendez-vous confirmé", "{d}"], visit_no: ["Rendez-vous refusé : choisissez un autre créneau", "{d}"], visit_off: ["Rendez-vous annulé par votre médecin", "{d}"],
};
const REMIND = {
  late: "Votre contrôle est en retard de {n} jour(s). Prenez rendez-vous dès que possible.", today: "Votre contrôle est prévu aujourd'hui.",
  week: "Votre contrôle est dans {n} jour(s).", month: "Votre contrôle approche : dans {n} jours.",
};

export function Reminder({ r }) {
  if (!r) return null;
  return (
    <div className={`reminder ${r.kind}`} role="status">
      <p><b>{tr(REMIND[r.kind], { n: r.days })}</b> {dFr(r.detail)}</p>
      <a href="/api/portal/followup.ics" download>Ajouter à mon agenda</a>
    </div>
  );
}

export default function Notifications({ data, onRead, go }) {
  useEffect(() => { if (data.unread) { const t = setTimeout(() => api("/portal/notifications/read", { method: "POST" }).then(onRead).catch(() => {}), 1500); return () => clearTimeout(t); } }, [data.unread]);
  return (
    <div className="portal">
      <div className="phead"><div><h2>Notifications</h2><p className="muted">Les avis de votre médecin et vos rendez-vous. Elles s'affichent ici : aucun SMS ni courriel n'est envoyé.</p></div></div>
      {!data.items.length ? <p className="empty-state">Aucune notification pour le moment.</p> : (
        <ul className="notes-list">
          {data.items.map((n) => (
            <li key={n.id} className={n.read_at ? "" : "new"}>
              <div><b>{TEXT[n.kind][0]}</b><p>{tr(TEXT[n.kind][1], { d: n.kind.startsWith("visit") ? whenFr(n.detail) : dFr(n.detail) })}</p></div>
              <small>{dtFr(n.created_at)}</small>
              <button className="link" onClick={() => go(n.kind.startsWith("visit") ? "visits" : "record")}>Voir</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
