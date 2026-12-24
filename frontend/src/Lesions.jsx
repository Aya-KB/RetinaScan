// Affichage de la localisation : zones d'attention du modèle (fiables en tant que « où il regarde »)
// et candidats expérimentaux (méthode classique non validée, désactivés par défaut).
export function LesionsImage({ src, lesions, showAtt, showCand, style }) {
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
        {showCand && bright.map((c, i) => <circle key={`b${i}`} cx={c.x} cy={c.y} r={c.r + 0.01} fill="none" stroke="#ffe100" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />)}
        {showCand && dark.map((c, i) => <circle key={`d${i}`} cx={c.x} cy={c.y} r={c.r + 0.01} fill="none" stroke="#00e6ff" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />)}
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
        <input type="checkbox" checked={showCand} onChange={(e) => setShowCand(e.target.checked)} /> Candidats expérimentaux, non validés :{" "}
        {lesions.bright_count} taches claires (jaune), {lesions.dark_count} taches sombres (cyan)
      </label>
      {att.length > 0 ? (
        <ul>
          {att.map((z) => (
            <li key={z.label}><b>{z.label}</b> : région « {z.where} » de l'image, environ {Math.round(z.share * 100)} % de l'attention du modèle</li>
          ))}
        </ul>
      ) : <p className="small">Aucune zone d'attention calculée (modèle indisponible).</p>}
      <p className="small">
        Les zones d'attention montrent où le modèle regarde, pas ce qu'il y voit. Les candidats viennent d'un traitement d'image classique : ils peuvent
        marquer des vaisseaux ou manquer de vraies lésions. Ce n'est pas une détection de lésions validée ; seul un spécialiste peut les identifier.
      </p>
    </div>
  );
}
