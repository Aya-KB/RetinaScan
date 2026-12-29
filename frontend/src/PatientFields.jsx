// Informations de santé demandées à l'inscription et affichées dans le profil : les mêmes champs aux deux endroits
export const DIABETES = ["Type 1", "Type 2", "Gestationnel", "Autre"];
export const NO_HEALTH = { birth_year: "", diabetes: "", diabetes_since: "" };
const UNKNOWN = "unknown";      // réponse « aucun ou je ne sais pas » : rien n'est enregistré, le profil affiche « Non précisé »
const year = (v) => (v ? Number(v) : null), known = (d) => !!d && d !== UNKNOWN;

export const healthOf = (f) => ({ birth_year: year(f.birth_year), diabetes: known(f.diabetes) ? f.diabetes : null, diabetes_since: known(f.diabetes) ? year(f.diabetes_since) : null });
export const healthError = (f) => (known(f.diabetes) && f.birth_year && f.diabetes_since && Number(f.diabetes_since) < Number(f.birth_year) ? "L'année du diabète ne peut pas être avant l'année de naissance." : null);

// record : dossier existant. Le patient complète ce qui manque ; ce qui est déjà rempli se corrige avec le médecin.
export function HealthFields({ f, set, record }) {
  const now = new Date().getFullYear(), signup = !record;
  return (
    <>
      <div className="row2">
        <label>Année de naissance<input type="number" required={signup} min="1900" max={now} placeholder="1970" value={f.birth_year} onChange={set("birth_year")} /></label>
        {!record?.diabetes && <label>Diabète<select required={signup} value={f.diabetes} onChange={set("diabetes")}>
          <option value="">Choisir…</option>{DIABETES.map((d) => <option key={d} value={d}>{d}</option>)}<option value={UNKNOWN}>Aucun ou je ne sais pas</option></select></label>}
      </div>
      {known(f.diabetes) && !record?.diabetes_since && <label>Diabétique depuis (année, facultatif)<input type="number" min="1920" max={now} placeholder="2015" value={f.diabetes_since} onChange={set("diabetes_since")} /></label>}
    </>
  );
}
