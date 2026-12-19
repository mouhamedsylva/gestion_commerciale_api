-- Isolation entre entreprises : le rôle applicatif `gestion_app` ne voit que
-- les lignes du tenant défini par `app.tenant_id` dans la transaction.
-- Sans tenant défini, aucune ligne n'est visible.
CREATE FUNCTION tenant_courant() RETURNS uuid
  LANGUAGE sql STABLE
  AS $$ SELECT nullif(current_setting('app.tenant_id', true), '')::uuid $$;
--> statement-breakpoint
ALTER TABLE entreprises ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE roles ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE utilisateurs ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE sessions ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE journal_audit ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY isolation ON entreprises USING (id = tenant_courant());--> statement-breakpoint
CREATE POLICY isolation ON roles USING (tenant_id = tenant_courant());--> statement-breakpoint
CREATE POLICY isolation ON utilisateurs USING (tenant_id = tenant_courant());--> statement-breakpoint
CREATE POLICY isolation ON sessions USING (tenant_id = tenant_courant());--> statement-breakpoint
CREATE POLICY isolation ON journal_audit USING (tenant_id = tenant_courant());--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO gestion_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON entreprises, utilisateurs, sessions TO gestion_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON roles TO gestion_app;--> statement-breakpoint
-- Journal d'audit : ni modification ni suppression possibles pour l'application.
GRANT SELECT, INSERT ON journal_audit TO gestion_app;--> statement-breakpoint
-- Seul accès inter-entreprises : retrouver le compte lors de la connexion.
CREATE FUNCTION trouver_compte(identifiant text)
  RETURNS TABLE (id uuid, tenant_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public
  AS $$
    SELECT u.id, u.tenant_id FROM public.utilisateurs u
    WHERE u.email = identifiant OR u.telephone = identifiant
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION trouver_compte(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION trouver_compte(text) TO gestion_app;
