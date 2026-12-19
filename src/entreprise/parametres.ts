export const MODES_PAIEMENT = [
  'especes',
  'wave',
  'orange_money',
  'free_money',
  'virement',
  'cheque',
  'credit',
] as const;
export type ModePaiement = (typeof MODES_PAIEMENT)[number];

/** Préfixes des documents sans réglage ; un préfixe choisi ne peut pas les reprendre. */
export const PREFIXES = {
  transfert: 'TRF',
  inventaire: 'INV',
  commande: 'BC',
  bonLivraison: 'BL',
  paiement: 'PAI',
  cloture: 'CL',
} as const;

/** Paramètres métier de l'entreprise (PAR-01 à PAR-03). Montants en FCFA entiers. */
export interface Parametres {
  tvaActive: boolean;
  /** En points de base : 1800 = 18 %. */
  tvaTaux: number;
  modesPaiement: ModePaiement[];
  creditDelaiJours: number;
  /** `null` : aucun plafond par défaut. */
  creditPlafondDefaut: number | null;
  stockNegatifAutorise: boolean;
  seuilAlerteDefaut: number;
  prefixeFacture: string;
  prefixeDevis: string;
  prefixeRecu: string;
  prefixeAvoir: string;
  numerotationAvecAnnee: boolean;
  /** Mentions légales, conditions, message de remerciement. */
  piedDePage: string | null;
  /** Compte bancaire et numéros mobile money imprimés sur les factures. */
  coordonneesPaiement: string | null;
  /** Largeur du papier de l'imprimante thermique, en mm. */
  largeurTicket: 58 | 80;
}

export const PARAMETRES_DEFAUT: Parametres = {
  tvaActive: false,
  tvaTaux: 1800,
  modesPaiement: [...MODES_PAIEMENT],
  creditDelaiJours: 30,
  creditPlafondDefaut: null,
  stockNegatifAutorise: false,
  seuilAlerteDefaut: 5,
  prefixeFacture: 'FAC',
  prefixeDevis: 'DEV',
  prefixeRecu: 'REC',
  prefixeAvoir: 'AV',
  numerotationAvecAnnee: true,
  piedDePage: null,
  coordonneesPaiement: null,
  largeurTicket: 80,
};
