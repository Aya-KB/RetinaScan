// Langue de l'application. Les textes sont écrits en français dans les écrans ; translations.js (patient et textes communs)
// et translationsPro.js (médecin et admin) donnent l'anglais et l'arabe. App.jsx règle la langue avant chaque affichage.
import { WORDS } from "./translations.js";
import { PRO } from "./translationsPro.js";
import { DARIJA } from "./translationsDarija.js";

export const LANGS = [["fr", "Français"], ["en", "English"], ["ar", "العربية"], ["ma", "الدارجة"]];
let lang = "fr", chosen = "fr";      // lang : langue du texte en cours d'affichage ; chosen : celle de l'interface
export const setLang = (l) => { lang = chosen = l; };
// Affiche une partie de l'écran dans une autre langue (réponse de RetinaIA). Les composants créés dedans la gardent quand ils se redessinent.
export function withLang(l, draw) {
  const before = lang;
  lang = l || lang;
  try { return draw(); } finally { lang = before; }
}
const wrapped = new WeakMap();
export function keepLang(type) {
  if (lang === chosen || typeof type !== "function" || type.prototype?.isReactComponent) return type;
  if (!wrapped.has(type)) wrapped.set(type, {});
  const l = lang;
  return (wrapped.get(type)[l] ||= (props) => withLang(l, () => type(props)));
}
export const getLang = () => lang;
export const dir = () => (lang === "ar" || lang === "ma" ? "rtl" : "ltr");
export const htmlLang = () => (lang === "ma" ? "ar-MA" : lang);
export const locale = () => ({ fr: "fr-FR", en: "en-GB", ar: "en-GB", ma: "en-GB" })[lang];      // dates en chiffres, lisibles dans les deux sens
export const wordLocale = () => ({ ar: "ar-MA-u-nu-latn", ma: "ar-MA-u-nu-latn" })[lang] || locale();      // dates avec le nom du jour et du mois

// Phrases à trous de translationsPro.js (« Examen n° {a} »), les plus précises d'abord : elles reconnaissent les phrases déjà composées
const HOLE = /\{\w+\}/g;
const PATTERNS = Object.keys(PRO).filter((k) => /\{\w+\}/.test(k)).sort((a, b) => b.replace(HOLE, "").length - a.replace(HOLE, "").length)
  .map((k) => ({ k, names: k.match(HOLE), re: new RegExp(`^${k.split(HOLE).map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("(.+?)")}$`, "s") }));
// La darija couvre surtout l'espace patient ; un texte absent s'affiche en arabe
const lookup = (key) => (lang === "ma" && Object.hasOwn(DARIJA, key) ? DARIJA[key] : base(key));
const base = (key) => (Object.hasOwn(WORDS, key) ? WORDS[key] : Object.hasOwn(PRO, key) ? PRO[key] : null)?.[lang === "en" ? 0 : 1];
function compose(key) {
  for (const { k, names, re } of PATTERNS) {
    const m = key.match(re);
    if (m) return names.reduce((out, n, i) => out.replace(n, () => part(m[i + 1])), lookup(k));
  }
}
const find = (s) => lookup(s) ?? (/^\d+,\d+( ?%)?$/.test(s) ? s.replace(",", ".") : compose(s));
const part = (s) => find(s) ?? s;

// Messages du navigateur
export const ask = (text) => window.confirm(tr(text));

// tr("Encore {n} jours", { n: 3 }) ; un texte absent du dictionnaire reste en français
export function tr(text, values) {
  let out = text;
  if (lang !== "fr" && typeof text === "string") {
    const key = text.replace(/\u00a0/g, " ").replace(/’/g, "'").trim();
    const found = find(key);
    if (found !== undefined) out = text.replace(text.trim(), () => found);
    else if (import.meta.env.DEV && /\p{Script=Latin}{3}/u.test(key)) (window.untranslated ||= new Set()).add(key);
    out = out.replace(/(^|\d)[ \u00a0]%/g, "$1%");      // « 33 % » en français, « 33% » ailleurs
  }
  for (const k in values || {}) out = out.replaceAll(`{${k}}`, values[k]);
  return out;
}
