import { ajouter, arrondirQuantite, coutMoyenPondere } from './calculs';

describe('calculs de stock', () => {
  it('additionne sans erreur de virgule', () => {
    expect(ajouter(0.1, 0.2)).toBe(0.3);
    expect(ajouter(0.3, -0.3)).toBe(0);
    expect(arrondirQuantite(2 * 0.3335)).toBe(0.667);
  });

  it.each([
    // stock, coût moyen, entrée, coût de l'entrée, résultat
    [10, 100, 10, 200, 150],
    [2, 100, 1, 200, 133.333333],
    [0, 100, 5, 80, 80],
    [-3, 100, 5, 80, 80],
    [1.5, 1000, 0.5, 2000, 1250],
  ])('CMP(%d à %d, +%d à %d) = %d', (s, c, e, ce, attendu) => {
    expect(coutMoyenPondere(s, c, e, ce)).toBe(attendu);
  });
});
