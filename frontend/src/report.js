// Compte rendu d'un examen : une page HTML autonome (images incluses), utilisée pour l'aperçu, le téléchargement et l'impression
import { GRADES, pct } from "./shared.js";
import { dFr, dtFr } from "./Doctor.jsx";

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

async function dataUrl(path) {
  try {
    const r = await fetch(path);
    if (!r.ok) return null;
    const blob = await r.blob();
    return await new Promise((ok, ko) => { const f = new FileReader(); f.onload = () => ok(f.result); f.onerror = ko; f.readAsDataURL(blob); });
  } catch { return null; }
}

export async function buildReport(e, forPatient = false) {
  const [orig, cam] = forPatient ? [await dataUrl(`/api/portal/exams/${e.id}/image`), null]
    : await Promise.all(["original", "gradcam"].map((k) => dataUrl(`/api/exams/${e.id}/image/${k}`)));
  const p = e.patient;
  const grade = (g) => (g == null ? "non précisé" : `${g} / 4 · ${GRADES[g].name}`);
  const row = (k, v) => `<tr><th>${k}</th><td>${esc(v)}</td></tr>`;
  const fig = (src, label) => (src ? `<figure><img src="${src}" alt="${label}"><figcaption>${label}</figcaption></figure>` : "");
  const notes = [...e.reviews.filter((r) => r.comment).map((r) => ({ d: r.doctor, t: r.created_at, x: r.comment })),
    ...e.comments.map((c) => ({ d: c.doctor, t: c.created_at, x: c.text }))].sort((a, b) => a.t.localeCompare(b.t));
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Compte rendu ${esc(p.code)} ${esc(e.exam_date)}</title><style>
body{font:14px/1.5 system-ui,sans-serif;color:#000;background:#fff;max-width:760px;margin:0 auto;padding:24px}
h1{font-size:20px;margin:0 0 4px}h2{font-size:15px;margin:18px 0 6px}
table{width:100%;border-collapse:collapse}th,td{border:1px solid #999;padding:5px 8px;text-align:left}th{background:#eee;width:34%}
.imgs{display:flex;gap:12px}figure{margin:0;flex:1;text-align:center;font-size:12px}img{width:100%}
footer{margin-top:24px;font-size:12px;color:#444}@page{margin:14mm}@media print{body{padding:0}}</style></head><body>
<h1>Compte rendu de dépistage de la rétinopathie diabétique</h1>
<div>Édité le ${esc(new Date().toLocaleDateString("fr-FR"))}</div>
<h2>Patient</h2><table>${row("Identifiant", p.code)}${row("Nom", p.name || "–")}${row("Année de naissance", p.birth_year || "–")}${row("Diabète", p.diabetes || "Non précisé")}</table>
<h2>Examen</h2><table>${row("Date", dFr(e.exam_date))}${row("Œil", e.eye)}</table>
<h2>Conclusion du médecin</h2><table>
${row("Détection", e.final_detected ? "Rétinopathie présente" : "Pas de rétinopathie")}${row("Degré", grade(e.final_grade))}
${row(e.status === "validated" ? "Validé par" : "Corrigé par", `${e.reviewed_by} le ${dtFr(e.reviewed_at)}`)}</table>
${forPatient ? "" : `<h2>Proposition de l'IA</h2><table>
${row("Détection", `${e.ai_detected ? "Détectée" : "Non détectée"} (score ${pct(e.ai_probability)}, seuil ${pct(e.ai.threshold, 0)})`)}
${row("Degré", e.ai_discordant ? "non déterminé (modèles discordants)" : grade(e.ai_grade))}</table>`}
<h2>Images</h2><div class="imgs">${fig(orig, "Image analysée")}${fig(cam, "Carte Grad-CAM")}</div>
${notes.length ? `<h2>Commentaires</h2>${notes.map((n) => `<p><b>${esc(n.d)}</b>, ${esc(dtFr(n.t))} : ${esc(n.x)}</p>`).join("")}` : ""}
<footer>Prototype académique d'aide au dépistage, non certifié. ${forPatient ? "Pour toute question, parlez-en à votre médecin." : "La carte Grad-CAM montre ce qui influence le modèle, pas une preuve de lésion."}</footer>
</body></html>`;
}

export function downloadReport(html, name) {
  const url = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
