CREATE TABLE "logos" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"type" text NOT NULL,
	"contenu" "bytea" NOT NULL,
	"empreinte" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reinitialisations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"utilisateur_id" uuid NOT NULL,
	"jeton_hash" text NOT NULL,
	"expire_le" timestamp with time zone NOT NULL,
	"utilisee_le" timestamp with time zone,
	"cree_le" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "entreprises" ADD COLUMN "abonnement_fin_le" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "utilisateurs" ADD COLUMN "totp_secret" text;--> statement-breakpoint
ALTER TABLE "utilisateurs" ADD COLUMN "totp_active_le" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "utilisateurs" ADD COLUMN "totp_dernier_pas" bigint;--> statement-breakpoint
ALTER TABLE "utilisateurs" ADD COLUMN "codes_secours" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "logos" ADD CONSTRAINT "logos_tenant_id_entreprises_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."entreprises"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reinitialisations" ADD CONSTRAINT "reinitialisations_tenant_id_entreprises_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."entreprises"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reinitialisations" ADD CONSTRAINT "reinitialisations_utilisateur_fk" FOREIGN KEY ("tenant_id","utilisateur_id") REFERENCES "public"."utilisateurs"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "reinitialisations_utilisateur_idx" ON "reinitialisations" USING btree ("tenant_id","utilisateur_id");