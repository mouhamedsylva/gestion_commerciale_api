import type { ClientFige, Emetteur } from '../ventes/types';

/** Contenu d'un document, indépendant du format d'impression. */
export interface Modele {
  titre: string;
  numero: string;
  date: Date;
  /** Précisions sous le numéro : vendeur, échéance, document d'origine. */
  infos: [string, string][];
  emetteur: Emetteur;
  client: ClientFige | null;
  /** `null` : document sans lignes (reçu de paiement). */
  lignes: LigneModele[] | null;
  totaux: LigneTotal[];
  notes: string[];
  /** Imprimer les coordonnées bancaires et mobile money. */
  avecCoordonnees: boolean;
  /** Cadre à signer, pour un bon de livraison. */
  signature: boolean;
  /** En filigrane : « ANNULÉ ». */
  tampon: string | null;
}

export interface LigneModele {
  designation: string;
  reference: string;
  quantite: string;
  /** Absents d'un bon de livraison. */
  prixUnitaire?: string;
  remise?: string;
  total?: string;
}

export interface LigneTotal {
  libelle: string;
  valeur: string;
  fort?: boolean;
}

// La police des PDF n'a pas l'espace fine insécable du format français.
const espaces = (texte: string) => texte.replace(/\u202f/g, '\u00a0');
const ENTIER = new Intl.NumberFormat('fr-FR');
const DECIMAL = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 3 });

export const francs = (n: number) => `${espaces(ENTIER.format(n))}\u00a0F`;
export const nombre = (n: number) => espaces(DECIMAL.format(n));
export const pourcent = (points: number) =>
  `${espaces(DECIMAL.format(points / 100))}\u00a0%`;

/** Le Sénégal est à l'heure UTC toute l'année. */
export const dateCourte = (d: Date | string) =>
  new Date(d).toLocaleDateString('fr-FR', { timeZone: 'UTC' });
export const dateHeure = (d: Date) =>
  `${dateCourte(d)} ${d.toISOString().slice(11, 16)}`;

export const LIBELLES_MODE: Record<string, string> = {
  especes: 'Espèces',
  wave: 'Wave',
  orange_money: 'Orange Money',
  free_money: 'Free Money',
  virement: 'Virement',
  cheque: 'Chèque',
};
