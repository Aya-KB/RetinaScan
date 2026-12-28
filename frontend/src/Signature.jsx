// Signature et cachet du médecin : dessinés ou photographiés une fois, placés ensuite sur les comptes rendus qu'il a vérifiés
import { useEffect, useRef, useState } from "react";
import { api } from "./shared.js";
import { ask } from "./lang.js";

const send = (kind, blob) => { const f = new FormData(); f.append("file", blob, "image.png"); return api(`/signature/${kind}`, { method: "PUT", body: f }); };

function Pad({ onSave, busy }) {
  const ref = useRef(null), last = useRef(null);
  const [ink, setInk] = useState(false);
  const clear = () => { const c = ref.current, g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); setInk(false); };
  useEffect(clear, []);
  const at = (e) => { const c = ref.current, b = c.getBoundingClientRect(); return [(e.clientX - b.left) * c.width / b.width, (e.clientY - b.top) * c.height / b.height]; };
  const line = (e) => {
    if (!last.current) return;
    const g = ref.current.getContext("2d"), p = at(e);
    g.strokeStyle = "#14226b"; g.lineWidth = 5; g.lineCap = g.lineJoin = "round";
    g.beginPath(); g.moveTo(...last.current); g.lineTo(...p); g.stroke();
    last.current = p; setInk(true);
  };
  const stop = () => { last.current = null; };
  return (
    <>
      <canvas ref={ref} className="sign-pad" width="1040" height="340" role="img" aria-label="Zone pour dessiner la signature"
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); last.current = at(e); line(e); }} onPointerMove={line} onPointerUp={stop} onPointerCancel={stop} />
      <div className="actions">
        <button className="primary auto" disabled={!ink || busy} onClick={() => ref.current.toBlob(onSave, "image/png")}>Enregistrer ce dessin</button>
        <button className="secondary auto" disabled={!ink || busy} onClick={clear}>Effacer</button>
      </div>
    </>
  );
}

function Import({ label, onFile, busy }) {
  return <label className="secondary auto import-btn">{label}<input type="file" accept="image/png,image/jpeg" disabled={busy} onChange={(e) => { const f = e.target.files[0]; e.target.value = ""; if (f) onFile(f); }} /></label>;
}

export default function Signature() {
  const [s, setS] = useState(null);      // { signature, stamp } : images, ou null
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const run = async (f) => { setErr(null); setBusy(true); try { setS(await f()); } catch (e) { setErr(e.message); } finally { setBusy(false); } };
  useEffect(() => { run(() => api("/signature")); }, []);
  const save = (kind) => (blob) => run(() => send(kind, blob));
  const remove = (kind, question) => () => { if (ask(question)) run(() => api(`/signature/${kind}`, { method: "DELETE" })); };
  return (
    <>
      <p>Votre signature et votre cachet sont placés automatiquement sur les comptes rendus que vous validez ou corrigez. Un examen non vérifié n'est jamais signé.</p>
      {err && <p className="error" role="alert">{err}</p>}
      {s && (
        <>
          <h3>Votre signature</h3>
          {s.signature ? (
            <>
              <div className="sign-view"><img src={s.signature} alt="Votre signature" /></div>
              <div className="actions"><Import label="Remplacer par une photo" onFile={save("signature")} busy={busy} /><button className="link danger" disabled={busy} onClick={remove("signature", "Supprimer votre signature ?")}>Supprimer</button></div>
            </>
          ) : (
            <>
              <p className="muted small">Dessinez avec la souris ou le doigt, ou importez la photo d'une signature à l'encre foncée sur une feuille blanche.</p>
              <Pad onSave={save("signature")} busy={busy} />
              <Import label="Importer une photo" onFile={save("signature")} busy={busy} />
            </>
          )}
          <h3>Votre cachet</h3>
          {s.stamp ? (
            <>
              <div className="sign-view"><img src={s.stamp} alt="Votre cachet" /></div>
              <div className="actions"><Import label="Remplacer par une photo" onFile={save("stamp")} busy={busy} /><button className="link danger" disabled={busy} onClick={remove("stamp", "Supprimer votre cachet ?")}>Supprimer</button></div>
            </>
          ) : (
            <><p className="muted small">Facultatif. Photographiez de près votre cachet sur une feuille blanche.</p><Import label="Importer une photo du cachet" onFile={save("stamp")} busy={busy} /></>
          )}
          <p className="muted small">C'est une image, pas une signature électronique certifiée. Les comptes rendus déjà signés gardent la signature du jour où vous les avez signés. L'administrateur ne la voit pas.</p>
        </>
      )}
    </>
  );
}
