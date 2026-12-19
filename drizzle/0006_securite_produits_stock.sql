ALTER TABLE compteurs ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY isolation ON compteurs USING (tenant_id = tenant_courant());--> statement-breakpoint
ALTER TABLE depots ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY isolation ON depots USING (tenant_id = tenant_courant());--> statement-breakpoint
ALTER TABLE categories ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY isolation ON categories USING (tenant_id = tenant_courant());--> statement-breakpoint
ALTER TABLE produits ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY isolation ON produits USING (tenant_id = tenant_courant());--> statement-breakpoint
ALTER TABLE unites_produit ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY isolation ON unites_produit USING (tenant_id = tenant_courant());--> statement-breakpoint
ALTER TABLE tarifs ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY isolation ON tarifs USING (tenant_id = tenant_courant());--> statement-breakpoint
ALTER TABLE photos_produits ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY isolation ON photos_produits USING (tenant_id = tenant_courant());--> statement-breakpoint
ALTER TABLE stocks ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY isolation ON stocks USING (tenant_id = tenant_courant());--> statement-breakpoint
ALTER TABLE mouvements_stock ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY isolation ON mouvements_stock USING (tenant_id = tenant_courant());--> statement-breakpoint
ALTER TABLE transferts ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY isolation ON transferts USING (tenant_id = tenant_courant());--> statement-breakpoint
ALTER TABLE inventaires ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY isolation ON inventaires USING (tenant_id = tenant_courant());--> statement-breakpoint
ALTER TABLE inventaire_lignes ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY isolation ON inventaire_lignes USING (tenant_id = tenant_courant());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON compteurs, depots, produits, stocks, inventaires, inventaire_lignes TO gestion_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON categories, unites_produit, tarifs, photos_produits TO gestion_app;--> statement-breakpoint
-- Journal des mouvements et bons de transfert : ajout seul.
GRANT SELECT, INSERT ON mouvements_stock, transferts TO gestion_app;--> statement-breakpoint
-- Les entreprises déjà inscrites reçoivent leur premier dépôt.
INSERT INTO depots (tenant_id, nom) SELECT id, 'Boutique principale' FROM entreprises;
