import { getLang, tr } from "./lang.js";

// Échelle de gravité (0 à 4), orientation indicative et niveau de priorité (tri) associés à chaque degré
export const GRADES = [
  { name: "Pas de rétinopathie", color: "#2e8b6a", triage: "Routine", rank: 1, advice: "Aucun signe détecté par le modèle. Le dépistage de routine reste à poursuivre selon les recommandations médicales." },
  { name: "Légère", color: "#7fa23a", triage: "À surveiller", rank: 2, advice: "Signes discrets possibles : un avis ophtalmologique et un suivi rapproché sont à envisager." },
  { name: "Modérée", color: "#d9962b", triage: "À consulter", rank: 3, advice: "Une consultation ophtalmologique est recommandée." },
  { name: "Sévère", color: "#d1642f", triage: "Prioritaire", rank: 4, advice: "Une consultation spécialisée rapide est recommandée." },
  { name: "Proliférante", color: "#b3342a", triage: "Urgent", rank: 5, advice: "Une consultation spécialisée urgente est recommandée." },
];
export const REVIEW = { triage: "À vérifier", rank: 4.5, color: "#8a6d1f" };   // modèles discordants : on ne tranche pas
export const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
// Espace insécable avant la ponctuation double : jamais de « ? » ou de « : » seul en début de ligne
export const fr = (s) => s.replace(/ ([?!:;»])/g, "\u00a0$1").replace(/« /g, "«\u00a0");
export const pct = (x, d = 1) => (x == null || Number.isNaN(x) ? "–" : getLang() === "fr" ? `${(x * 100).toFixed(d).replace(".", ",")}\u00a0%` : `${(x * 100).toFixed(d)}%`);

// Combine le verdict binaire (malade ou non) et le stade (0 à 4) ; le seuil peut être modifié en mode expert
export function summarize(res, customThr = null) {
  const thr = customThr ?? res.threshold;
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

export function triageOf(a) {
  if (a.discordant) return REVIEW;
  if (a.probs) return GRADES[a.idx];
  return a.detected ? GRADES[2] : GRADES[0];
}

export function gradeText(a) {
  if (!a.probs) return tr("non disponible");
  return a.discordant ? tr("non déterminé (modèles discordants)") : `${a.idx} / 4 · ${tr(GRADES[a.idx].name)}`;
}

export function adviceFor(a) {
  if (a.discordant) return "Les deux analyses divergent : un avis ophtalmologique est recommandé.";
  if (a.probs) return GRADES[a.idx].advice;
  return a.detected ? "Un avis ophtalmologique est recommandé." : GRADES[0].advice;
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
