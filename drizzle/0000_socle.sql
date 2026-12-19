CREATE TYPE "public"."plan" AS ENUM('essentiel', 'pro', 'business');--> statement-breakpoint
CREATE TYPE "public"."statut_abonnement" AS ENUM('essai', 'actif', 'grace', 'lecture_seule');--> statement-breakpoint
CREATE TYPE "public"."statut_utilisateur" AS ENUM('actif', 'desactive');--> statement-breakpoint
CREATE TABLE "entreprises" (
	"id" uuid PRIMARY KEY NOT NULL,
	"nom" text NOT NULL,
	"telephone" text,
	"email" text,
	"adresse" text,
	"ninea" text,
	"rccm" text,
	"devise" text DEFAULT 'XOF' NOT NULL,
	"plan" "plan" DEFAULT 'business' NOT NULL,
	"statut_abonnement" "statut_abonnement" DEFAULT 'essai' NOT NULL,
	"essai_fin_le" timestamp with time zone NOT NULL,
	"parametres" jsonb NOT NULL,
	"cree_le" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "journal_audit" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"utilisateur_id" uuid,
	"action" text NOT NULL,
	"entite" text NOT NULL,
	"entite_id" uuid,
	"avant" jsonb,
	"apres" jsonb,
	"adresse_ip" "inet",
	"cree_le" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "roles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"code" text,
	"nom" text NOT NULL,
	"permissions" text[] DEFAULT '{}'::text[] NOT NULL,
	"cree_le" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "roles_tenant_id_unique" UNIQUE("tenant_id","id"),
	CONSTRAINT "roles_nom_unique" UNIQUE("tenant_id","nom")
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"utilisateur_id" uuid NOT NULL,
	"jeton_hash" text NOT NULL,
	"jeton_precedent_hash" text,
	"renouvelee_le" timestamp with time zone DEFAULT now() NOT NULL,
	"expire_le" timestamp with time zone NOT NULL,
	"revoquee_le" timestamp with time zone,
	"adresse_ip" "inet",
	"appareil" text,
	"cree_le" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "utilisateurs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"role_id" uuid NOT NULL,
	"nom" text NOT NULL,
	"email" text,
	"telephone" text,
	"mot_de_passe_hash" text NOT NULL,
	"pin_hash" text,
	"statut" "statut_utilisateur" DEFAULT 'actif' NOT NULL,
	"echecs_connexion" integer DEFAULT 0 NOT NULL,
	"verrouille_jusqua" timestamp with time zone,
	"derniere_connexion_le" timestamp with time zone,
	"cree_le" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "utilisateurs_email_unique" UNIQUE("email"),
	CONSTRAINT "utilisateurs_telephone_unique" UNIQUE("telephone"),
	CONSTRAINT "utilisateurs_tenant_id_unique" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
ALTER TABLE "journal_audit" ADD CONSTRAINT "journal_audit_tenant_id_entreprises_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."entreprises"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_audit" ADD CONSTRAINT "journal_audit_utilisateur_fk" FOREIGN KEY ("tenant_id","utilisateur_id") REFERENCES "public"."utilisateurs"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roles" ADD CONSTRAINT "roles_tenant_id_entreprises_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."entreprises"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_tenant_id_entreprises_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."entreprises"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_utilisateur_fk" FOREIGN KEY ("tenant_id","utilisateur_id") REFERENCES "public"."utilisateurs"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "utilisateurs" ADD CONSTRAINT "utilisateurs_tenant_id_entreprises_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."entreprises"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "utilisateurs" ADD CONSTRAINT "utilisateurs_role_fk" FOREIGN KEY ("tenant_id","role_id") REFERENCES "public"."roles"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "journal_audit_date_idx" ON "journal_audit" USING btree ("tenant_id","cree_le" DESC NULLS LAST,"id");--> statement-breakpoint
CREATE INDEX "sessions_utilisateur_idx" ON "sessions" USING btree ("tenant_id","utilisateur_id");--> statement-breakpoint
CREATE INDEX "utilisateurs_role_idx" ON "utilisateurs" USING btree ("tenant_id","role_id");