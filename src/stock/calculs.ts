/*
 * Les quantités ont 3 décimales. Les additions se font en millièmes entiers
 * pour que 0,1 + 0,2 donne exactement 0,3.
 */
const MILLI = 1000;
export const arrondirQuantite = (q: number) => Math.round(q * MILLI) / MILLI;
export const ajouter = (a: number, b: number) =>
  (Math.round(a * MILLI) + Math.round(b * MILLI)) / MILLI;

const arrondirCout = (c: number) => Math.round(c * 1e6) / 1e6;

/**
 * Coût moyen pondéré après une entrée valorisée. Un stock nul ou négatif n'a
 * pas de valeur à moyenner : le coût de l'entrée s'applique.
 */
export function coutMoyenPondere(
  stock: number,
  coutMoyen: number,
  entree: number,
  coutEntree: number,
): number {
  if (stock <= 0) return arrondirCout(coutEntree);
  return arrondirCout(
    (stock * coutMoyen + entree * coutEntree) / (stock + entree),
  );
}
