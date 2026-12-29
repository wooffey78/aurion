// Lot 3 (point 4) — matrice unique module → écran → disponibilité (miroir serveur
// de MODULE_MATRIX dans assets/js/core/navigation.js ; un test contractuel vérifie
// que les deux listes restent identiques). Un module « coming_soon » n'a pas
// d'écran utilisable : l'API ne le présente jamais comme activé et refuse son
// activation. Aucune activation déjà enregistrée n'est supprimée : elle est
// exposée via requestedEnabled et redeviendra effective si un écran est livré.
export type ModuleAvailability = "available" | "coming_soon";
export interface ModuleMatrixEntry { key: string; view: string | null; availability: ModuleAvailability }
export const MODULE_MATRIX: ModuleMatrixEntry[] = [
  { key: "general", view: "home", availability: "available" },
  { key: "documents", view: "invoices", availability: "available" },
  { key: "easyfixit", view: "catalog", availability: "available" },
  { key: "stock", view: "catalog", availability: "available" },
  { key: "support", view: "invoices", availability: "available" },
  { key: "agenda", view: "agenda", availability: "available" },
  { key: "accounting", view: "accounting", availability: "available" },
  { key: "chantiers", view: "chantiers", availability: "available" },
  { key: "warranty", view: "catalog", availability: "available" },
  { key: "time_tracking", view: "clients", availability: "available" },
  { key: "portal", view: "clients", availability: "available" },
  { key: "einvoice", view: "invoices", availability: "available" },
  { key: "forecast", view: "accounting", availability: "available" },
  { key: "maintenance", view: null, availability: "coming_soon" },
  { key: "devices", view: null, availability: "coming_soon" },
  { key: "automation", view: null, availability: "coming_soon" },
  { key: "ai", view: null, availability: "coming_soon" },
];
export const moduleMatrixEntry = (key: string) => MODULE_MATRIX.find((m) => m.key === key) || null;
