import { tr } from "./lang.js";
import { useEffect, useId, useRef, useState } from "react";
import { GRADES, reducedMotion } from "./shared.js";

// Fond d'œil peint sur canvas (illustration schématique, pas une vraie photo) : fond et vaisseaux sont peints, puis le sang
// circule et les lésions typiques de chaque stade apparaissent dans un calque SVG. Repère commun : 600 × 600.
const DISC = [186, 292], MACULA = [374, 306], RES = 1100;
const TRUNKS = [   // artère ou veine, puis courbe de Bézier partant de la papille
  ["v", [190, 280], [186, 150], [336, 82], [566, 176]], ["a", [180, 284], [206, 184], [330, 134], [548, 226]],
  ["v", [186, 304], [190, 436], [336, 522], [560, 430]], ["a", [178, 300], [212, 398], [326, 462], [540, 380]],
  ["v", [182, 284], [150, 232], [96, 196], [16, 206]], ["a", [174, 288], [140, 250], [92, 232], [14, 262]],
  ["v", [180, 302], [150, 350], [100, 398], [26, 398]], ["a", [174, 298], [136, 330], [92, 346], [14, 342]],
  ["a", [184, 280], [188, 190], [214, 92], [262, 8]], ["a", [182, 306], [186, 410], [212, 504], [256, 592]],
];
const DOTS = [[300, 222], [436, 262], [330, 392], [452, 360], [268, 352], [396, 214], [292, 262]];
const BLOTS = [[318, 184, 10], [474, 296, 8], [292, 424, 12], [420, 434, 9], [120, 238, 8]];
const MORE_BLOTS = [[404, 158, 13], [492, 238, 9], [356, 470, 14], [118, 372, 12], [140, 170, 11], [246, 120, 9], [504, 346, 11], [222, 470, 10]];
const EXUDATES = [[424, 330, 4.5], [436, 342, 3.6], [418, 348, 3], [440, 322, 2.6], [406, 356, 3.4], [428, 358, 2.6], [334, 244, 3], [344, 236, 3.8], [352, 246, 2.6]];

const at = ([a, b, c, d], t) => [0, 1].map((k) => (1 - t) ** 3 * a[k] + 3 * (1 - t) ** 2 * t * b[k] + 3 * (1 - t) * t * t * c[k] + t ** 3 * d[k]);
const line = (pts) => "M" + pts.map((p) => p.map((v) => v.toFixed(1)).join(" ")).join("L");
const random = (seed) => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };   // toujours le même dessin

function buildVessels() {
  const rnd = random(11), out = [];
  const add = (kind, pts, w0, w1, start, dur) => out.push({ kind, pts, w0, w1, start, dur });
  const branch = (kind, p, angle, side, len, width, start, depth) => {
    const pts = [p], n = Math.round(len / 5), phase = rnd() * 6;
    let a = angle;
    for (let i = 0; i < n; i++) {
      a += -side * 0.012 + Math.sin(i * 0.33 + phase) * 0.05 + (rnd() - 0.5) * 0.07;
      const q = pts[pts.length - 1], next = [q[0] + Math.cos(a) * 5, q[1] + Math.sin(a) * 5];
      if (Math.hypot(next[0] - MACULA[0], next[1] - MACULA[1]) < 44) break;       // la macula n'a pas de vaisseaux
      pts.push(next);
      if (depth && i > 6 && i % 11 === 0) { const s = rnd() > 0.5 ? 1 : -1; branch(kind, next, a + s * (0.45 + rnd() * 0.3), s, len * 0.5, width * 0.6, start + 0.15, depth - 1); }
    }
    add(kind, pts, width, width * 0.35, start, 0.6);
  };
  TRUNKS.forEach(([kind, ...b], k) => {
    const pts = Array.from({ length: 81 }, (_, i) => { const p = at(b, i / 80), m = Math.min(1, i / 14) * 2.6; return [p[0] + Math.sin(i * 0.23 + k * 2) * m, p[1] + Math.cos(i * 0.19 + k) * m]; });
    add(kind, pts, kind === "v" ? 5.6 : 3.7, kind === "v" ? 2.2 : 1.5, 0.3, 1);
    for (let i = 20, s = k % 2 ? 1 : -1; i < 74; i += 13, s = -s) {
      const t = Math.atan2(pts[i + 2][1] - pts[i - 2][1], pts[i + 2][0] - pts[i - 2][0]);
      branch(kind, pts[i], t + s * (0.42 + rnd() * 0.25), s, 90 + rnd() * 90, (kind === "v" ? 2.3 : 1.8) * (1 - i / 170), 0.3 + i / 80, 1);
    }
  });
  return out;
}
const VESSELS = buildVessels();
const FLOWS = VESSELS.filter((v) => v.kind === "a" && v.w0 > 3).map((v) => line(v.pts));

// Contour de la photo : un cercle et la petite encoche de repérage des rétinographes
function outline(c) {
  c.beginPath(); c.arc(300, 300, 288, 0, Math.PI * 2); c.closePath();
  c.save(); c.translate(300, 300); c.rotate(-0.72); c.roundRect(270, -17, 33, 34, 6); c.restore();
}
function newCanvas() {
  const el = document.createElement("canvas"); el.width = el.height = RES;
  const c = el.getContext("2d"); c.scale(RES / 600, RES / 600); c.lineCap = c.lineJoin = "round";
  return [el, c];
}
let base = null;
function paintBase() {       // peint une seule fois, puis recopié
  if (base) return base;
  const [el, c] = newCanvas(), rnd = random(5);
  const glow = (x, y, r, stops) => { const g = c.createRadialGradient(x, y, 0, x, y, r); stops.forEach(([o, k]) => g.addColorStop(o, k)); c.fillStyle = g; c.fillRect(0, 0, 600, 600); };
  outline(c); c.clip();
  c.fillStyle = "#b84a16"; c.fillRect(0, 0, 600, 600);
  glow(285, 270, 360, [[0, "#ea8a3f"], [0.45, "#d96c27"], [0.8, "#b84c17"], [1, "#8c2f10"]]);
  const soft = "filter" in c;
  if (soft) {
    c.filter = "blur(20px)";                                                       // vaisseaux profonds de la choroïde
    for (let i = 0; i < 46; i++) {
      const a = rnd() * 6.28, r = 90 + rnd() * 210, x = 300 + Math.cos(a) * r, y = 300 + Math.sin(a) * r;
      c.strokeStyle = i % 2 ? "rgba(255,170,90,.2)" : "rgba(120,26,8,.2)"; c.lineWidth = 6 + rnd() * 12;
      c.beginPath(); c.moveTo(x, y); c.quadraticCurveTo(x + (rnd() - 0.5) * 120, y + (rnd() - 0.5) * 120, x + (rnd() - 0.5) * 190, y + (rnd() - 0.5) * 190); c.stroke();
    }
    c.filter = "blur(14px)"; c.strokeStyle = "rgba(255,216,160,.34)"; c.lineWidth = 26;   // reflet des fibres nerveuses
    TRUNKS.slice(0, 4).forEach(([, ...b]) => { c.beginPath(); for (let i = 4; i < 48; i++) { const p = at(b, i / 80); c.lineTo(p[0] + 8, p[1] + (p[1] < 292 ? 12 : -12)); } c.stroke(); });
    c.filter = "none";
  }
  for (let i = 0; i < 7000; i++) {                                                 // grain de l'épithélium
    c.fillStyle = i % 2 ? "rgba(255,190,120,.055)" : "rgba(90,18,4,.055)";
    c.beginPath(); c.arc(rnd() * 600, rnd() * 600, 0.6 + rnd() * 2.6, 0, 6.3); c.fill();
  }
  glow(MACULA[0], MACULA[1], 92, [[0, "rgba(96,20,6,.82)"], [0.3, "rgba(120,30,8,.5)"], [1, "rgba(150,45,12,0)"]]);
  glow(MACULA[0] + 4, MACULA[1] - 3, 7, [[0, "rgba(255,214,170,.55)"], [1, "rgba(255,214,170,0)"]]);
  glow(DISC[0], DISC[1], 120, [[0, "rgba(255,206,130,.75)"], [0.4, "rgba(255,180,100,.3)"], [1, "rgba(255,170,90,0)"]]);
  c.save(); c.translate(DISC[0], DISC[1]); c.scale(1, 1.17);
  const d = c.createRadialGradient(5, 0, 4, 0, 0, 40);
  [[0, "#fffdf0"], [0.34, "#fff0bd"], [0.52, "#ffcf83"], [0.88, "#f79a58"], [1, "rgba(240,130,70,0)"]].forEach(([o, k]) => d.addColorStop(o, k));
  c.fillStyle = d; c.beginPath(); c.arc(0, 0, 40, 0, 6.3); c.fill(); c.restore();
  glow(300, 300, 296, [[0, "rgba(60,8,2,0)"], [0.76, "rgba(60,8,2,0)"], [0.93, "rgba(60,8,2,.32)"], [1, "rgba(40,4,2,.72)"]]);
  base = el;
  return el;
}

export default function Retina({ stage = 0, className = "" }) {
  const back = useRef(null), front = useRef(null);
  const id = useId().replace(/:/g, "");
  useEffect(() => {
    const ctx = [back, front].map((r) => { r.current.width = r.current.height = RES; const c = r.current.getContext("2d"); return c; });
    ctx[0].drawImage(paintBase(), 0, 0);
    const c = ctx[1];
    c.scale(RES / 600, RES / 600); c.lineCap = c.lineJoin = "round"; outline(c); c.clip();
    const done = VESSELS.map(() => 0);
    const draw = (sec) => {                                                        // les vaisseaux poussent depuis la papille
      let left = false;
      VESSELS.forEach((v, i) => {
        const n = v.pts.length - 1, goal = Math.min(n, Math.floor(((sec - v.start) / v.dur) * n));
        c.strokeStyle = v.kind === "v" ? "#8f1d10" : "#bb3a1c";
        for (; done[i] < goal; done[i]++) {
          c.lineWidth = v.w0 + (v.w1 - v.w0) * (done[i] / n);
          c.beginPath(); c.moveTo(...v.pts[done[i]]); c.lineTo(...v.pts[done[i] + 1]); c.stroke();
          if (done[i] === n - 1 && v.w0 > 3) {                                     // reflet central des gros vaisseaux
            c.save(); c.strokeStyle = v.kind === "a" ? "rgba(255,196,140,.6)" : "rgba(230,120,80,.42)"; c.lineWidth = v.kind === "a" ? 0.9 : 1.1;
            c.beginPath(); v.pts.slice(6, 62).forEach((p) => c.lineTo(p[0] - 0.4, p[1] - 0.5)); c.stroke(); c.restore();
          }
        }
        left ||= done[i] < n;
      });
      return left;
    };
    if (reducedMotion()) return void draw(99);
    const t0 = performance.now();
    let frame = requestAnimationFrame(function step(t) { if (draw((t - t0) / 1000)) frame = requestAnimationFrame(step); });
    return () => cancelAnimationFrame(frame);
  }, []);
  const spots = (list, cls, on) => list.map(([x, y, r = 2.7], i) => (
    <ellipse key={`${cls}${i}`} cx={x} cy={y} rx={cls === "blot" ? r * 1.5 : r} ry={cls === "blot" ? r * (1.05 + (i % 3) * 0.2) : r} transform={`rotate(${i * 47} ${x} ${y})`}
      fill={cls === "blot" ? `url(#${id}blot)` : undefined} className={`lesion ${cls} ${on ? "on" : ""}`} style={{ transitionDelay: `${on ? i * 0.05 : 0}s` }} />
  ));
  return (
    <div className={`retina ${className}`} role="img" aria-label={tr("Illustration d'un fond d'œil, stade {n} : {s}", { n: stage, s: tr(GRADES[stage].name) })}>
      <canvas ref={back} /><canvas ref={front} className="vessels" />
      <svg viewBox="0 0 600 600" aria-hidden="true">
        <defs><radialGradient id={`${id}blot`}><stop offset=".3" stopColor="#5e0b0b" stopOpacity=".95" /><stop offset=".7" stopColor="#6b0d0d" stopOpacity=".72" /><stop offset="1" stopColor="#7d1410" stopOpacity="0" /></radialGradient></defs>
        {FLOWS.map((d, i) => <path key={i} d={d} pathLength="1" className="flow" style={{ animationDelay: `${1.2 + i * 0.45}s` }} />)}
        {spots(EXUDATES, "exudate", stage >= 2)}{spots(DOTS, "micro", stage >= 1)}{spots(BLOTS, "blot", stage >= 2)}{spots(MORE_BLOTS, "blot", stage >= 3)}
        <g className={`lesion newv ${stage >= 4 ? "on" : ""}`}>
          {Array.from({ length: 13 }, (_, i) => {
            const a = (i / 13) * Math.PI * 2, p = (r, o) => `${(DISC[0] + Math.cos(a + o) * r).toFixed(1)} ${(DISC[1] + Math.sin(a + o) * r).toFixed(1)}`;
            return <path key={i} d={`M${p(20, 0)}Q${p(38, 0.6)} ${p(46, 0.05)}T${p(62 + (i % 3) * 9, 0.3)}`} />;
          })}
          <path className="pool" d="M282 500L376 496Q372 534 330 538Q290 536 282 500Z" />
        </g>
      </svg>
    </div>
  );
}

const SIGNS = ["Vaisseaux réguliers, aucune lésion visible.", "Des microanévrismes apparaissent : de minuscules points rouges.",
  "Des hémorragies et des dépôts jaunes, les exsudats, s'ajoutent.", "Les hémorragies touchent toute la rétine.",
  "De nouveaux vaisseaux, fragiles, se forment et peuvent saigner."];

// Repères affichés sur la rétine de l'accueil : ce qu'il faut regarder à chaque stade
const MARKS = [
  [["Papille", 186, 292, "l"], ["Macula", 374, 306, "l"]],
  [["Microanévrismes", 268, 352, "l"]],
  [["Exsudats", 342, 241, "l"], ["Hémorragie", 292, 424, "l"]],
  [["Hémorragies", 246, 120, "l"], ["Hémorragies", 222, 470, "l"]],
  [["Néovaisseaux", 214, 236, "l"], ["Saignement", 304, 514, "l"]],
];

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
      <div className="eye">
        <div className="ring"><svg viewBox="0 0 600 600" aria-hidden="true"><circle cx="300" cy="300" r="296" pathLength="180" /></svg></div>
        <div className="eye-move" style={{ transform: `translate(${tilt[0]}px,${tilt[1]}px)` }}>
          <Retina stage={stage} />
          <div className="marks" key={stage}>{MARKS[stage].map(([label, x, y, side], i) => (
            <span key={i} className={side} style={{ left: `${x / 6}%`, top: `${y / 6}%`, animationDelay: `${0.35 + i * 0.2}s` }}><i />{label}</span>
          ))}</div>
        </div>
      </div>
    </section>
  );
}
