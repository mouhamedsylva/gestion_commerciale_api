CREATE TYPE "public"."statut_devis" AS ENUM('en_cours', 'converti', 'annule');--> statement-breakpoint
CREATE TYPE "public"."type_devis" AS ENUM('devis', 'commande');--> statement-breakpoint
CREATE TYPE "public"."type_vente" AS ENUM('recu', 'facture');--> statement-breakpoint
CREATE TABLE "avoir_lignes" (
	"tenant_id" uuid NOT NULL,
	"avoir_id" uuid NOT NULL,
	"vente_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"quantite" numeric(14, 3) NOT NULL,
	"total" bigint NOT NULL,
	"reintegre" boolean NOT NULL,
	CONSTRAINT "avoir_lignes_pk" PRIMARY KEY("tenant_id","avoir_id","position")
);
--> statement-breakpoint
CREATE TABLE "avoirs" (
	"id" uuid NOT NULL,
	"tenant_id" uuid NOT NULL,
	"numero" text NOT NULL,
	"vente_id" uuid NOT NULL,
	"motif" text NOT NULL,
	"emetteur" jsonb NOT NULL,
	"total" bigint NOT NULL,
	"tva" bigint NOT NULL,
	"rembourse" bigint NOT NULL,
	"utilisateur_id" uuid NOT NULL,
	"cree_le" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "avoirs_pk" PRIMARY KEY("tenant_id","id"),
	CONSTRAINT "avoirs_numero_unique" UNIQUE("tenant_id","numero")
);
--> statement-breakpoint
CREATE TABLE "bons_livraison" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"numero" text NOT NULL,
	"vente_id" uuid NOT NULL,
	"adresse" text,
	"utilisateur_id" uuid NOT NULL,
	"cree_le" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bons_livraison_pk" PRIMARY KEY("tenant_id","id"),
	CONSTRAINT "bons_livraison_numero_unique" UNIQUE("tenant_id","numero"),
	CONSTRAINT "bons_livraison_vente_unique" UNIQUE("tenant_id","vente_id")
);
--> statement-breakpoint
CREATE TABLE "clients" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"nom" text NOT NULL,
	"telephone" text,
	"email" text,
	"adresse" text,
	"ninea" text,
	"rccm" text,
	"niveau" "niveau_prix" DEFAULT 'detail' NOT NULL,
	"plafond_credit" bigint,
	"solde" bigint DEFAULT 0 NOT NULL,
	"notes" text,
	"recherche" text NOT NULL,
	"archive_le" timestamp with time zone,
	"cree_le" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clients_pk" PRIMARY KEY("tenant_id","id"),
	CONSTRAINT "clients_solde_positif" CHECK (solde >= 0)
);
--> statement-breakpoint
CREATE TABLE "clotures_caisse" (
	"id" uuid NOT NULL,
	"tenant_id" uuid NOT NULL,
	"numero" text NOT NULL,
	"depot_id" uuid NOT NULL,
	"fond_de_caisse" bigint NOT NULL,
	"detail" jsonb NOT NULL,
	"ecart" bigint NOT NULL,
	"note" text,
	"utilisateur_id" uuid NOT NULL,
	"cree_le" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clotures_caisse_pk" PRIMARY KEY("tenant_id","id"),
	CONSTRAINT "clotures_caisse_numero_unique" UNIQUE("tenant_id","numero")
);
--> statement-breakpoint
CREATE TABLE "devis" (
	"id" uuid NOT NULL,
	"tenant_id" uuid NOT NULL,
	"numero" text NOT NULL,
	"type" "type_devis" NOT NULL,
	"statut" "statut_devis" DEFAULT 'en_cours' NOT NULL,
	"origine_id" uuid,
	"client_id" uuid,
	"client" jsonb,
	"emetteur" jsonb NOT NULL,
	"lignes" jsonb NOT NULL,
	"total" bigint NOT NULL,
	"tva" bigint NOT NULL,
	"remise" bigint NOT NULL,
	"remise_globale" bigint NOT NULL,
	"valide_jusquau" date,
	"note" text,
	"vendeur_id" uuid NOT NULL,
	"cree_le" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "devis_pk" PRIMARY KEY("tenant_id","id"),
	CONSTRAINT "devis_numero_unique" UNIQUE("tenant_id","numero")
);
--> statement-breakpoint
CREATE TABLE "paiements" (
	"id" uuid NOT NULL,
	"tenant_id" uuid NOT NULL,
	"numero" text NOT NULL,
	"vente_id" uuid NOT NULL,
	"avoir_id" uuid,
	"mode" text NOT NULL,
	"montant" bigint NOT NULL,
	"recu" bigint,
	"reference" text,
	"reste_apres" bigint NOT NULL,
	"depot_id" uuid NOT NULL,
	"utilisateur_id" uuid NOT NULL,
	"cloture_id" uuid,
	"cree_le" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "paiements_pk" PRIMARY KEY("tenant_id","id"),
	CONSTRAINT "paiements_numero_unique" UNIQUE("tenant_id","numero"),
	CONSTRAINT "paiements_non_nul" CHECK (montant <> 0)
);
--> statement-breakpoint
CREATE TABLE "paniers" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"nom" text NOT NULL,
	"contenu" jsonb NOT NULL,
	"utilisateur_id" uuid NOT NULL,
	"cree_le" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "paniers_pk" PRIMARY KEY("tenant_id","id")
);
--> statement-breakpoint
CREATE TABLE "vente_lignes" (
	"tenant_id" uuid NOT NULL,
	"vente_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"produit_id" uuid NOT NULL,
	"designation" text NOT NULL,
	"reference" text NOT NULL,
	"unite" text NOT NULL,
	"facteur" numeric(14, 3) NOT NULL,
	"quantite" numeric(14, 3) NOT NULL,
	"quantite_base" numeric(14, 3) NOT NULL,
	"prix_unitaire" bigint NOT NULL,
	"remise" bigint NOT NULL,
	"remise_globale" bigint NOT NULL,
	"tva_taux" integer NOT NULL,
	"tva" bigint NOT NULL,
	"total" bigint NOT NULL,
	"cout_unitaire" numeric(18, 6) NOT NULL,
	"quantite_retournee" numeric(14, 3) DEFAULT 0 NOT NULL,
	"montant_retourne" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "vente_lignes_pk" PRIMARY KEY("tenant_id","vente_id","position"),
	CONSTRAINT "vente_lignes_retour" CHECK (quantite_retournee BETWEEN 0 AND quantite AND montant_retourne BETWEEN 0 AND total)
);
--> statement-breakpoint
CREATE TABLE "ventes" (
	"id" uuid NOT NULL,
	"tenant_id" uuid NOT NULL,
	"numero" text NOT NULL,
	"type" "type_vente" NOT NULL,
	"client_id" uuid,
	"client" jsonb,
	"emetteur" jsonb NOT NULL,
	"depot_id" uuid NOT NULL,
	"vendeur_id" uuid NOT NULL,
	"devis_id" uuid,
	"total" bigint NOT NULL,
	"tva" bigint NOT NULL,
	"remise" bigint NOT NULL,
	"remise_globale" bigint NOT NULL,
	"paye" bigint NOT NULL,
	"avoirs" bigint DEFAULT 0 NOT NULL,
	"reste_du" bigint NOT NULL,
	"echeance_le" date,
	"note" text,
	"cree_le" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ventes_pk" PRIMARY KEY("tenant_id","id"),
	CONSTRAINT "ventes_numero_unique" UNIQUE("tenant_id","numero"),
	CONSTRAINT "ventes_devis_unique" UNIQUE("tenant_id","devis_id"),
	CONSTRAINT "ventes_equilibre" CHECK (reste_du = total - avoirs - paye AND reste_du >= 0 AND paye >= 0 AND avoirs >= 0)
);
--> statement-breakpoint
ALTER TABLE "utilisateurs" ADD COLUMN "remise_max" integer;--> statement-breakpoint
ALTER TABLE "avoir_lignes" ADD CONSTRAINT "avoir_lignes_tenant_id_entreprises_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."entreprises"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "avoir_lignes" ADD CONSTRAINT "avoir_lignes_avoir_fk" FOREIGN KEY ("tenant_id","avoir_id") REFERENCES "public"."avoirs"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "avoir_lignes" ADD CONSTRAINT "avoir_lignes_ligne_fk" FOREIGN KEY ("tenant_id","vente_id","position") REFERENCES "public"."vente_lignes"("tenant_id","vente_id","position") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "avoirs" ADD CONSTRAINT "avoirs_tenant_id_entreprises_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."entreprises"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "avoirs" ADD CONSTRAINT "avoirs_vente_fk" FOREIGN KEY ("tenant_id","vente_id") REFERENCES "public"."ventes"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "avoirs" ADD CONSTRAINT "avoirs_utilisateur_fk" FOREIGN KEY ("tenant_id","utilisateur_id") REFERENCES "public"."utilisateurs"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bons_livraison" ADD CONSTRAINT "bons_livraison_tenant_id_entreprises_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."entreprises"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bons_livraison" ADD CONSTRAINT "bons_livraison_vente_fk" FOREIGN KEY ("tenant_id","vente_id") REFERENCES "public"."ventes"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bons_livraison" ADD CONSTRAINT "bons_livraison_utilisateur_fk" FOREIGN KEY ("tenant_id","utilisateur_id") REFERENCES "public"."utilisateurs"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clients" ADD CONSTRAINT "clients_tenant_id_entreprises_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."entreprises"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clotures_caisse" ADD CONSTRAINT "clotures_caisse_tenant_id_entreprises_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."entreprises"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clotures_caisse" ADD CONSTRAINT "clotures_caisse_depot_fk" FOREIGN KEY ("tenant_id","depot_id") REFERENCES "public"."depots"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clotures_caisse" ADD CONSTRAINT "clotures_caisse_utilisateur_fk" FOREIGN KEY ("tenant_id","utilisateur_id") REFERENCES "public"."utilisateurs"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "devis" ADD CONSTRAINT "devis_tenant_id_entreprises_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."entreprises"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "devis" ADD CONSTRAINT "devis_origine_fk" FOREIGN KEY ("tenant_id","origine_id") REFERENCES "public"."devis"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "devis" ADD CONSTRAINT "devis_client_fk" FOREIGN KEY ("tenant_id","client_id") REFERENCES "public"."clients"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "devis" ADD CONSTRAINT "devis_vendeur_fk" FOREIGN KEY ("tenant_id","vendeur_id") REFERENCES "public"."utilisateurs"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paiements" ADD CONSTRAINT "paiements_tenant_id_entreprises_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."entreprises"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paiements" ADD CONSTRAINT "paiements_vente_fk" FOREIGN KEY ("tenant_id","vente_id") REFERENCES "public"."ventes"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paiements" ADD CONSTRAINT "paiements_avoir_fk" FOREIGN KEY ("tenant_id","avoir_id") REFERENCES "public"."avoirs"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paiements" ADD CONSTRAINT "paiements_depot_fk" FOREIGN KEY ("tenant_id","depot_id") REFERENCES "public"."depots"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paiements" ADD CONSTRAINT "paiements_utilisateur_fk" FOREIGN KEY ("tenant_id","utilisateur_id") REFERENCES "public"."utilisateurs"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paiements" ADD CONSTRAINT "paiements_cloture_fk" FOREIGN KEY ("tenant_id","cloture_id") REFERENCES "public"."clotures_caisse"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paniers" ADD CONSTRAINT "paniers_tenant_id_entreprises_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."entreprises"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paniers" ADD CONSTRAINT "paniers_utilisateur_fk" FOREIGN KEY ("tenant_id","utilisateur_id") REFERENCES "public"."utilisateurs"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vente_lignes" ADD CONSTRAINT "vente_lignes_tenant_id_entreprises_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."entreprises"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vente_lignes" ADD CONSTRAINT "vente_lignes_vente_fk" FOREIGN KEY ("tenant_id","vente_id") REFERENCES "public"."ventes"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vente_lignes" ADD CONSTRAINT "vente_lignes_produit_fk" FOREIGN KEY ("tenant_id","produit_id") REFERENCES "public"."produits"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ventes" ADD CONSTRAINT "ventes_tenant_id_entreprises_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."entreprises"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ventes" ADD CONSTRAINT "ventes_client_fk" FOREIGN KEY ("tenant_id","client_id") REFERENCES "public"."clients"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ventes" ADD CONSTRAINT "ventes_depot_fk" FOREIGN KEY ("tenant_id","depot_id") REFERENCES "public"."depots"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ventes" ADD CONSTRAINT "ventes_vendeur_fk" FOREIGN KEY ("tenant_id","vendeur_id") REFERENCES "public"."utilisateurs"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ventes" ADD CONSTRAINT "ventes_devis_fk" FOREIGN KEY ("tenant_id","devis_id") REFERENCES "public"."devis"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "avoirs_vente_idx" ON "avoirs" USING btree ("tenant_id","vente_id");--> statement-breakpoint
CREATE INDEX "avoirs_date_idx" ON "avoirs" USING btree ("tenant_id","cree_le");--> statement-breakpoint
CREATE INDEX "clients_nom_idx" ON "clients" USING btree ("tenant_id","nom","id");--> statement-breakpoint
CREATE INDEX "clotures_caisse_date_idx" ON "clotures_caisse" USING btree ("tenant_id","depot_id","cree_le");--> statement-breakpoint
CREATE INDEX "devis_date_idx" ON "devis" USING btree ("tenant_id","cree_le");--> statement-breakpoint
CREATE INDEX "paiements_vente_idx" ON "paiements" USING btree ("tenant_id","vente_id");--> statement-breakpoint
CREATE INDEX "paiements_caisse_idx" ON "paiements" USING btree ("tenant_id","depot_id") WHERE cloture_id IS NULL;--> statement-breakpoint
CREATE INDEX "vente_lignes_produit_idx" ON "vente_lignes" USING btree ("tenant_id","produit_id");--> statement-breakpoint
CREATE INDEX "ventes_date_idx" ON "ventes" USING btree ("tenant_id","cree_le");--> statement-breakpoint
CREATE INDEX "ventes_client_idx" ON "ventes" USING btree ("tenant_id","client_id","cree_le");