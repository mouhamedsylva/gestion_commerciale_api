import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  customType,
  date as jour,
  foreignKey,
  index,
  inet,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import type { Parametres } from '../entreprise/parametres';
import type {
  ClientFige,
  ComptageMode,
  Emetteur,
  LigneChiffree,
  ModeReglement,
} from '../ventes/types';

/*
 * Chaque table porte `tenant_id`. Les politiques RLS et les droits du rôle
 * applicatif sont dans la migration SQL `*_securite.sql` : toute nouvelle
 * table doit y avoir son équivalent (un test e2e le vérifie).
 *
 * Les clés étrangères entre tables incluent `tenant_id`, car PostgreSQL
 * n'applique pas la RLS lors de la vérification des clés étrangères.
 */

const octets = customType<{ data: Buffer }>({ dataType: () => 'bytea' });
const date = (nom: string) => timestamp(nom, { withTimezone: true });

export const planEnum = pgEnum('plan', ['essentiel', 'pro', 'business']);
export const statutUtilisateurEnum = pgEnum('statut_utilisateur', [
  'actif',
  'desactive',
]);

export const entreprises = pgTable('entreprises', {
  id: uuid().primaryKey(),
  nom: text().notNull(),
  telephone: text(),
  email: text(),
  adresse: text(),
  ninea: text(),
  rccm: text(),
  devise: text().notNull().default('XOF'),
  plan: planEnum().notNull().default('business'),
  essaiFinLe: date('essai_fin_le').notNull(),
  /** Fin de la période payée ; le statut se déduit des dates (abonnement.ts). */
  abonnementFinLe: date('abonnement_fin_le'),
  parametres: jsonb().$type<Parametres>().notNull(),
  creeLe: date('cree_le').notNull().defaultNow(),
});

const tenantId = () =>
  uuid('tenant_id')
    .notNull()
    .references(() => entreprises.id);

export const roles = pgTable(
  'roles',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: tenantId(),
    /** Renseigné uniquement pour les rôles prédéfinis. */
    code: text(),
    nom: text().notNull(),
    permissions: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    creeLe: date('cree_le').notNull().defaultNow(),
  },
  (t) => [
    unique('roles_tenant_id_unique').on(t.tenantId, t.id),
    unique('roles_nom_unique').on(t.tenantId, t.nom),
  ],
);

export const utilisateurs = pgTable(
  'utilisateurs',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: tenantId(),
    roleId: uuid('role_id').notNull(),
    nom: text().notNull(),
    // Uniques sur toute la plateforme : on se connecte sans choisir d'entreprise.
    email: text().unique('utilisateurs_email_unique'),
    telephone: text().unique('utilisateurs_telephone_unique'),
    motDePasseHash: text('mot_de_passe_hash').notNull(),
    pinHash: text('pin_hash'),
    statut: statutUtilisateurEnum().notNull().default('actif'),
    echecsConnexion: integer('echecs_connexion').notNull().default(0),
    verrouilleJusqua: date('verrouille_jusqua'),
    /** Chiffré ; en attente tant que `totpActiveLe` est vide. */
    totpSecret: text('totp_secret'),
    totpActiveLe: date('totp_active_le'),
    /** Dernière période TOTP acceptée : un code ne sert qu'une fois. */
    totpDernierPas: bigint('totp_dernier_pas', { mode: 'number' }),
    codesSecours: text('codes_secours')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** Remise maximale en points de base ; vide : sans plafond. */
    remiseMax: integer('remise_max'),
    derniereConnexionLe: date('derniere_connexion_le'),
    creeLe: date('cree_le').notNull().defaultNow(),
  },
  (t) => [
    unique('utilisateurs_tenant_id_unique').on(t.tenantId, t.id),
    index('utilisateurs_role_idx').on(t.tenantId, t.roleId),
    foreignKey({
      name: 'utilisateurs_role_fk',
      columns: [t.tenantId, t.roleId],
      foreignColumns: [roles.tenantId, roles.id],
    }),
  ],
);

export const sessions = pgTable(
  'sessions',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: tenantId(),
    utilisateurId: uuid('utilisateur_id').notNull(),
    jetonHash: text('jeton_hash').notNull(),
    jetonPrecedentHash: text('jeton_precedent_hash'),
    renouveleeLe: date('renouvelee_le').notNull().defaultNow(),
    expireLe: date('expire_le').notNull(),
    revoqueeLe: date('revoquee_le'),
    adresseIp: inet('adresse_ip'),
    appareil: text(),
    creeLe: date('cree_le').notNull().defaultNow(),
  },
  (t) => [
    index('sessions_utilisateur_idx').on(t.tenantId, t.utilisateurId),
    foreignKey({
      name: 'sessions_utilisateur_fk',
      columns: [t.tenantId, t.utilisateurId],
      foreignColumns: [utilisateurs.tenantId, utilisateurs.id],
    }),
  ],
);

export const reinitialisations = pgTable(
  'reinitialisations',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: tenantId(),
    utilisateurId: uuid('utilisateur_id').notNull(),
    jetonHash: text('jeton_hash').notNull(),
    expireLe: date('expire_le').notNull(),
    utiliseeLe: date('utilisee_le'),
    creeLe: date('cree_le').notNull().defaultNow(),
  },
  (t) => [
    index('reinitialisations_utilisateur_idx').on(t.tenantId, t.utilisateurId),
    foreignKey({
      name: 'reinitialisations_utilisateur_fk',
      columns: [t.tenantId, t.utilisateurId],
      foreignColumns: [utilisateurs.tenantId, utilisateurs.id],
    }),
  ],
);

/** Petit fichier unique par entreprise : sauvegardé et isolé avec le reste. */
export const logos = pgTable('logos', {
  tenantId: tenantId().primaryKey(),
  type: text().notNull(),
  contenu: octets().notNull(),
  empreinte: text().notNull(),
});

/** Numérotation continue : l'incrément est annulé avec la transaction. */
export const compteurs = pgTable(
  'compteurs',
  {
    tenantId: tenantId(),
    cle: text().notNull(),
    valeur: integer().notNull(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.cle] })],
);

const quantite = (nom: string) =>
  numeric(nom, { precision: 14, scale: 3, mode: 'number' });
/** Coût unitaire : gardé avec décimales pour ne pas cumuler les arrondis. */
const cout = (nom: string) =>
  numeric(nom, { precision: 18, scale: 6, mode: 'number' });
/** Montant en FCFA entiers. */
const montant = (nom: string) => bigint(nom, { mode: 'number' });

export const depots = pgTable(
  'depots',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: tenantId(),
    nom: text().notNull(),
    adresse: text(),
    archiveLe: date('archive_le'),
    creeLe: date('cree_le').notNull().defaultNow(),
  },
  (t) => [
    unique('depots_tenant_id_unique').on(t.tenantId, t.id),
    unique('depots_nom_unique').on(t.tenantId, t.nom),
  ],
);

export const categories = pgTable(
  'categories',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: tenantId(),
    parentId: uuid('parent_id'),
    nom: text().notNull(),
    seuilAlerte: quantite('seuil_alerte'),
    creeLe: date('cree_le').notNull().defaultNow(),
  },
  (t) => [
    unique('categories_tenant_id_unique').on(t.tenantId, t.id),
    unique('categories_nom_unique')
      .on(t.tenantId, t.parentId, t.nom)
      .nullsNotDistinct(),
    foreignKey({
      name: 'categories_parent_fk',
      columns: [t.tenantId, t.parentId],
      foreignColumns: [t.tenantId, t.id],
    }),
  ],
);

export const produits = pgTable(
  'produits',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: tenantId(),
    nom: text().notNull(),
    reference: text().notNull(),
    codeBarres: text('code_barres'),
    categorieId: uuid('categorie_id'),
    description: text(),
    /** Unité de base : le stock est toujours compté dans cette unité. */
    unite: text().notNull(),
    /** Dernier prix d'achat connu. */
    prixAchat: montant('prix_achat').notNull(),
    /** Coût moyen pondéré, calculé par StockService uniquement. */
    coutMoyen: cout('cout_moyen').notNull(),
    prixVente: montant('prix_vente').notNull(),
    /** En points de base ; vide : taux de l'entreprise. */
    tvaTaux: integer('tva_taux'),
    /** Vide : seuil de la catégorie, sinon celui de l'entreprise. */
    seuilAlerte: quantite('seuil_alerte'),
    /** Somme des dépôts, tenue par StockService uniquement. */
    stockTotal: quantite('stock_total').notNull().default(0),
    /** Nom, référence et code-barres sans accents ni majuscules. */
    recherche: text().notNull(),
    archiveLe: date('archive_le'),
    creeLe: date('cree_le').notNull().defaultNow(),
  },
  (t) => [
    unique('produits_tenant_id_unique').on(t.tenantId, t.id),
    unique('produits_reference_unique').on(t.tenantId, t.reference),
    unique('produits_code_barres_unique').on(t.tenantId, t.codeBarres),
    index('produits_nom_idx').on(t.tenantId, t.nom, t.id),
    index('produits_categorie_idx').on(t.tenantId, t.categorieId),
    foreignKey({
      name: 'produits_categorie_fk',
      columns: [t.tenantId, t.categorieId],
      foreignColumns: [categories.tenantId, categories.id],
    }),
  ],
);

const produitId = () => uuid('produit_id').notNull();

/** Conditionnements : un carton de 12 pièces a un facteur de 12. */
export const unitesProduit = pgTable(
  'unites_produit',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: tenantId(),
    produitId: produitId(),
    nom: text().notNull(),
    facteur: quantite('facteur').notNull(),
    codeBarres: text('code_barres'),
    /** Vide : facteur × prix de l'unité de base. */
    prixVente: montant('prix_vente'),
  },
  (t) => [
    unique('unites_produit_nom_unique').on(t.tenantId, t.produitId, t.nom),
    unique('unites_produit_code_barres_unique').on(t.tenantId, t.codeBarres),
    foreignKey({
      name: 'unites_produit_produit_fk',
      columns: [t.tenantId, t.produitId],
      foreignColumns: [produits.tenantId, produits.id],
    }),
  ],
);

export const niveauPrixEnum = pgEnum('niveau_prix', [
  'detail',
  'demi_gros',
  'gros',
]);

/** Prix par niveau de client et palier de quantité, en unité de base. */
export const tarifs = pgTable(
  'tarifs',
  {
    tenantId: tenantId(),
    produitId: produitId(),
    niveau: niveauPrixEnum().notNull(),
    quantiteMin: quantite('quantite_min').notNull(),
    prix: montant('prix').notNull(),
  },
  (t) => [
    primaryKey({
      columns: [t.tenantId, t.produitId, t.niveau, t.quantiteMin],
    }),
    foreignKey({
      name: 'tarifs_produit_fk',
      columns: [t.tenantId, t.produitId],
      foreignColumns: [produits.tenantId, produits.id],
    }),
  ],
);

export const photosProduits = pgTable(
  'photos_produits',
  {
    tenantId: tenantId(),
    produitId: produitId(),
    type: text().notNull(),
    contenu: octets().notNull(),
    empreinte: text().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.produitId] }),
    foreignKey({
      name: 'photos_produits_produit_fk',
      columns: [t.tenantId, t.produitId],
      foreignColumns: [produits.tenantId, produits.id],
    }),
  ],
);

export const stocks = pgTable(
  'stocks',
  {
    tenantId: tenantId(),
    produitId: produitId(),
    depotId: uuid('depot_id').notNull(),
    quantite: quantite('quantite').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.produitId, t.depotId] }),
    foreignKey({
      name: 'stocks_produit_fk',
      columns: [t.tenantId, t.produitId],
      foreignColumns: [produits.tenantId, produits.id],
    }),
    foreignKey({
      name: 'stocks_depot_fk',
      columns: [t.tenantId, t.depotId],
      foreignColumns: [depots.tenantId, depots.id],
    }),
  ],
);

export const typeMouvementEnum = pgEnum('type_mouvement', [
  'stock_initial',
  'achat',
  'retour_client',
  'ajustement_positif',
  'transfert_entree',
  'vente',
  'retour_fournisseur',
  'casse',
  'perte',
  'usage_interne',
  'ajustement_negatif',
  'transfert_sortie',
]);

/** Journal immuable : l'application ne peut qu'y ajouter des lignes. */
export const mouvementsStock = pgTable(
  'mouvements_stock',
  {
    id: uuid().primaryKey().defaultRandom(),
    /** Départage les mouvements d'une même transaction. */
    ordre: bigint({ mode: 'number' }).notNull().generatedAlwaysAsIdentity(),
    tenantId: tenantId(),
    produitId: produitId(),
    depotId: uuid('depot_id').notNull(),
    type: typeMouvementEnum().notNull(),
    /** Positive pour une entrée, négative pour une sortie. */
    quantite: quantite('quantite').notNull(),
    /** Stock du dépôt après le mouvement. */
    stockApres: quantite('stock_apres').notNull(),
    coutUnitaire: cout('cout_unitaire').notNull(),
    motif: text(),
    /** Document d'origine : transfert, inventaire, vente… */
    sourceType: text('source_type'),
    sourceId: uuid('source_id'),
    utilisateurId: uuid('utilisateur_id').notNull(),
    creeLe: date('cree_le').notNull().defaultNow(),
  },
  (t) => [
    index('mouvements_stock_date_idx').on(t.tenantId, t.ordre),
    index('mouvements_stock_produit_idx').on(t.tenantId, t.produitId, t.ordre),
    index('mouvements_stock_source_idx').on(t.tenantId, t.sourceId),
    foreignKey({
      name: 'mouvements_stock_produit_fk',
      columns: [t.tenantId, t.produitId],
      foreignColumns: [produits.tenantId, produits.id],
    }),
    foreignKey({
      name: 'mouvements_stock_depot_fk',
      columns: [t.tenantId, t.depotId],
      foreignColumns: [depots.tenantId, depots.id],
    }),
    foreignKey({
      name: 'mouvements_stock_utilisateur_fk',
      columns: [t.tenantId, t.utilisateurId],
      foreignColumns: [utilisateurs.tenantId, utilisateurs.id],
    }),
  ],
);

export const transferts = pgTable(
  'transferts',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: tenantId(),
    numero: text().notNull(),
    depotSourceId: uuid('depot_source_id').notNull(),
    depotDestinationId: uuid('depot_destination_id').notNull(),
    motif: text(),
    utilisateurId: uuid('utilisateur_id').notNull(),
    creeLe: date('cree_le').notNull().defaultNow(),
  },
  (t) => [
    unique('transferts_numero_unique').on(t.tenantId, t.numero),
    foreignKey({
      name: 'transferts_source_fk',
      columns: [t.tenantId, t.depotSourceId],
      foreignColumns: [depots.tenantId, depots.id],
    }),
    foreignKey({
      name: 'transferts_destination_fk',
      columns: [t.tenantId, t.depotDestinationId],
      foreignColumns: [depots.tenantId, depots.id],
    }),
    foreignKey({
      name: 'transferts_utilisateur_fk',
      columns: [t.tenantId, t.utilisateurId],
      foreignColumns: [utilisateurs.tenantId, utilisateurs.id],
    }),
  ],
);

export const statutInventaireEnum = pgEnum('statut_inventaire', [
  'en_cours',
  'valide',
  'annule',
]);

export const inventaires = pgTable(
  'inventaires',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: tenantId(),
    numero: text().notNull(),
    depotId: uuid('depot_id').notNull(),
    categorieId: uuid('categorie_id'),
    statut: statutInventaireEnum().notNull().default('en_cours'),
    creePar: uuid('cree_par').notNull(),
    creeLe: date('cree_le').notNull().defaultNow(),
    closPar: uuid('clos_par'),
    closLe: date('clos_le'),
  },
  (t) => [
    unique('inventaires_tenant_id_unique').on(t.tenantId, t.id),
    unique('inventaires_numero_unique').on(t.tenantId, t.numero),
    // Deux comptages simultanés corrigeraient deux fois le même écart.
    uniqueIndex('inventaires_en_cours_unique')
      .on(t.tenantId, t.depotId)
      .where(sql`statut = 'en_cours'`),
    foreignKey({
      name: 'inventaires_depot_fk',
      columns: [t.tenantId, t.depotId],
      foreignColumns: [depots.tenantId, depots.id],
    }),
    foreignKey({
      name: 'inventaires_cree_par_fk',
      columns: [t.tenantId, t.creePar],
      foreignColumns: [utilisateurs.tenantId, utilisateurs.id],
    }),
    foreignKey({
      name: 'inventaires_clos_par_fk',
      columns: [t.tenantId, t.closPar],
      foreignColumns: [utilisateurs.tenantId, utilisateurs.id],
    }),
  ],
);

export const inventaireLignes = pgTable(
  'inventaire_lignes',
  {
    tenantId: tenantId(),
    inventaireId: uuid('inventaire_id').notNull(),
    produitId: produitId(),
    /** Stock enregistré au moment du comptage, et non à l'ouverture. */
    quantiteTheorique: quantite('quantite_theorique'),
    quantiteComptee: quantite('quantite_comptee'),
    comptePar: uuid('compte_par'),
    compteLe: date('compte_le'),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.inventaireId, t.produitId] }),
    foreignKey({
      name: 'inventaire_lignes_inventaire_fk',
      columns: [t.tenantId, t.inventaireId],
      foreignColumns: [inventaires.tenantId, inventaires.id],
    }),
    foreignKey({
      name: 'inventaire_lignes_produit_fk',
      columns: [t.tenantId, t.produitId],
      foreignColumns: [produits.tenantId, produits.id],
    }),
    foreignKey({
      name: 'inventaire_lignes_compte_par_fk',
      columns: [t.tenantId, t.comptePar],
      foreignColumns: [utilisateurs.tenantId, utilisateurs.id],
    }),
  ],
);

export const clients = pgTable(
  'clients',
  {
    id: uuid().notNull().defaultRandom(),
    tenantId: tenantId(),
    nom: text().notNull(),
    telephone: text(),
    email: text(),
    adresse: text(),
    ninea: text(),
    rccm: text(),
    /** Grille de prix appliquée à ses achats. */
    niveau: niveauPrixEnum().notNull().default('detail'),
    /** Vide : plafond par défaut de l'entreprise. */
    plafondCredit: montant('plafond_credit'),
    /** Total dû, tenu à jour avec chaque vente, paiement et avoir. */
    solde: montant('solde').notNull().default(0),
    notes: text(),
    recherche: text().notNull(),
    archiveLe: date('archive_le'),
    creeLe: date('cree_le').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'clients_pk', columns: [t.tenantId, t.id] }),
    index('clients_nom_idx').on(t.tenantId, t.nom, t.id),
    check('clients_solde_positif', sql`solde >= 0`),
  ],
);

export const typeDevisEnum = pgEnum('type_devis', ['devis', 'commande']);
export const statutDevisEnum = pgEnum('statut_devis', [
  'en_cours',
  'converti',
  'annule',
]);

/** Devis et bons de commande client : prix promis, sans effet sur le stock. */
export const devis = pgTable(
  'devis',
  {
    id: uuid().notNull(),
    tenantId: tenantId(),
    numero: text().notNull(),
    type: typeDevisEnum().notNull(),
    statut: statutDevisEnum().notNull().default('en_cours'),
    /** Devis dont cette commande est issue. */
    origineId: uuid('origine_id'),
    clientId: uuid('client_id'),
    client: jsonb().$type<ClientFige>(),
    emetteur: jsonb().$type<Emetteur>().notNull(),
    lignes: jsonb().$type<LigneChiffree[]>().notNull(),
    total: montant('total').notNull(),
    tva: montant('tva').notNull(),
    remise: montant('remise').notNull(),
    remiseGlobale: montant('remise_globale').notNull(),
    valideJusquau: jour('valide_jusquau'),
    note: text(),
    vendeurId: uuid('vendeur_id').notNull(),
    creeLe: date('cree_le').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'devis_pk', columns: [t.tenantId, t.id] }),
    unique('devis_numero_unique').on(t.tenantId, t.numero),
    index('devis_date_idx').on(t.tenantId, t.creeLe),
    foreignKey({
      name: 'devis_origine_fk',
      columns: [t.tenantId, t.origineId],
      foreignColumns: [t.tenantId, t.id],
    }),
    foreignKey({
      name: 'devis_client_fk',
      columns: [t.tenantId, t.clientId],
      foreignColumns: [clients.tenantId, clients.id],
    }),
    foreignKey({
      name: 'devis_vendeur_fk',
      columns: [t.tenantId, t.vendeurId],
      foreignColumns: [utilisateurs.tenantId, utilisateurs.id],
    }),
  ],
);

export const typeVenteEnum = pgEnum('type_vente', ['recu', 'facture']);

/**
 * Vente validée : figée. L'application ne peut modifier que `paye`, `avoirs`
 * et `reste_du` ; toute correction passe par un avoir.
 */
export const ventes = pgTable(
  'ventes',
  {
    id: uuid().notNull(),
    tenantId: tenantId(),
    numero: text().notNull(),
    type: typeVenteEnum().notNull(),
    clientId: uuid('client_id'),
    client: jsonb().$type<ClientFige>(),
    emetteur: jsonb().$type<Emetteur>().notNull(),
    depotId: uuid('depot_id').notNull(),
    vendeurId: uuid('vendeur_id').notNull(),
    devisId: uuid('devis_id'),
    total: montant('total').notNull(),
    /** TVA comprise dans `total`. */
    tva: montant('tva').notNull(),
    remise: montant('remise').notNull(),
    remiseGlobale: montant('remise_globale').notNull(),
    /** Encaissements moins remboursements. */
    paye: montant('paye').notNull(),
    avoirs: montant('avoirs').notNull().default(0),
    resteDu: montant('reste_du').notNull(),
    echeanceLe: jour('echeance_le'),
    note: text(),
    creeLe: date('cree_le').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'ventes_pk', columns: [t.tenantId, t.id] }),
    unique('ventes_numero_unique').on(t.tenantId, t.numero),
    unique('ventes_devis_unique').on(t.tenantId, t.devisId),
    index('ventes_date_idx').on(t.tenantId, t.creeLe),
    index('ventes_client_idx').on(t.tenantId, t.clientId, t.creeLe),
    check(
      'ventes_equilibre',
      sql`reste_du = total - avoirs - paye AND reste_du >= 0 AND paye >= 0 AND avoirs >= 0`,
    ),
    foreignKey({
      name: 'ventes_client_fk',
      columns: [t.tenantId, t.clientId],
      foreignColumns: [clients.tenantId, clients.id],
    }),
    foreignKey({
      name: 'ventes_depot_fk',
      columns: [t.tenantId, t.depotId],
      foreignColumns: [depots.tenantId, depots.id],
    }),
    foreignKey({
      name: 'ventes_vendeur_fk',
      columns: [t.tenantId, t.vendeurId],
      foreignColumns: [utilisateurs.tenantId, utilisateurs.id],
    }),
    foreignKey({
      name: 'ventes_devis_fk',
      columns: [t.tenantId, t.devisId],
      foreignColumns: [devis.tenantId, devis.id],
    }),
  ],
);

export const venteLignes = pgTable(
  'vente_lignes',
  {
    tenantId: tenantId(),
    venteId: uuid('vente_id').notNull(),
    position: integer().notNull(),
    produitId: produitId(),
    designation: text().notNull(),
    reference: text().notNull(),
    unite: text().notNull(),
    facteur: quantite('facteur').notNull(),
    quantite: quantite('quantite').notNull(),
    quantiteBase: quantite('quantite_base').notNull(),
    prixUnitaire: montant('prix_unitaire').notNull(),
    remise: montant('remise').notNull(),
    remiseGlobale: montant('remise_globale').notNull(),
    tvaTaux: integer('tva_taux').notNull(),
    tva: montant('tva').notNull(),
    total: montant('total').notNull(),
    /** Coût d'une unité de base au moment de la vente. */
    coutUnitaire: cout('cout_unitaire').notNull(),
    quantiteRetournee: quantite('quantite_retournee').notNull().default(0),
    montantRetourne: montant('montant_retourne').notNull().default(0),
  },
  (t) => [
    primaryKey({
      name: 'vente_lignes_pk',
      columns: [t.tenantId, t.venteId, t.position],
    }),
    index('vente_lignes_produit_idx').on(t.tenantId, t.produitId),
    check(
      'vente_lignes_retour',
      sql`quantite_retournee BETWEEN 0 AND quantite AND montant_retourne BETWEEN 0 AND total`,
    ),
    foreignKey({
      name: 'vente_lignes_vente_fk',
      columns: [t.tenantId, t.venteId],
      foreignColumns: [ventes.tenantId, ventes.id],
    }),
    foreignKey({
      name: 'vente_lignes_produit_fk',
      columns: [t.tenantId, t.produitId],
      foreignColumns: [produits.tenantId, produits.id],
    }),
  ],
);

/** Retour ou annulation : seule façon de corriger une vente. */
export const avoirs = pgTable(
  'avoirs',
  {
    id: uuid().notNull(),
    tenantId: tenantId(),
    numero: text().notNull(),
    venteId: uuid('vente_id').notNull(),
    motif: text().notNull(),
    emetteur: jsonb().$type<Emetteur>().notNull(),
    total: montant('total').notNull(),
    tva: montant('tva').notNull(),
    /** Part rendue au client ; le reste a réduit sa dette. */
    rembourse: montant('rembourse').notNull(),
    utilisateurId: uuid('utilisateur_id').notNull(),
    creeLe: date('cree_le').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'avoirs_pk', columns: [t.tenantId, t.id] }),
    unique('avoirs_numero_unique').on(t.tenantId, t.numero),
    index('avoirs_vente_idx').on(t.tenantId, t.venteId),
    index('avoirs_date_idx').on(t.tenantId, t.creeLe),
    foreignKey({
      name: 'avoirs_vente_fk',
      columns: [t.tenantId, t.venteId],
      foreignColumns: [ventes.tenantId, ventes.id],
    }),
    foreignKey({
      name: 'avoirs_utilisateur_fk',
      columns: [t.tenantId, t.utilisateurId],
      foreignColumns: [utilisateurs.tenantId, utilisateurs.id],
    }),
  ],
);

export const avoirLignes = pgTable(
  'avoir_lignes',
  {
    tenantId: tenantId(),
    avoirId: uuid('avoir_id').notNull(),
    venteId: uuid('vente_id').notNull(),
    position: integer().notNull(),
    quantite: quantite('quantite').notNull(),
    total: montant('total').notNull(),
    /** Faux pour une marchandise abîmée, qui ne revient pas en stock. */
    reintegre: boolean().notNull(),
  },
  (t) => [
    primaryKey({
      name: 'avoir_lignes_pk',
      columns: [t.tenantId, t.avoirId, t.position],
    }),
    foreignKey({
      name: 'avoir_lignes_avoir_fk',
      columns: [t.tenantId, t.avoirId],
      foreignColumns: [avoirs.tenantId, avoirs.id],
    }),
    foreignKey({
      name: 'avoir_lignes_ligne_fk',
      columns: [t.tenantId, t.venteId, t.position],
      foreignColumns: [
        venteLignes.tenantId,
        venteLignes.venteId,
        venteLignes.position,
      ],
    }),
  ],
);

export const cloturesCaisse = pgTable(
  'clotures_caisse',
  {
    id: uuid().notNull(),
    tenantId: tenantId(),
    numero: text().notNull(),
    depotId: uuid('depot_id').notNull(),
    fondDeCaisse: montant('fond_de_caisse').notNull(),
    detail: jsonb().$type<ComptageMode[]>().notNull(),
    /** Somme des écarts des modes comptés. */
    ecart: montant('ecart').notNull(),
    note: text(),
    utilisateurId: uuid('utilisateur_id').notNull(),
    creeLe: date('cree_le').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'clotures_caisse_pk', columns: [t.tenantId, t.id] }),
    unique('clotures_caisse_numero_unique').on(t.tenantId, t.numero),
    index('clotures_caisse_date_idx').on(t.tenantId, t.depotId, t.creeLe),
    foreignKey({
      name: 'clotures_caisse_depot_fk',
      columns: [t.tenantId, t.depotId],
      foreignColumns: [depots.tenantId, depots.id],
    }),
    foreignKey({
      name: 'clotures_caisse_utilisateur_fk',
      columns: [t.tenantId, t.utilisateurId],
      foreignColumns: [utilisateurs.tenantId, utilisateurs.id],
    }),
  ],
);

/** Encaissements (positifs) et remboursements (négatifs). */
export const paiements = pgTable(
  'paiements',
  {
    id: uuid().notNull(),
    tenantId: tenantId(),
    numero: text().notNull(),
    venteId: uuid('vente_id').notNull(),
    /** Renseigné pour un remboursement. */
    avoirId: uuid('avoir_id'),
    mode: text().$type<ModeReglement>().notNull(),
    montant: montant('montant').notNull(),
    /** Espèces remises par le client, pour la monnaie à rendre. */
    recu: montant('recu'),
    reference: text(),
    /** Reste dû sur la vente après ce paiement. */
    resteApres: montant('reste_apres').notNull(),
    /** Caisse qui a reçu ou rendu l'argent. */
    depotId: uuid('depot_id').notNull(),
    utilisateurId: uuid('utilisateur_id').notNull(),
    /** Vide tant que la caisse n'est pas clôturée. */
    clotureId: uuid('cloture_id'),
    creeLe: date('cree_le').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'paiements_pk', columns: [t.tenantId, t.id] }),
    unique('paiements_numero_unique').on(t.tenantId, t.numero),
    index('paiements_vente_idx').on(t.tenantId, t.venteId),
    index('paiements_caisse_idx')
      .on(t.tenantId, t.depotId)
      .where(sql`cloture_id IS NULL`),
    check('paiements_non_nul', sql`montant <> 0`),
    foreignKey({
      name: 'paiements_vente_fk',
      columns: [t.tenantId, t.venteId],
      foreignColumns: [ventes.tenantId, ventes.id],
    }),
    foreignKey({
      name: 'paiements_avoir_fk',
      columns: [t.tenantId, t.avoirId],
      foreignColumns: [avoirs.tenantId, avoirs.id],
    }),
    foreignKey({
      name: 'paiements_depot_fk',
      columns: [t.tenantId, t.depotId],
      foreignColumns: [depots.tenantId, depots.id],
    }),
    foreignKey({
      name: 'paiements_utilisateur_fk',
      columns: [t.tenantId, t.utilisateurId],
      foreignColumns: [utilisateurs.tenantId, utilisateurs.id],
    }),
    foreignKey({
      name: 'paiements_cloture_fk',
      columns: [t.tenantId, t.clotureId],
      foreignColumns: [cloturesCaisse.tenantId, cloturesCaisse.id],
    }),
  ],
);

export const bonsLivraison = pgTable(
  'bons_livraison',
  {
    id: uuid().notNull().defaultRandom(),
    tenantId: tenantId(),
    numero: text().notNull(),
    venteId: uuid('vente_id').notNull(),
    adresse: text(),
    utilisateurId: uuid('utilisateur_id').notNull(),
    creeLe: date('cree_le').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'bons_livraison_pk', columns: [t.tenantId, t.id] }),
    unique('bons_livraison_numero_unique').on(t.tenantId, t.numero),
    unique('bons_livraison_vente_unique').on(t.tenantId, t.venteId),
    foreignKey({
      name: 'bons_livraison_vente_fk',
      columns: [t.tenantId, t.venteId],
      foreignColumns: [ventes.tenantId, ventes.id],
    }),
    foreignKey({
      name: 'bons_livraison_utilisateur_fk',
      columns: [t.tenantId, t.utilisateurId],
      foreignColumns: [utilisateurs.tenantId, utilisateurs.id],
    }),
  ],
);

/** Panier mis en attente, supprimé à la reprise : ni numéro, ni effet. */
export const paniers = pgTable(
  'paniers',
  {
    id: uuid().notNull().defaultRandom(),
    tenantId: tenantId(),
    nom: text().notNull(),
    contenu: jsonb().notNull(),
    utilisateurId: uuid('utilisateur_id').notNull(),
    creeLe: date('cree_le').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'paniers_pk', columns: [t.tenantId, t.id] }),
    foreignKey({
      name: 'paniers_utilisateur_fk',
      columns: [t.tenantId, t.utilisateurId],
      foreignColumns: [utilisateurs.tenantId, utilisateurs.id],
    }),
  ],
);

export const journalAudit = pgTable(
  'journal_audit',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: tenantId(),
    utilisateurId: uuid('utilisateur_id'),
    action: text().notNull(),
    entite: text().notNull(),
    entiteId: uuid('entite_id'),
    avant: jsonb(),
    apres: jsonb(),
    adresseIp: inet('adresse_ip'),
    creeLe: date('cree_le').notNull().defaultNow(),
  },
  (t) => [
    index('journal_audit_date_idx').on(t.tenantId, t.creeLe),
    foreignKey({
      name: 'journal_audit_utilisateur_fk',
      columns: [t.tenantId, t.utilisateurId],
      foreignColumns: [utilisateurs.tenantId, utilisateurs.id],
    }),
  ],
);
