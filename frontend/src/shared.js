import { getLang, tr } from "./lang.js";

// Échelle de gravité (0 à 4) et orientation indicative associée à chaque degré
export const GRADES = [
  { name: "Pas de rétinopathie", color: "#2e8b6a", advice: "Aucun signe détecté par le modèle. Le dépistage de routine reste à poursuivre selon les recommandations médicales." },
  { name: "Légère", color: "#7fa23a", advice: "Signes discrets possibles : un avis ophtalmologique et un suivi rapproché sont à envisager." },
  { name: "Modérée", color: "#d9962b", advice: "Une consultation ophtalmologique est recommandée." },
  { name: "Sévère", color: "#d1642f", advice: "Une consultation spécialisée rapide est recommandée." },
  { name: "Proliférante", color: "#b3342a", advice: "Une consultation spécialisée urgente est recommandée." },
];
// Explication et conduite à tenir pour chaque degré (patient et compte rendu)
export const MEANING = [
  "Le médecin n'a pas vu de signe de la maladie sur cette image.",
  "Les petits vaisseaux de la rétine montrent de premiers signes discrets.",
  "Plusieurs petits vaisseaux de la rétine sont abîmés.",
  "Beaucoup de vaisseaux sont abîmés : la rétine reçoit moins bien le sang.",
  "De nouveaux vaisseaux fragiles se forment dans l'œil et peuvent saigner.",
];
export const NEXT = [
  "Continuez les contrôles réguliers, même si vous voyez bien.",
  "Parlez-en à votre médecin et respectez la date du prochain contrôle.",
  "Une consultation chez l'ophtalmologue est recommandée.",
  "Prenez rapidement rendez-vous chez l'ophtalmologue.",
  "Consultez l'ophtalmologue en urgence.",
];
export const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
// Espace insécable avant la ponctuation double : jamais de « ? » ou de « : » seul en début de ligne
export const fr = (s) => s.replace(/ ([?!:;»])/g, "\u00a0$1").replace(/« /g, "«\u00a0");
// Forme de l'identifiant choisi à l'inscription, comme dans api/clinic.py
export const isGmail = (v) => /^[a-z0-9](\.?[a-z0-9_+-])*@gmail\.com$/i.test(v.trim());
export const NEED_GMAIL = "L'identifiant doit être une adresse Gmail, par exemple nom@gmail.com.";
export const pct = (x, d = 1) => (x == null || Number.isNaN(x) ? "–" : getLang() === "fr" ? `${(x * 100).toFixed(d).replace(".", ",")}\u00a0%` : `${(x * 100).toFixed(d)}%`);

// Combine le verdict binaire (malade ou non) et le stade (0 à 4)
export function summarize(res) {
  const thr = res.threshold;
  const detected = res.probability >= thr;
  const probs = res.stage ? res.stage.probs.map((s) => s.p) : null;
  const idx = probs ? probs.indexOf(Math.max(...probs)) : null;
  const top = probs ? probs[idx] : null;
  const discordant = probs != null && ((detected && idx === 0) || (!detected && idx > 0));
  const conf = top == null ? null : top >= 0.7 ? "élevée" : top >= 0.5 ? "moyenne" : "faible";
  return { thr, detected, probs, idx, top, discordant, conf };
}

// Signaux d'incertitude à montrer avec le résultat (champs absents des anciens examens : ignorés)
export function cautionsOf(res) {
  const out = [], s = res.stability;
  if (s && s.agree < s.n) out.push(tr("Résultat instable : en tournant l'image, la décision reste la même dans {a} cas sur {n} (score de {min} à {max}).", { a: s.agree, n: s.n, min: pct(s.min, 0), max: pct(s.max, 0) }));
  if (Math.abs(res.probability - res.threshold) < 0.05) out.push("Score très proche du seuil de décision : cas limite.");
  return out;
}

// Appel de l'API (même origine : le cookie de session est envoyé automatiquement)
export async function api(path, opts = {}) {
  const r = await fetch(`/api${path}`, opts);
  let data = null;
  try { data = await r.json(); } catch { /* réponse sans corps */ }
  if (!r.ok) {
    const d = data && data.detail;
    const e = new Error(Array.isArray(d) ? d.map((x) => x.msg).join(" ; ") : d || `Erreur ${r.status}`);
    e.status = r.status;
    throw e;
  }
  return data;
}
