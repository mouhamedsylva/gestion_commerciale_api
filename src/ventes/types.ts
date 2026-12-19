import type { ModePaiement } from '../entreprise/parametres';

/** Une vente à crédit est une vente dont il reste une partie à payer. */
export type ModeReglement = Exclude<ModePaiement, 'credit'>;

/** Ligne chiffrée par le serveur, figée telle quelle dans les documents. */
export interface LigneChiffree {
  produitId: string;
  designation: string;
  reference: string;
  unite: string;
  /** Nombre d'unités de base dans l'unité vendue. */
  facteur: number;
  quantite: number;
  quantiteBase: number;
  /** Prix TTC de l'unité vendue. */
  prixUnitaire: number;
  /** Remise accordée sur cette ligne. */
  remise: number;
  /** Part de la remise globale supportée par cette ligne. */
  remiseGlobale: number;
  tvaTaux: number;
  /** TVA comprise dans `total`. */
  tva: number;
  /** Net TTC, toutes remises déduites. */
  total: number;
}

export interface Totaux {
  total: number;
  tva: number;
  remise: number;
  remiseGlobale: number;
}

/** Coordonnées de l'entreprise au moment du document. */
export interface Emetteur {
  nom: string;
  telephone: string | null;
  email: string | null;
  adresse: string | null;
  ninea: string | null;
  rccm: string | null;
  coordonneesPaiement: string | null;
  piedDePage: string | null;
}

/** Coordonnées du client au moment du document. */
export interface ClientFige {
  nom: string;
  telephone?: string | null;
  email?: string | null;
  adresse?: string | null;
  ninea?: string | null;
  rccm?: string | null;
}

export interface ComptageMode {
  mode: ModeReglement;
  attendu: number;
  /** `null` : mode non compté. */
  compte: number | null;
  ecart: number | null;
}
