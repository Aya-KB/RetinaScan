// Compte rendu d'un examen : une page HTML autonome (images incluses), utilisée pour l'aperçu, le téléchargement et l'impression
import { GRADES, MEANING, NEXT, api, pct } from "./shared.js";
import { dFr, dtFr, finalOf } from "./Doctor.jsx";
import { dir, getLang, htmlLang, locale, tr } from "./lang.js";

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

async function dataUrl(path) {
  try {
    const r = await fetch(path);
    if (!r.ok) return null;
    const blob = await r.blob();
    return await new Promise((ok, ko) => { const f = new FileReader(); f.onload = () => ok(f.result); f.onerror = ko; f.readAsDataURL(blob); });
  } catch { return null; }
}

const LOGO = `<svg viewBox="0 0 40 40" width="46" height="46"><circle cx="20" cy="20" r="19" fill="#e0692f"/><circle cx="12.5" cy="19.5" r="4.2" fill="#ffe7ad"/><path d="M12.5 19C14 11 21 7.5 32 11M12.5 20C14 28.5 21 32.5 32 29M12 18.5C11 12 8.5 9 6 7.5M12 21C11 27.500 8.500 31 6.500 32.500" fill="none" stroke="#7a1d14" stroke-width="1.900" stroke-linecap="round"/></svg>`;
const RELIABILITY = { faible: "Bonne", moyenne: "Moyenne", "élevée": "Faible" };      // selon le niveau d'incertitude
const CSS = `
*{box-sizing:border-box}body{font:13.5px/1.5 "Segoe UI",system-ui,sans-serif;color:#12143a;background:#fff;max-width:820px;margin:0 auto;padding:28px;-webkit-print-color-adjust:exact;print-color-adjust:exact}
h1{font-size:21px;line-height:1.25;margin:20px 0 2px}h2{font-size:15px;margin:19px 0 7px;padding-bottom:5px;border-bottom:2px solid #12143a}p{margin:0 0 6px}small,.muted{color:#5a5e7d}
.head{display:flex;align-items:center;gap:13px;padding:16px 20px;border-radius:12px;background:#0d0f35;color:#fff}.head b{display:block;font-size:19px;line-height:1.2}.head small{color:#c9cbea}.head .ref{margin-inline-start:auto;text-align:end;line-height:1.55}
.state{display:inline-block;margin-top:8px;padding:5px 13px;border-radius:99px;font-weight:600;background:#fdf3dc;color:#6b4403}.state.ok{background:#e0f2ea;color:#0f4c38}
.two{display:grid;grid-template-columns:1fr 1fr;gap:0 26px}table{width:100%;border-collapse:collapse}table+p{margin-top:8px}th,td{padding:5px 4px;border-bottom:1px solid #dfe0ee;text-align:start;vertical-align:top}th{font-weight:400;color:#5a5e7d;width:44%}td{font-weight:600}
.result{padding:17px 20px;border-radius:12px;border-inline-start:7px solid var(--g);background:color-mix(in srgb,var(--g) 10%,#fff);break-inside:avoid}.result strong{display:block;font-size:20px;line-height:1.3}.result p{margin:5px 0 0}
.scale{display:grid;grid-template-columns:repeat(5,1fr);gap:5px;margin-top:13px}.scale div{padding:7px 4px;border-radius:8px;text-align:center;background:color-mix(in srgb,var(--c) 16%,#fff);font-size:12px}.scale b{display:block;font-size:16px}.scale .on{background:color-mix(in srgb,var(--c) 85%,#000);color:#fff}
.imgs{display:grid;grid-template-columns:1fr 1fr;gap:16px;break-inside:avoid}figure{margin:0}figure img{display:block;width:100%;max-height:262px;object-fit:contain;border-radius:10px;background:#05061c}figcaption{margin-top:5px;font-size:12px;color:#5a5e7d}figcaption b{color:#12143a}
.bars div{display:grid;grid-template-columns:150px 1fr 56px;gap:10px;align-items:center;padding:3px 0}.bars i{display:block;height:11px;border-radius:6px;background:#eceef8;overflow:hidden}.bars i::before{content:"";display:block;height:100%;width:var(--w);background:var(--c);border-radius:6px}.bars b{text-align:end}
ul{margin:4px 0;padding-inline-start:20px}.note{padding:11px 15px;border-radius:10px;background:#f1f2fb;margin-bottom:8px;white-space:pre-line;break-inside:avoid}.urgent{padding:11px 15px;border-radius:10px;background:#fdeeea;color:#6d2013;break-inside:avoid}
.guide th{width:150px;color:#12143a;font-weight:600}.guide td{font-weight:400}.guide .on{background:#f1f2fb}tr,.keep{break-inside:avoid}h2{break-after:avoid}
.sign{display:grid;grid-template-columns:1fr 1fr;gap:26px;margin-top:26px;break-inside:avoid}.sign div{min-height:92px;padding:11px 15px;border:1px solid #c9cbdf;border-radius:10px}
.sign .ink{display:flex;align-items:center;gap:14px;margin:6px 0 0}.sign .ink img{min-width:0;max-width:62%;max-height:96px;object-fit:contain}
.page>*>tr>td{padding:0;border:0;font-weight:400}.page>tbody>tr{break-inside:auto}
/* marge de page nulle : le navigateur n'imprime ni adresse ni date ; l'en-tête et le pied vides du tableau refont la marge sur chaque page */
@page{size:A4;margin:0}@media print{body{padding:0 13mm;max-width:none}.page>thead td,.page>tfoot td{height:13mm}}@media screen and (max-width:640px){body{padding:14px}.two,.imgs,.sign{grid-template-columns:1fr}.head{flex-wrap:wrap}.head .ref{margin:0;text-align:start}.bars div{grid-template-columns:104px 1fr 48px}}`;

// Compte rendu détaillé, commun au patient et au médecin. Celui du patient suit sa langue et ne contient pas l'analyse détaillée (score, fiabilité, répartition), réservée au médecin.
// e : examen, avec patient, clinic, reviews, comments, followup ; history (patient) : ses examens, pour trouver le précédent.
export async function buildReport(e, forPatient = false) {
  const base = forPatient ? `/api/portal/exams/${e.id}` : `/api/exams/${e.id}/image`;
  const [orig, cam, detail] = await Promise.all([dataUrl(forPatient ? `/api/portal/timeline/${e.id}/image` : `${base}/original`), dataUrl(`${base}/gradcam`),
    forPatient ? api(`/portal/exams/${e.id}/report`) : { ai: e.ai, uncertainty: e.insight.uncertainty, signature: e.signature, stamp: e.stamp }]);
  const { ai, uncertainty: u } = detail, p = e.patient, x = e.insight, f = finalOf(e), g = f.grade, vague = !f.reviewed && e.ai_discordant;
  const num = (v) => (getLang() === "fr" ? String(v).replace(".", ",") : String(v));
  const name = (i) => tr(i ? GRADES[i].name : "Aucune"), degree = (i) => (i == null ? tr("non précisé") : `${i} / 4 · ${tr(GRADES[i].name)}`);
  const row = (k, v) => (v == null || v === "" ? "" : `<tr><th>${tr(k)}</th><td>${esc(typeof v === "string" ? tr(v) : v)}</td></tr>`);
  const h2 = (t) => `<h2>${tr(t)}</h2>`, fig = (src, t, text) => (src ? `<figure><img src="${src}" alt="${tr(t)}"><figcaption><b>${tr(t)}</b><br>${tr(text)}</figcaption></figure>` : "");
  const verdict = tr(vague ? "Résultat incertain" : f.detected ? "Signes de rétinopathie diabétique" : "Pas de signe de rétinopathie diabétique");
  const notes = [...e.reviews.filter((r) => r.comment).map((r) => ({ d: r.doctor, t: r.created_at, x: r.comment })), ...e.comments.map((c) => ({ d: c.doctor, t: c.created_at, x: c.text }))].sort((a, b) => a.t.localeCompare(b.t));
  // examen précédent du même œil
  let before = null;
  if (forPatient) {
    const same = (e.history || []).filter((o) => o.eye === e.eye && finalOf(o).grade != null), at = same.findIndex((o) => o.id === e.id);
    if (at > 0) before = { date: same[at - 1].exam_date, grade: finalOf(same[at - 1]).grade };
  } else if (x.progression) before = { date: x.progression.old_date, grade: x.progression.old_grade };
  const trend = before && g != null && (g > before.grade ? "Degré plus élevé qu'à l'examen précédent" : g < before.grade ? "Degré plus bas qu'à l'examen précédent" : "Degré stable");
  const probs = ai.stage?.probs?.map((s) => s.p), warnings = ai.quality?.warnings || [];
  const meaning = vague ? "L'analyse n'a pas donné de degré fiable pour cette image." : g == null ? "Le degré n'a pas été précisé." : g === 0 ? "Aucun signe de la maladie n'a été détecté sur cette image." : MEANING[g];
  const advice = vague ? "Faites vérifier cette image par un médecin." : g == null ? "Demandez à votre médecin d'expliquer ce résultat." : NEXT[g];
  const spots = (s) => `${s.count} (${num(s.area)} %)`;
  // Le patient lit une phrase simple si le résultat est peu fiable ; les mesures de l'analyse sont réservées au médecin
  const cautions = f.reviewed ? [] : [!vague && u.level === "élevée" && "Cette image est difficile à analyser. Demandez la vérification du médecin.",
    warnings.length > 0 && "La photo semble de mauvaise qualité : le résultat est moins fiable. Essayez avec une photo plus nette."].filter(Boolean);
  const analysis = forPatient ? "" : `${h2("Analyse détaillée de l'image")}<div class="two"><table>
${row("Proposition de l'IA", `${tr(e.ai_detected ? "Rétinopathie présente" : "Pas de rétinopathie")}, ${e.ai_discordant ? tr("modèles discordants") : degree(e.ai_grade)}`)}
${row("Score de détection", `${pct(ai.probability)} (${tr("seuil")} ${pct(ai.threshold, 0)})`)}${row("Fiabilité de l'analyse", RELIABILITY[u.level])}
${ai.stability ? row("Stabilité", tr("même réponse pour {a} orientations de l'image sur {n}", { a: ai.stability.agree, n: ai.stability.n })) : ""}
${x.lesions ? row("Taches claires (part de l'image)", spots(x.lesions.bright)) + row("Taches sombres (part de l'image)", spots(x.lesions.dark)) : ""}
${x.macula?.suspected ? row("Macula", "Taches claires proches du centre : à vérifier par un examen spécialisé (OCT)") : ""}</table>
${probs ? `<div class="bars keep"><small>${tr("Répartition de l'analyse entre les degrés")}</small>${probs.map((v, i) => `<div><span>${i} · ${name(i)}</span><i style="--w:${(v * 100).toFixed(1)}%;--c:${GRADES[i].color}"></i><b>${pct(v, 0)}</b></div>`).join("")}</div>` : ""}</div>
<p class="muted">${e.status === "corrected" ? `<b>${tr("Le médecin a corrigé l'analyse automatique : c'est sa conclusion qui compte.")}</b> ` : ""}${tr("Une rétinopathie est signalée quand le score atteint le seuil. Le score n'est pas la probabilité d'être malade.")}${x.lesions ? ` ${tr("Le comptage des taches est expérimental et n'a pas de valeur clinique établie.")}` : ""}</p>
${u.reasons.length || warnings.length ? `<div class="note"><b>${tr("Points à vérifier")}</b><ul>${[...u.reasons, ...warnings].map((r) => `<li>${esc(tr(r))}</li>`).join("")}</ul></div>` : ""}`;
  return `<!doctype html><html lang="${htmlLang()}" dir="${dir()}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${tr("Compte rendu")} ${esc(p.code)} ${esc(e.exam_date)}</title><style>${CSS}</style></head><body><table class="page"><thead><tr><td></td></tr></thead><tbody><tr><td>
<div class="head">${LOGO}<div><b>${esc(e.clinic || "RetinaScan")}</b><small>${tr("Dépistage de la rétinopathie diabétique")}</small></div><div class="ref"><small>${tr("Compte rendu n°")} <span dir="ltr">RS-${String(e.id).padStart(5, "0")}</span><br>${tr("Édité le")} ${esc(new Date().toLocaleDateString(locale()))}</small></div></div>
<h1>${tr("Compte rendu d'examen du fond d'œil")}</h1>
<span class="state ${f.reviewed ? "ok" : ""}">${f.reviewed ? `${tr(e.status === "validated" ? "Validé par" : "Corrigé par")} ${esc(e.reviewed_by)}, ${esc(dtFr(e.reviewed_at))}` : tr("Analyse automatique, pas encore vérifiée par un médecin")}</span>
<div class="two"><div>${h2("Patient")}<table>${row("Nom", p.name || "–")}${row("Identifiant patient", p.code)}${row("Année de naissance", p.birth_year || "–")}${row("Diabète", p.diabetes || "Non précisé")}${row("Diabétique depuis", p.diabetes_since)}</table></div>
<div>${h2("Examen")}<table>${row("Date", dFr(e.exam_date))}${row("Œil", e.eye)}${row("Type d'examen", "Photographie du fond d'œil")}${row("Qualité de la photo", warnings.length ? "À vérifier" : "Correcte")}</table></div></div>
${h2("Conclusion")}<div class="result" style="--g:${vague || g == null ? "#d9962b" : GRADES[g].color}"><strong>${verdict}</strong><p>${tr("Degré")} : <b>${degree(g)}</b></p><p>${tr(meaning)}</p>
<div class="scale">${GRADES.map((c, i) => `<div class="${i === g ? "on" : ""}" style="--c:${c.color}"><b>${i}</b>${name(i)}</div>`).join("")}</div></div>
<div class="keep">${h2("Images")}<div class="imgs">${fig(orig, "Image analysée", "Photographie du fond d'œil utilisée pour l'analyse.")}${fig(cam, "Zones importantes pour l'analyse", "Les couleurs chaudes montrent les zones qui ont le plus compté. Ce n'est pas la preuve d'une lésion.")}</div></div>
${analysis}<div class="keep">${h2("Évolution")}${before ? `<table>${row("Examen précédent (même œil)", `${dFr(before.date)}, ${tr("degré")} ${degree(before.grade)}`)}${row("Examen actuel", `${dFr(e.exam_date)}, ${tr("degré")} ${degree(g)}`)}${row("Comparaison", trend)}</table>` : `<p>${tr("Aucun examen précédent du même œil avec un degré connu.")}</p>`}</div>
${h2("Conduite à tenir")}<div class="keep"><p><b>${tr(advice)}</b></p>${forPatient ? cautions.map((c) => `<div class="note">${tr(c)}</div>`).join("") : ""}<table>${row("Prochain contrôle", e.followup ? dFr(e.followup.due_date) : "À fixer avec le médecin")}${e.followup?.note ? `<tr><th>${tr("Consigne du médecin")}</th><td>${esc(e.followup.note)}</td></tr>` : ""}</table>
<p>${tr("Un bon équilibre de la glycémie et de la tension aide à protéger la rétine.")}</p></div><p class="urgent"><b>${tr("Consultez en urgence")}</b> ${tr("en cas de baisse soudaine de la vue, de douleur, d'éclairs, de taches noires ou d'un voile devant l'œil.")}</p>
${f.reviewed || notes.length ? h2("Observations du médecin") + (notes.length ? notes.map((n) => `<div class="note"><b>${esc(n.d)}</b> <small>${esc(dtFr(n.t))}</small><div dir="auto">${esc(n.x)}</div></div>`).join("") : `<p>${tr("Aucune observation.")}</p>`) : ""}
<div class="keep">${h2("Comprendre les degrés")}<table class="guide">${GRADES.map((c, i) => `<tr class="${i === g ? "on" : ""}"><th>${i} · ${name(i)}</th><td>${tr(i ? MEANING[i] : "Aucun signe visible de la maladie.")}</td></tr>`).join("")}</table></div>
<div class="keep">${h2("Méthode et limites")}<ul><li>${tr("L'image est analysée par un programme entraîné sur des photographies de fond d'œil (base APTOS 2019).")}</li><li>${tr("L'analyse peut se tromper et manquer une maladie. Ce résultat n'est pas un diagnostic.")}</li><li>${tr("L'œdème de la macula et les autres maladies de l'œil ne sont pas recherchés.")}</li></ul></div>
${f.reviewed ? `<div class="sign"><div><small>${tr("Médecin")}</small><br><b>${esc(e.reviewed_by)}</b><br>${esc(dtFr(e.reviewed_at))}</div><div><small>${tr("Signature et cachet")}</small>${detail.signature || detail.stamp ? `<p class="ink">${[["signature", "Signature"], ["stamp", "Cachet"]].map(([k, t]) => (detail[k] ? `<img src="${detail[k]}" alt="${tr(t)}">` : "")).join("")}</p>` : ""}</div></div>` : ""}
</td></tr></tbody><tfoot><tr><td></td></tr></tfoot></table>
</body></html>`;
}

export function downloadReport(html, name) {
  const url = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Imprime un bloc de l'écran avec la mise en page des comptes rendus ; les éléments data-noprint sont retirés
export function printPage(node, title, code, clinic) {
  const copy = node.cloneNode(true);
  copy.querySelectorAll("[data-noprint]").forEach((x) => x.remove());
  document.getElementById("report-print")?.remove();
  const f = document.createElement("iframe");
  f.id = "report-print"; f.title = "PDF"; f.setAttribute("aria-hidden", "true");
  f.srcdoc = `<!doctype html><html lang="${htmlLang()}" dir="${dir()}"><head><meta charset="utf-8"><title>${esc(title)} ${esc(code)}</title><style>${CSS}
h3{font-size:15px;margin:19px 0 7px;padding-bottom:5px;border-bottom:2px solid #12143a;break-after:avoid}.eyes{display:grid;grid-template-columns:1fr 1fr;gap:12px}.eyes div{padding:11px 15px;border-radius:10px;border-inline-start:6px solid var(--g);background:#f1f2fb;break-inside:avoid}.flat th{width:auto}</style></head>
<body><table class="page"><thead><tr><td></td></tr></thead><tbody><tr><td><div class="head">${LOGO}<div><b>${esc(clinic || "RetinaScan")}</b><small>${esc(title)}</small></div><div class="ref"><small>${tr("Édité le")} ${esc(new Date().toLocaleDateString(locale()))}</small></div></div>${copy.innerHTML}</td></tr></tbody><tfoot><tr><td></td></tr></tfoot></table></body></html>`;
  f.onload = () => { f.contentWindow.focus(); f.contentWindow.print(); };
  document.body.appendChild(f);
}
