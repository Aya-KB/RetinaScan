import { useEffect, useRef, useState } from "react";
import { Icon } from "./ui.jsx";
import { fr } from "./shared.js";
import { ENTRIES, SUGGESTED, reply } from "./knowledge.js";

const byId = (id, ctx) => {
  const e = ENTRIES.find((x) => x.id === id);
  return { id, text: typeof e.text === "function" ? e.text(ctx) : e.text, suggestions: e.next.map((n) => ENTRIES.find((x) => x.id === n)).map((x) => ({ id: x.id, title: x.title })) };
};

const WELCOME = { from: "bot", text: "Bonjour ! Je réponds à des questions générales sur la rétinopathie diabétique et sur cette application. Je ne suis pas un médecin et je ne peux pas poser de diagnostic.", chips: SUGGESTED };

export default function Chatbot({ ctx }) {
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState([WELCOME]);
  const [text, setText] = useState("");
  const end = useRef(null);
  useEffect(() => { if (msgs.length > 1 && end.current?.scrollIntoView) end.current.scrollIntoView({ block: "end" }); }, [msgs, open]);

  const push = (question, r) => setMsgs((m) => [...m, { from: "me", text: question }, { from: "bot", text: r.text, urgent: r.urgent, suggestions: r.suggestions }]);
  const ask = (q) => { if (q.trim()) { push(q.trim(), reply(q, ctx)); setText(""); } };
  const askEntry = (s) => push(s.title, byId(s.id, ctx));

  return (
    <div className="chat screen-only">
      {open && (
        <div className="chat-panel" role="dialog" aria-label="Assistant d'information">
          <div className="chat-head">
            <b>Assistant</b>
            <button className="link" onClick={() => setMsgs([WELCOME])}>Recommencer</button>
            <button className="chat-x" onClick={() => setOpen(false)} aria-label="Fermer l'assistant">×</button>
          </div>
          <div className="chat-log" aria-live="polite">
            {msgs.map((m, i) => (
              <div key={i} className={`msg ${m.from} ${m.urgent ? "urgent" : ""}`}>
                <p>{fr(m.text)}</p>
                {m.chips && <div className="chips-q">{m.chips.map((s) => <button key={s} onClick={() => ask(s)}>{fr(s)}</button>)}</div>}
                {m.suggestions && m.suggestions.length > 0 && (
                  <div className="chips-q">{m.suggestions.map((s) => <button key={s.id} onClick={() => askEntry(s)}>{fr(s.title)}</button>)}</div>
                )}
              </div>
            ))}
            <div ref={end} />
          </div>
          <form className="chat-form" onSubmit={(e) => { e.preventDefault(); ask(text); }}>
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Posez votre question…" aria-label="Votre question" />
            <button type="submit">Envoyer</button>
          </form>
          <p className="chat-foot">Informations générales, rédigées à l'avance : elles ne remplacent pas un avis médical. En cas d'urgence, contactez les services d'urgence.</p>
        </div>
      )}
      <button className="chat-fab" onClick={() => setOpen(!open)} aria-expanded={open}><Icon name="chat" /><span>{open ? "Fermer" : "Assistant"}</span></button>
    </div>
  );
}
