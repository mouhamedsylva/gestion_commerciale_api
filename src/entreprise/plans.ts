/** Hypothèses de la section 12 du cahier des charges, à valider au pilote. */
export const LIMITE_UTILISATEURS = {
  essentiel: 2,
  pro: 5,
  business: 10,
} as const;

/** « Plusieurs » points de vente en Business ; borné pour éviter les abus. */
export const LIMITE_DEPOTS = {
  essentiel: 1,
  pro: 1,
  business: 20,
} as const;
