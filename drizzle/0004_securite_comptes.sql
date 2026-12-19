ALTER TABLE reinitialisations ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE logos ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY isolation ON reinitialisations USING (tenant_id = tenant_courant());--> statement-breakpoint
CREATE POLICY isolation ON logos USING (tenant_id = tenant_courant());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON reinitialisations TO gestion_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON logos TO gestion_app;
