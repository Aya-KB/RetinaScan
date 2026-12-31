// Voix : dicter une question et écouter une réponse, avec les fonctions du navigateur
import { getLang } from "./lang.js";

const CODES = { fr: "fr-FR", en: "en-US", ar: "ar-SA", ma: "ar-MA" };
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
export const canListen = !!Recognition;
export const canSpeak = "speechSynthesis" in window;

// Renvoie une fonction qui arrête l'écoute. onEnd reçoit la phrase complète, ou "" si rien n'a été compris.
// Le navigateur ne devine pas la langue parlée : elle est choisie avant l'écoute.
export function listen({ lang, onText, onEnd, onError }) {
  const r = new Recognition();
  let text = "", failed = false;
  r.lang = CODES[lang]; r.interimResults = true;
  r.onresult = (e) => { text = [...e.results].map((x) => x[0].transcript).join(" ").trim(); onText(text); };
  r.onerror = (e) => { failed = true; onError(e.error); };
  r.onend = () => { if (!failed) onEnd(text); };
  r.start();
  return () => r.stop();
}

// Seulement une voix installée sur l'ordinateur : le texte médical n'est pas envoyé à un service de lecture en ligne
export function speak(text, onEnd, lang = getLang()) {
  const base = CODES[lang].slice(0, 2), voice = speechSynthesis.getVoices().find((v) => v.localService && v.lang.toLowerCase().startsWith(base));
  speechSynthesis.cancel();
  if (!voice) return false;
  const u = new SpeechSynthesisUtterance(text);
  u.voice = voice; u.lang = voice.lang; u.onend = u.onerror = onEnd;
  speechSynthesis.speak(u);
  return true;
}
export const hush = () => canSpeak && speechSynthesis.cancel();
