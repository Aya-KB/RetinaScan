import { useEffect, useId, useMemo, useState } from "react";
import { GRADES, reducedMotion } from "./shared.js";

// Fond d'œil dessiné en SVG (illustration schématique, pas une vraie photo) : les vaisseaux se tracent, le sang circule,
// et les lésions typiques de chaque stade apparaissent.
const DISC = [188, 292], MACULA = [372, 306];
const TRUNKS = [   // artère ou veine, puis courbe de Bézier partant de la papille
  ["a", [190, 288], [204, 190], [330, 128], [520, 200]], ["v", [193, 286], [184, 160], [340, 84], [548, 176]],
  ["a", [190, 298], [206, 400], [330, 476], [516, 404]], ["v", [186, 299], [186, 424], [338, 520], [544, 436]],
  ["a", [186, 287], [168, 220], [128, 168], [78, 132]], ["v", [181, 289], [150, 244], [96, 214], [26, 218]],
  ["a", [186, 298], [166, 366], [128, 424], [82, 470]], ["v", [181, 296], [150, 340], [98, 378], [30, 380]],
  ["v", [189, 285], [196, 180], [226, 100], [252, 18]], ["a", [189, 300], [198, 410], [226, 500], [250, 584]],
];
const DOTS = [[300, 214], [436, 262], [330, 398], [452, 368], [262, 356], [396, 206], [286, 262]];
const BLOTS = [[318, 176, 11], [470, 300, 9], [292, 430, 13], [420, 440, 10], [118, 236, 9]];
const MORE_BLOTS = [[404, 150, 14], [492, 236, 10], [356, 462, 15], [120, 400, 13], [146, 168, 12], [246, 128, 10], [498, 350, 12], [222, 470, 11]];
const EXUDATES = [[424, 330, 5], [436, 342, 4], [418, 348, 3.5], [440, 322, 3], [406, 356, 4], [428, 358, 3], [334, 244, 3.5], [344, 236, 4.5], [352, 246, 3]];

const at = ([a, b, c, d], t) => [0, 1].map((k) => (1 - t) ** 3 * a[k] + 3 * (1 - t) ** 2 * t * b[k] + 3 * (1 - t) * t * t * c[k] + t ** 3 * d[k]);
const line = (pts) => "M" + pts.map((p) => p.map((v) => v.toFixed(1)).join(" ")).join("L");
const far = (p, q, r) => Math.hypot(p[0] - q[0], p[1] - q[1]) > r;

function buildVessels() {
  let s = 7;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };      // toujours le même dessin
  const out = [];
  const branch = (kind, p, angle, len, width, delay, depth) => {
    const pts = [p], bend = (rnd() - 0.5) * 0.12, n = Math.round(len / 7);
    let a = angle;
    for (let i = 0; i < n; i++) {
      a += bend + (rnd() - 0.5) * 0.2;
      const q = pts[pts.length - 1], next = [q[0] + Math.cos(a) * 7, q[1] + Math.sin(a) * 7];
      if (!far(next, MACULA, 46)) break;                                          // la macula n'a pas de vaisseaux
      pts.push(next);
      if (depth && i > 4 && i % 6 === 0) branch(kind, next, a + (rnd() > 0.5 ? 1 : -1) * (0.5 + rnd() * 0.4), len * 0.5, width * 0.6, delay + 0.12, depth - 1);
    }
    if (pts.length > 2) out.push({ kind, d: line(pts), width, delay });
  };
  TRUNKS.forEach(([kind, ...b]) => {
    const pts = Array.from({ length: 41 }, (_, i) => { const p = at(b, i / 40); return i ? [p[0] + Math.sin(i * 0.9 + b[3][0]) * 1.8, p[1] + Math.cos(i * 0.8 + b[3][1]) * 1.8] : p; });
    const w = kind === "v" ? 6.2 : 4.4;
    for (let k = 0; k < 5; k++) out.push({ kind, d: line(pts.slice(k * 8, k * 8 + 9)), width: w * (1 - k * 0.155), delay: 0.35 + k * 0.16 });
    for (let i = 11; i < 39; i += 6) {
      const t = Math.atan2(pts[i + 1][1] - pts[i - 1][1], pts[i + 1][0] - pts[i - 1][0]);
      branch(kind, pts[i], t + (((i - 11) / 6) % 2 ? 1 : -1) * (0.5 + rnd() * 0.25), 70 + rnd() * 60, 2.7 - i * 0.03, 0.55 + (i / 40) * 0.8, 1);
    }
    if (kind === "a") out.push({ kind: "flow", d: line(pts), delay: rnd() * 3 });
  });
  return out;
}

export default function Retina({ stage = 0, className = "" }) {
  const vessels = useMemo(buildVessels, []);
  const id = useId().replace(/:/g, ""), url = (n) => `url(#${id}${n})`;       // identifiants propres à chaque dessin
  const spots = (list, cls, on, base = 0) => list.map(([x, y, r = 3.4], i) => (
    <ellipse key={`${cls}${i}`} cx={x} cy={y} rx={cls === "blot" ? r * 1.5 : r} ry={cls === "blot" ? r * (1.05 + (i % 3) * 0.2) : r} transform={`rotate(${i * 47} ${x} ${y})`} fill={cls === "blot" ? url("blot") : undefined} className={`lesion ${cls} ${on ? "on" : ""}`} style={{ transitionDelay: `${on ? base + i * 0.05 : 0}s` }} />
  ));
  return (
    <svg className={`retina ${className}`} viewBox="0 0 600 600" role="img" aria-label={`Illustration d'un fond d'œil, stade ${stage} : ${GRADES[stage].name}`}>
      <defs>
        <radialGradient id={`${id}bg`} cx="46%" cy="45%" r="58%"><stop offset="0" stopColor="#f29a52" /><stop offset=".5" stopColor="#dd6a31" /><stop offset=".84" stopColor="#a93a1d" /><stop offset="1" stopColor="#5f1713" /></radialGradient>
        <radialGradient id={`${id}mac`}><stop offset="0" stopColor="#6d1c10" stopOpacity=".85" /><stop offset=".45" stopColor="#8d2c14" stopOpacity=".45" /><stop offset="1" stopColor="#a93a1d" stopOpacity="0" /></radialGradient>
        <radialGradient id={`${id}glow`}><stop offset="0" stopColor="#ffe2a0" stopOpacity=".7" /><stop offset="1" stopColor="#ffb066" stopOpacity="0" /></radialGradient>
        <radialGradient id={`${id}disc`}><stop offset="0" stopColor="#fffbe6" /><stop offset=".55" stopColor="#ffe3a1" /><stop offset="1" stopColor="#f7b163" /></radialGradient>
        <radialGradient id={`${id}blot`}><stop offset=".35" stopColor="#5e0b0b" /><stop offset=".75" stopColor="#6b0d0d" stopOpacity=".75" /><stop offset="1" stopColor="#7d1410" stopOpacity="0" /></radialGradient>
        <clipPath id={`${id}clip`}><circle cx="300" cy="300" r="288" /></clipPath>
      </defs>
      <g clipPath={url("clip")}>
        <rect width="600" height="600" fill={url("bg")} />
        <circle cx={MACULA[0]} cy={MACULA[1]} r="82" fill={url("mac")} />
        <circle cx={DISC[0]} cy={DISC[1]} r="104" fill={url("glow")} />
        <ellipse cx={DISC[0]} cy={DISC[1]} rx="35" ry="40" fill={url("disc")} />
        {vessels.map((v, i) => <path key={i} d={v.d} pathLength="1" className={`vessel ${v.kind}`} style={{ strokeWidth: v.width, animationDelay: `${v.delay}s` }} />)}
        {spots(EXUDATES, "exudate", stage >= 2)}
        {spots(DOTS, "micro", stage >= 1)}
        {spots(BLOTS, "blot", stage >= 2)}
        {spots(MORE_BLOTS, "blot", stage >= 3)}
        <g className={`lesion newv ${stage >= 4 ? "on" : ""}`}>
          {Array.from({ length: 11 }, (_, i) => {
            const a = (i / 11) * Math.PI * 2, p = (r, o) => `${(DISC[0] + Math.cos(a + o) * r).toFixed(1)} ${(DISC[1] + Math.sin(a + o) * r).toFixed(1)}`;
            return <path key={i} d={`M${p(12, 0)}Q${p(40, 0.7)} ${p(48, 0.05)}T${p(74 + (i % 3) * 9, 0.35)}`} />;
          })}
          <path className="pool" d="M344 504L448 499Q444 541 398 545Q352 545 344 504Z" />
        </g>
      </g>
    </svg>
  );
}

const SIGNS = ["Vaisseaux réguliers, aucune lésion visible.", "Des microanévrismes apparaissent : de minuscules points rouges.",
  "Des hémorragies et des dépôts jaunes, les exsudats, s'ajoutent.", "Les hémorragies touchent toute la rétine.",
  "De nouveaux vaisseaux, fragiles, se forment et peuvent saigner."];

// Écran d'accueil : la rétine et ses cinq stades, qui défilent jusqu'à ce que l'utilisateur en choisisse un
export function RetinaStages({ title, text }) {
  const [stage, setStage] = useState(0);
  const [auto, setAuto] = useState(() => !reducedMotion());
  const [tilt, setTilt] = useState([0, 0]);
  useEffect(() => {
    if (!auto) return;
    const t = setInterval(() => setStage((s) => (s + 1) % 5), 3800);
    return () => clearInterval(t);
  }, [auto]);
  const follow = (e) => {
    if (reducedMotion()) return;
    const b = e.currentTarget.getBoundingClientRect();
    setTilt([((e.clientX - b.left) / b.width - 0.5) * 22, ((e.clientY - b.top) / b.height - 0.5) * 22]);
  };
  return (
    <section className="stage-hero" onPointerMove={follow} onPointerLeave={() => setTilt([0, 0])}>
      <div className="stage-text">
        <h1>{title}</h1>
        <p>{text}</p>
        <div className="stage-list" role="group" aria-label="Voir un stade de la maladie">
          {GRADES.map((g, i) => (
            <button key={g.name} type="button" aria-pressed={i === stage} className={i === stage ? "on" : ""} style={{ "--g": g.color }} onClick={() => { setAuto(false); setStage(i); }}>
              <b>{i}</b><span>{g.name}<small><em>{SIGNS[i]}</em></small></span>
            </button>
          ))}
        </div>
        <p className="stage-note">Illustration schématique.</p>
      </div>
      <div className="eye"><div className="eye-move" style={{ transform: `translate(${tilt[0]}px,${tilt[1]}px)` }}><Retina stage={stage} /></div></div>
    </section>
  );
}
