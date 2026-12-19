CREATE TYPE "public"."niveau_prix" AS ENUM('detail', 'demi_gros', 'gros');--> statement-breakpoint
CREATE TYPE "public"."statut_inventaire" AS ENUM('en_cours', 'valide', 'annule');--> statement-breakpoint
CREATE TYPE "public"."type_mouvement" AS ENUM('stock_initial', 'achat', 'retour_client', 'ajustement_positif', 'transfert_entree', 'vente', 'retour_fournisseur', 'casse', 'perte', 'usage_interne', 'ajustement_negatif', 'transfert_sortie');--> statement-breakpoint
CREATE TABLE "categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"parent_id" uuid,
	"nom" text NOT NULL,
	"seuil_alerte" numeric(14, 3),
	"cree_le" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "categories_tenant_id_unique" UNIQUE("tenant_id","id"),
	CONSTRAINT "categories_nom_unique" UNIQUE NULLS NOT DISTINCT("tenant_id","parent_id","nom")
);
--> statement-breakpoint
CREATE TABLE "compteurs" (
	"tenant_id" uuid NOT NULL,
	"cle" text NOT NULL,
	"valeur" integer NOT NULL,
	CONSTRAINT "compteurs_tenant_id_cle_pk" PRIMARY KEY("tenant_id","cle")
);
--> statement-breakpoint
CREATE TABLE "depots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"nom" text NOT NULL,
	"adresse" text,
	"archive_le" timestamp with time zone,
	"cree_le" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "depots_tenant_id_unique" UNIQUE("tenant_id","id"),
	CONSTRAINT "depots_nom_unique" UNIQUE("tenant_id","nom")
);
--> statement-breakpoint
CREATE TABLE "inventaire_lignes" (
	"tenant_id" uuid NOT NULL,
	"inventaire_id" uuid NOT NULL,
	"produit_id" uuid NOT NULL,
	"quantite_theorique" numeric(14, 3),
	"quantite_comptee" numeric(14, 3),
	"compte_par" uuid,
	"compte_le" timestamp with time zone,
	CONSTRAINT "inventaire_lignes_tenant_id_inventaire_id_produit_id_pk" PRIMARY KEY("tenant_id","inventaire_id","produit_id")
);
--> statement-breakpoint
CREATE TABLE "inventaires" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"numero" text NOT NULL,
	"depot_id" uuid NOT NULL,
	"categorie_id" uuid,
	"statut" "statut_inventaire" DEFAULT 'en_cours' NOT NULL,
	"cree_par" uuid NOT NULL,
	"cree_le" timestamp with time zone DEFAULT now() NOT NULL,
	"clos_par" uuid,
	"clos_le" timestamp with time zone,
	CONSTRAINT "inventaires_tenant_id_unique" UNIQUE("tenant_id","id"),
	CONSTRAINT "inventaires_numero_unique" UNIQUE("tenant_id","numero")
);
--> statement-breakpoint
CREATE TABLE "mouvements_stock" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ordre" bigint GENERATED ALWAYS AS IDENTITY (sequence name "mouvements_stock_ordre_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"tenant_id" uuid NOT NULL,
	"produit_id" uuid NOT NULL,
	"depot_id" uuid NOT NULL,
	"type" "type_mouvement" NOT NULL,
	"quantite" numeric(14, 3) NOT NULL,
	"stock_apres" numeric(14, 3) NOT NULL,
	"cout_unitaire" numeric(18, 6) NOT NULL,
	"motif" text,
	"source_type" text,
	"source_id" uuid,
	"utilisateur_id" uuid NOT NULL,
	"cree_le" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "photos_produits" (
	"tenant_id" uuid NOT NULL,
	"produit_id" uuid NOT NULL,
	"type" text NOT NULL,
	"contenu" "bytea" NOT NULL,
	"empreinte" text NOT NULL,
	CONSTRAINT "photos_produits_tenant_id_produit_id_pk" PRIMARY KEY("tenant_id","produit_id")
);
--> statement-breakpoint
CREATE TABLE "produits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"nom" text NOT NULL,
	"reference" text NOT NULL,
	"code_barres" text,
	"categorie_id" uuid,
	"description" text,
	"unite" text NOT NULL,
	"prix_achat" bigint NOT NULL,
	"cout_moyen" numeric(18, 6) NOT NULL,
	"prix_vente" bigint NOT NULL,
	"tva_taux" integer,
	"seuil_alerte" numeric(14, 3),
	"stock_total" numeric(14, 3) DEFAULT 0 NOT NULL,
	"recherche" text NOT NULL,
	"archive_le" timestamp with time zone,
	"cree_le" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "produits_tenant_id_unique" UNIQUE("tenant_id","id"),
	CONSTRAINT "produits_reference_unique" UNIQUE("tenant_id","reference"),
	CONSTRAINT "produits_code_barres_unique" UNIQUE("tenant_id","code_barres")
);
--> statement-breakpoint
CREATE TABLE "stocks" (
	"tenant_id" uuid NOT NULL,
	"produit_id" uuid NOT NULL,
	"depot_id" uuid NOT NULL,
	"quantite" numeric(14, 3) NOT NULL,
	CONSTRAINT "stocks_tenant_id_produit_id_depot_id_pk" PRIMARY KEY("tenant_id","produit_id","depot_id")
);
--> statement-breakpoint
CREATE TABLE "tarifs" (
	"tenant_id" uuid NOT NULL,
	"produit_id" uuid NOT NULL,
	"niveau" "niveau_prix" NOT NULL,
	"quantite_min" numeric(14, 3) NOT NULL,
	"prix" bigint NOT NULL,
	CONSTRAINT "tarifs_tenant_id_produit_id_niveau_quantite_min_pk" PRIMARY KEY("tenant_id","produit_id","niveau","quantite_min")
);
--> statement-breakpoint
CREATE TABLE "transferts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"numero" text NOT NULL,
	"depot_source_id" uuid NOT NULL,
	"depot_destination_id" uuid NOT NULL,
	"motif" text,
	"utilisateur_id" uuid NOT NULL,
	"cree_le" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "transferts_numero_unique" UNIQUE("tenant_id","numero")
);
--> statement-breakpoint
CREATE TABLE "unites_produit" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"produit_id" uuid NOT NULL,
	"nom" text NOT NULL,
	"facteur" numeric(14, 3) NOT NULL,
	"code_barres" text,
	"prix_vente" bigint,
	CONSTRAINT "unites_produit_nom_unique" UNIQUE("tenant_id","produit_id","nom"),
	CONSTRAINT "unites_produit_code_barres_unique" UNIQUE("tenant_id","code_barres")
);
--> statement-breakpoint
DROP INDEX "journal_audit_date_idx";--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_tenant_id_entreprises_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."entreprises"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_parent_fk" FOREIGN KEY ("tenant_id","parent_id") REFERENCES "public"."categories"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "compteurs" ADD CONSTRAINT "compteurs_tenant_id_entreprises_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."entreprises"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "depots" ADD CONSTRAINT "depots_tenant_id_entreprises_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."entreprises"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventaire_lignes" ADD CONSTRAINT "inventaire_lignes_tenant_id_entreprises_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."entreprises"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventaire_lignes" ADD CONSTRAINT "inventaire_lignes_inventaire_fk" FOREIGN KEY ("tenant_id","inventaire_id") REFERENCES "public"."inventaires"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventaire_lignes" ADD CONSTRAINT "inventaire_lignes_produit_fk" FOREIGN KEY ("tenant_id","produit_id") REFERENCES "public"."produits"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventaire_lignes" ADD CONSTRAINT "inventaire_lignes_compte_par_fk" FOREIGN KEY ("tenant_id","compte_par") REFERENCES "public"."utilisateurs"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventaires" ADD CONSTRAINT "inventaires_tenant_id_entreprises_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."entreprises"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventaires" ADD CONSTRAINT "inventaires_depot_fk" FOREIGN KEY ("tenant_id","depot_id") REFERENCES "public"."depots"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventaires" ADD CONSTRAINT "inventaires_cree_par_fk" FOREIGN KEY ("tenant_id","cree_par") REFERENCES "public"."utilisateurs"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventaires" ADD CONSTRAINT "inventaires_clos_par_fk" FOREIGN KEY ("tenant_id","clos_par") REFERENCES "public"."utilisateurs"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mouvements_stock" ADD CONSTRAINT "mouvements_stock_tenant_id_entreprises_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."entreprises"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mouvements_stock" ADD CONSTRAINT "mouvements_stock_produit_fk" FOREIGN KEY ("tenant_id","produit_id") REFERENCES "public"."produits"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mouvements_stock" ADD CONSTRAINT "mouvements_stock_depot_fk" FOREIGN KEY ("tenant_id","depot_id") REFERENCES "public"."depots"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mouvements_stock" ADD CONSTRAINT "mouvements_stock_utilisateur_fk" FOREIGN KEY ("tenant_id","utilisateur_id") REFERENCES "public"."utilisateurs"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "photos_produits" ADD CONSTRAINT "photos_produits_tenant_id_entreprises_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."entreprises"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "photos_produits" ADD CONSTRAINT "photos_produits_produit_fk" FOREIGN KEY ("tenant_id","produit_id") REFERENCES "public"."produits"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "produits" ADD CONSTRAINT "produits_tenant_id_entreprises_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."entreprises"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "produits" ADD CONSTRAINT "produits_categorie_fk" FOREIGN KEY ("tenant_id","categorie_id") REFERENCES "public"."categories"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stocks" ADD CONSTRAINT "stocks_tenant_id_entreprises_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."entreprises"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stocks" ADD CONSTRAINT "stocks_produit_fk" FOREIGN KEY ("tenant_id","produit_id") REFERENCES "public"."produits"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stocks" ADD CONSTRAINT "stocks_depot_fk" FOREIGN KEY ("tenant_id","depot_id") REFERENCES "public"."depots"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tarifs" ADD CONSTRAINT "tarifs_tenant_id_entreprises_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."entreprises"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tarifs" ADD CONSTRAINT "tarifs_produit_fk" FOREIGN KEY ("tenant_id","produit_id") REFERENCES "public"."produits"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transferts" ADD CONSTRAINT "transferts_tenant_id_entreprises_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."entreprises"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transferts" ADD CONSTRAINT "transferts_source_fk" FOREIGN KEY ("tenant_id","depot_source_id") REFERENCES "public"."depots"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transferts" ADD CONSTRAINT "transferts_destination_fk" FOREIGN KEY ("tenant_id","depot_destination_id") REFERENCES "public"."depots"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transferts" ADD CONSTRAINT "transferts_utilisateur_fk" FOREIGN KEY ("tenant_id","utilisateur_id") REFERENCES "public"."utilisateurs"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unites_produit" ADD CONSTRAINT "unites_produit_tenant_id_entreprises_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."entreprises"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unites_produit" ADD CONSTRAINT "unites_produit_produit_fk" FOREIGN KEY ("tenant_id","produit_id") REFERENCES "public"."produits"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "inventaires_en_cours_unique" ON "inventaires" USING btree ("tenant_id","depot_id") WHERE statut = 'en_cours';--> statement-breakpoint
CREATE INDEX "mouvements_stock_date_idx" ON "mouvements_stock" USING btree ("tenant_id","ordre");--> statement-breakpoint
CREATE INDEX "mouvements_stock_produit_idx" ON "mouvements_stock" USING btree ("tenant_id","produit_id","ordre");--> statement-breakpoint
CREATE INDEX "mouvements_stock_source_idx" ON "mouvements_stock" USING btree ("tenant_id","source_id");--> statement-breakpoint
CREATE INDEX "produits_nom_idx" ON "produits" USING btree ("tenant_id","nom","id");--> statement-breakpoint
CREATE INDEX "produits_categorie_idx" ON "produits" USING btree ("tenant_id","categorie_id");--> statement-breakpoint
CREATE INDEX "journal_audit_date_idx" ON "journal_audit" USING btree ("tenant_id","cree_le");