import { pct } from "./shared.js";
import { tr } from "./lang.js";

// Affichage de la localisation : zones d'attention du modèle (fiables en tant que « où il regarde »)
// et taches candidates, contournées une par une (traitement d'image classique, non validé cliniquement).
const path = (c) => (c.poly?.length > 2 ? `M${c.poly.map((p) => p.join(" ")).join("L")}Z` : `M${c.x - c.r} ${c.y}a${c.r} ${c.r} 0 1 0 ${2 * c.r} 0a${c.r} ${c.r} 0 1 0 ${-2 * c.r} 0`);
export function LesionsImage({ src, lesions, macula, showAtt, showCand, style }) {
  const att = lesions?.attention || [], bright = lesions?.bright || [], dark = lesions?.dark || [];
  return (
    <div className="les-box" style={style}>
      <img src={src} alt="Image analysée avec zones repérées" />
      <svg viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">
        {showAtt && att.map((z) => (
          <g key={z.label}>
            <rect x={z.x} y={z.y} width={z.w} height={z.h} fill="none" stroke="#fff" strokeWidth="2" vectorEffect="non-scaling-stroke" />
            <text x={z.x + 0.008} y={Math.max(z.y - 0.012, 0.035)} fontSize="0.036" fill="#fff">{z.label}</text>
          </g>
        ))}
        {showCand && [[bright, "#ffe100"], [dark, "#00e6ff"]].map(([list, color]) => list.map((c, i) => <path key={color + i} d={path(c)} fill={color} fillOpacity="0.28" stroke={color} strokeWidth="1.5" vectorEffect="non-scaling-stroke" />))}
        {showCand && macula && <circle cx={macula.x} cy={macula.y} r={macula.r} fill="none" stroke="#fff" strokeWidth="1.5" strokeDasharray="6 5" vectorEffect="non-scaling-stroke" />}
      </svg>
    </div>
  );
}

export function LesionsControls({ lesions, showAtt, setShowAtt, showCand, setShowCand }) {
  if (!lesions) return null;
  const att = lesions.attention || [];
  return (
    <div className="les-controls">
      <label><input type="checkbox" checked={showAtt} onChange={(e) => setShowAtt(e.target.checked)} /> Zones d'attention du modèle (cadres blancs)</label>
      <label>
        <input type="checkbox" checked={showCand} onChange={(e) => setShowCand(e.target.checked)} />
        <span>{tr("Taches repérées : {b} claires (jaune), {d} sombres (cyan)", { b: lesions.bright_count, d: lesions.dark_count })}</span>
      </label>
      {att.length > 0 ? (
        <ul>
          {att.map((z) => (
            <li key={z.label}><b>{z.label}</b>{tr(" : zone « {w} », environ {p} de l'attention du modèle", { w: tr(z.where), p: pct(z.share, 0) })}</li>
          ))}
        </ul>
      ) : <p className="small">Aucune zone d'attention calculée (modèle indisponible).</p>}
      <p className="small">
        Les zones d'attention montrent où le modèle regarde, pas ce qu'il y voit. Les taches viennent d'un traitement d'image classique, non validé : il peut marquer des reflets, des vaisseaux ou des cicatrices de laser, et il manque les plus petites lésions. Seul un spécialiste peut les identifier.
      </p>
    </div>
  );
}
