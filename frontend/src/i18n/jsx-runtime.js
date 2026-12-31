// Traduit les textes fixes au moment où React crée les éléments : inutile d'appeler tr() partout dans les écrans.
// translate="no" protège ce qu'une personne a écrit (commentaires, consignes, titres de documents).
import * as React from "react/jsx-runtime";
import { getLang, keepLang, tr } from "../lang.js";

const ATTRIBUTES = ["placeholder", "title", "aria-label", "alt", "data-l"];
function translate(type, props) {
  if (getLang() === "fr" || (typeof type !== "string" && type !== React.Fragment) || props.translate === "no") return props;
  const p = { ...props };
  if (type === "option" && p.value === undefined && typeof p.children === "string") p.value = p.children;   // la valeur envoyée reste en français
  for (const a of ATTRIBUTES) if (typeof p[a] === "string") p[a] = tr(p[a]);
  if (typeof p.children === "string") p.children = tr(p.children);
  else if (Array.isArray(p.children)) p.children = p.children.map((c) => (typeof c === "string" ? tr(c) : c));
  return p;
}
export const Fragment = React.Fragment;
export const jsx = (type, props, key) => React.jsx(keepLang(type), translate(type, props), key);
export const jsxs = (type, props, key) => React.jsxs(keepLang(type), translate(type, props), key);
export const jsxDEV = (type, props, key, many) => (many ? jsxs : jsx)(type, props, key);
