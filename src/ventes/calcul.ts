import { BadRequestException } from '@nestjs/common';
import { MONTANT_MAX } from '../commun/validation';
import { arrondirQuantite } from '../stock/calculs';

/*
 * Calculs des documents de vente, en FCFA entiers. Les prix sont TTC : la TVA
 * est extraite des totaux, elle ne s'y ajoute jamais.
 */

export interface Remise {
  /** En points de base : 1000 = 10 %. */
  remiseTaux?: number;
  remiseMontant?: number;
}

export interface LigneACalculer extends Remise {
  quantite: number;
  prixUnitaire: number;
  tvaTaux: number;
}

const BASE = 10_000;

/** Passe par les millièmes entiers : le produit est exact avant l'arrondi. */
const multiplier = (prix: number, quantite: number) =>
  Math.round((prix * Math.round(quantite * 1000)) / 1000);

export const tvaComprise = (ttc: number, taux: number) =>
  Math.round((ttc * taux) / (BASE + taux));

function montantRemise(
  base: number,
  { remiseTaux, remiseMontant }: Remise,
): number {
  if (remiseTaux !== undefined && remiseMontant !== undefined) {
    throw new BadRequestException(
      'Indiquez la remise en pourcentage ou en montant, pas les deux',
    );
  }
  const remise = remiseMontant ?? Math.round((base * (remiseTaux ?? 0)) / BASE);
  if (remise > base) {
    throw new BadRequestException('La remise dépasse le montant');
  }
  return remise;
}

/**
 * Répartit `montant` au prorata des poids, sans perdre un franc : les francs
 * restants vont aux plus grands restes. `montant` ne dépasse pas leur somme.
 */
export function repartir(montant: number, poids: number[]): number[] {
  const somme = BigInt(poids.reduce((s, p) => s + p, 0));
  if (!somme) return poids.map(() => 0);
  const parts = poids.map((p, i) => {
    const produit = BigInt(montant) * BigInt(p);
    return { i, part: Number(produit / somme), reste: produit % somme };
  });
  const manque = montant - parts.reduce((s, p) => s + p.part, 0);
  [...parts]
    .sort((a, b) => Number(b.reste - a.reste) || a.i - b.i)
    .slice(0, manque)
    .forEach((p) => p.part++);
  return parts.map((p) => p.part);
}

export function calculer<L extends LigneACalculer>(
  lignes: L[],
  remiseGlobale: Remise = {},
) {
  const nettes = lignes.map((l) => {
    const brut = multiplier(l.prixUnitaire, l.quantite);
    const remise = montantRemise(brut, l);
    return { brut, remise, net: brut - remise };
  });
  const somme = (xs: number[]) => xs.reduce((s, x) => s + x, 0);
  const brut = somme(nettes.map((n) => n.brut));
  if (brut > MONTANT_MAX) {
    throw new BadRequestException('Le montant total est trop élevé');
  }
  const sousTotal = somme(nettes.map((n) => n.net));
  const globale = montantRemise(sousTotal, remiseGlobale);
  const parts = repartir(
    globale,
    nettes.map((n) => n.net),
  );
  const calculees = lignes.map((ligne, i) => {
    const total = nettes[i].net - parts[i];
    return {
      ligne,
      remise: nettes[i].remise,
      remiseGlobale: parts[i],
      total,
      tva: tvaComprise(total, ligne.tvaTaux),
    };
  });
  return {
    lignes: calculees,
    brut,
    remise: brut - sousTotal + globale,
    remiseGlobale: globale,
    total: sousTotal - globale,
    tva: somme(calculees.map((l) => l.tva)),
  };
}

interface LigneVendue {
  quantite: number;
  facteur: number;
  quantiteBase: number;
  total: number;
  tvaTaux: number;
  quantiteRetournee: number;
}

/**
 * Part d'une ligne rendue par un retour. Calculée sur le cumul des retours :
 * plusieurs retours partiels rendent exactement autant qu'un retour total.
 */
export function partRetournee(l: LigneVendue, quantite: number) {
  const apres = arrondirQuantite(l.quantiteRetournee + quantite);
  const cumul = (q: number) => {
    const tout = q === l.quantite;
    const total = tout ? l.total : Math.round((l.total * q) / l.quantite);
    return {
      total,
      tva: tvaComprise(total, l.tvaTaux),
      base: tout ? l.quantiteBase : arrondirQuantite(q * l.facteur),
    };
  };
  const a = cumul(l.quantiteRetournee);
  const b = cumul(apres);
  return {
    quantiteRetournee: apres,
    montantRetourne: b.total,
    total: b.total - a.total,
    tva: b.tva - a.tva,
    quantiteBase: arrondirQuantite(b.base - a.base),
  };
}

export interface Tarif {
  niveau: 'detail' | 'demi_gros' | 'gros';
  quantiteMin: number;
  prix: number;
}

/**
 * Prix de l'unité vendue. Le palier du niveau du client s'applique d'abord,
 * puis celui du détail, puis le prix courant. Pour un conditionnement qui a
 * son propre prix, le client paie le plus bas des deux.
 */
export function prixApplicable(p: {
  prixVente: number;
  tarifs: Tarif[];
  niveau: Tarif['niveau'];
  facteur: number;
  prixUnite: number | null;
  quantiteBase: number;
}): number {
  const palier = (niveau: Tarif['niveau']) =>
    p.tarifs
      .filter((t) => t.niveau === niveau && t.quantiteMin <= p.quantiteBase)
      .sort((a, b) => b.quantiteMin - a.quantiteMin)[0]?.prix;
  const tarif = palier(p.niveau) ?? palier('detail');
  const auTarif =
    tarif === undefined ? undefined : Math.round(tarif * p.facteur);
  if (p.prixUnite !== null) return Math.min(p.prixUnite, auTarif ?? Infinity);
  return auTarif ?? Math.round(p.prixVente * p.facteur);
}
