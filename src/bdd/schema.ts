import { sql } from 'drizzle-orm';
import {
  bigint,
  customType,
  foreignKey,
  index,
  inet,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import type { Parametres } from '../entreprise/parametres';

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
    index('journal_audit_date_idx').on(t.tenantId, t.creeLe.desc(), t.id),
    foreignKey({
      name: 'journal_audit_utilisateur_fk',
      columns: [t.tenantId, t.utilisateurId],
      foreignColumns: [utilisateurs.tenantId, utilisateurs.id],
    }),
  ],
);
