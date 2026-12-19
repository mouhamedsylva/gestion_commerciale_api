/**
 * Matrice des permissions, au format `module:action`.
 * Le catalogue couvre déjà les lots suivants pour que les rôles
 * prédéfinis soient complets dès l'inscription d'une entreprise.
 */
export const CATALOGUE = {
  produits: ['voir', 'creer', 'modifier', 'archiver', 'importer', 'exporter'],
  stock: ['voir', 'entrer', 'sortir', 'inventorier', 'valider', 'exporter'],
  ventes: ['voir', 'creer', 'encaisser', 'cloturer', 'exporter'],
  achats: ['voir', 'creer', 'modifier', 'receptionner', 'exporter'],
  clients: ['voir', 'creer', 'modifier', 'exporter'],
  fournisseurs: ['voir', 'creer', 'modifier', 'exporter'],
  paiements: ['voir', 'creer', 'exporter'],
  depenses: ['voir', 'creer', 'modifier', 'supprimer', 'exporter'],
  rapports: ['voir', 'exporter'],
  utilisateurs: ['voir', 'creer', 'modifier'],
  roles: ['voir', 'creer', 'modifier', 'supprimer'],
  entreprise: ['modifier'],
  depots: ['creer', 'modifier'],
  abonnement: ['voir', 'modifier'],
  audit: ['voir'],
  // Droits sensibles, accordés séparément des modules (USR-04).
  sensible: [
    'voir_prix_achat',
    'voir_benefices',
    'accorder_remise',
    'annuler_vente',
    'ajuster_stock',
    'modifier_prix',
  ],
} as const;

type Catalogue = typeof CATALOGUE;
export type Permission = {
  [M in keyof Catalogue]: `${M}:${Catalogue[M][number]}`;
}[keyof Catalogue];

export const TOUTES_PERMISSIONS = Object.entries(CATALOGUE).flatMap(
  ([module, actions]) => actions.map((action) => `${module}:${action}`),
) as Permission[];

/** Réservé au rôle propriétaire : inclut aussi les permissions futures. */
export const JOKER = '*';

export const CODE_PROPRIETAIRE = 'proprietaire';

export interface RolePredefini {
  code: string;
  nom: string;
  permissions: string[];
}

const sauf = (...exclues: Permission[]) =>
  TOUTES_PERMISSIONS.filter((p) => !exclues.includes(p));

export const ROLES_PREDEFINIS: RolePredefini[] = [
  { code: CODE_PROPRIETAIRE, nom: 'Propriétaire', permissions: [JOKER] },
  {
    code: 'gerant',
    nom: 'Gérant',
    permissions: sauf(
      'abonnement:voir',
      'abonnement:modifier',
      'entreprise:modifier',
      'depots:creer',
      'depots:modifier',
      'utilisateurs:creer',
      'utilisateurs:modifier',
      'roles:creer',
      'roles:modifier',
      'roles:supprimer',
    ),
  },
  {
    code: 'vendeur',
    nom: 'Vendeur / Caissier',
    permissions: [
      'produits:voir',
      'stock:voir',
      'ventes:voir',
      'ventes:creer',
      'ventes:encaisser',
      'clients:voir',
      'clients:creer',
      'paiements:creer',
    ],
  },
  {
    code: 'magasinier',
    nom: 'Magasinier',
    permissions: [
      'produits:voir',
      'stock:voir',
      'stock:entrer',
      'stock:sortir',
      'stock:inventorier',
      'achats:voir',
      'achats:receptionner',
    ],
  },
  {
    code: 'comptable',
    nom: 'Comptable (lecture)',
    permissions: [
      'ventes:voir',
      'ventes:exporter',
      'achats:voir',
      'achats:exporter',
      'clients:voir',
      'clients:exporter',
      'fournisseurs:voir',
      'fournisseurs:exporter',
      'paiements:voir',
      'paiements:exporter',
      'depenses:voir',
      'depenses:exporter',
      'rapports:voir',
      'rapports:exporter',
      'sensible:voir_prix_achat',
      'sensible:voir_benefices',
    ],
  },
];

export function possede(detenues: string[], requise: string): boolean {
  return detenues.includes(JOKER) || detenues.includes(requise);
}

/** Vrai si `detenues` couvre tout ce que contient `demandees`. */
export function couvre(detenues: string[], demandees: string[]): boolean {
  return demandees.every((p) => possede(detenues, p));
}
