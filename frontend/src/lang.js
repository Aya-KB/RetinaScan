// Langue de l'espace patient. Les textes sont écrits en français dans les écrans ; translations.js donne l'anglais et l'arabe.
// Les espaces médecin et admin restent en français : App.jsx règle la langue avant chaque affichage.
import { WORDS } from "./translations.js";

export const LANGS = [["fr", "Français"], ["en", "English"], ["ar", "العربية"]];
let lang = "fr";
export const setLang = (l) => { lang = l; };
export const getLang = () => lang;
export const locale = () => ({ fr: "fr-FR", en: "en-GB", ar: "en-GB" })[lang];      // dates en chiffres, lisibles dans les deux sens

// tr("Encore {n} jours", { n: 3 }) ; un texte absent du dictionnaire reste en français
export function tr(text, values) {
  let out = text;
  if (lang !== "fr" && typeof text === "string") {
    const key = text.replace(/\u00a0/g, " ").replace(/’/g, "'").trim();
    const found = WORDS[key];
    if (found) out = text.replace(text.trim(), () => found[lang === "en" ? 0 : 1]);
    else if (import.meta.env.DEV && /\p{Script=Latin}{3}/u.test(key)) (window.untranslated ||= new Set()).add(key);
  }
  for (const k in values || {}) out = out.replaceAll(`{${k}}`, values[k]);
  return out;
}
