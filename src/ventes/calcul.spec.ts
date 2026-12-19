import type { Tarif } from './calcul';
import {
  calculer,
  partRetournee,
  prixApplicable,
  repartir,
  tvaComprise,
} from './calcul';

const ligne = (prixUnitaire: number, quantite: number, reste = {}) => ({
  prixUnitaire,
  quantite,
  tvaTaux: 0,
  ...reste,
});

describe('Calcul des ventes', () => {
  it('extrait la TVA d’un prix TTC', () => {
    expect(tvaComprise(11800, 1800)).toBe(1800);
    expect(tvaComprise(1000, 1800)).toBe(153);
    expect(tvaComprise(1000, 0)).toBe(0);
  });

  it('additionne quantités décimales, remises et TVA', () => {
    const r = calculer(
      [
        ligne(1000, 2.5, { remiseTaux: 1000, tvaTaux: 1800 }),
        ligne(333, 3, { remiseMontant: 99 }),
      ],
      { remiseMontant: 150 },
    );
    expect(r.brut).toBe(3499);
    expect(r.lignes.map((l) => l.remise)).toEqual([250, 99]);
    expect(r.remise).toBe(250 + 99 + 150);
    expect(r.total).toBe(3000);
    expect(r.lignes.reduce((s, l) => s + l.total, 0)).toBe(r.total);
    expect(r.tva).toBe(tvaComprise(r.lignes[0].total, 1800));
  });

  it('refuse une remise supérieure au montant ou ambiguë', () => {
    expect(() => calculer([ligne(100, 1, { remiseMontant: 101 })])).toThrow();
    expect(() => calculer([ligne(100, 1)], { remiseMontant: 101 })).toThrow();
    expect(() =>
      calculer([ligne(100, 1, { remiseMontant: 1, remiseTaux: 1 })]),
    ).toThrow();
  });

  it('répartit sans perdre un franc, même sur de grands montants', () => {
    expect(repartir(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(repartir(10, [0, 0])).toEqual([0, 0]);
    const poids = [999_999_999_999, 1, 333_333_333_333];
    const parts = repartir(777_777_777_777, poids);
    expect(parts.reduce((a, b) => a + b)).toBe(777_777_777_777);
    parts.forEach((p, i) => expect(p).toBeLessThanOrEqual(poids[i]));
  });

  it('des retours partiels rendent autant qu’un retour total', () => {
    const vendue = {
      quantite: 3,
      facteur: 0.333,
      quantiteBase: 0.999,
      total: 1000,
      tvaTaux: 1800,
      quantiteRetournee: 0,
    };
    let retournee = 0;
    const cumul = { total: 0, tva: 0, base: 0 };
    for (let i = 0; i < 3; i++) {
      const r = partRetournee({ ...vendue, quantiteRetournee: retournee }, 1);
      retournee = r.quantiteRetournee;
      cumul.total += r.total;
      cumul.tva += r.tva;
      cumul.base += r.quantiteBase;
    }
    expect(cumul.total).toBe(1000);
    expect(cumul.tva).toBe(tvaComprise(1000, 1800));
    expect(cumul.base).toBeCloseTo(0.999, 6);
  });

  it('choisit le prix selon le client, le palier et le conditionnement', () => {
    const tarifs: Tarif[] = [
      { niveau: 'detail', quantiteMin: 10, prix: 950 },
      { niveau: 'gros', quantiteMin: 1, prix: 900 },
      { niveau: 'gros', quantiteMin: 50, prix: 800 },
    ];
    const prix = (reste: object) =>
      prixApplicable({
        prixVente: 1000,
        tarifs,
        niveau: 'detail',
        facteur: 1,
        prixUnite: null,
        quantiteBase: 1,
        ...reste,
      });
    expect(prix({})).toBe(1000);
    expect(prix({ quantiteBase: 10 })).toBe(950);
    expect(prix({ niveau: 'gros' })).toBe(900);
    expect(prix({ niveau: 'gros', quantiteBase: 60 })).toBe(800);
    // Sans palier demi-gros, le client garde au moins le prix de détail.
    expect(prix({ niveau: 'demi_gros', quantiteBase: 10 })).toBe(950);
    const carton = { facteur: 12, quantiteBase: 12 };
    expect(prix(carton)).toBe(11400);
    expect(prix({ ...carton, prixUnite: 11000 })).toBe(11000);
    expect(prix({ ...carton, prixUnite: 11000, niveau: 'gros' })).toBe(10800);
  });
});
