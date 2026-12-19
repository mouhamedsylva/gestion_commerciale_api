ALTER TABLE clients ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY isolation ON clients USING (tenant_id = tenant_courant());--> statement-breakpoint
ALTER TABLE devis ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY isolation ON devis USING (tenant_id = tenant_courant());--> statement-breakpoint
ALTER TABLE ventes ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY isolation ON ventes USING (tenant_id = tenant_courant());--> statement-breakpoint
ALTER TABLE vente_lignes ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY isolation ON vente_lignes USING (tenant_id = tenant_courant());--> statement-breakpoint
ALTER TABLE avoirs ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY isolation ON avoirs USING (tenant_id = tenant_courant());--> statement-breakpoint
ALTER TABLE avoir_lignes ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY isolation ON avoir_lignes USING (tenant_id = tenant_courant());--> statement-breakpoint
ALTER TABLE clotures_caisse ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY isolation ON clotures_caisse USING (tenant_id = tenant_courant());--> statement-breakpoint
ALTER TABLE paiements ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY isolation ON paiements USING (tenant_id = tenant_courant());--> statement-breakpoint
ALTER TABLE bons_livraison ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY isolation ON bons_livraison USING (tenant_id = tenant_courant());--> statement-breakpoint
ALTER TABLE paniers ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY isolation ON paniers USING (tenant_id = tenant_courant());--> statement-breakpoint
-- Documents validés : ajout seul, sauf les colonnes de suivi.
GRANT SELECT, INSERT ON devis, ventes, vente_lignes, avoirs, avoir_lignes, clotures_caisse, paiements, bons_livraison TO gestion_app;--> statement-breakpoint
GRANT UPDATE (statut) ON devis TO gestion_app;--> statement-breakpoint
GRANT UPDATE (paye, avoirs, reste_du) ON ventes TO gestion_app;--> statement-breakpoint
GRANT UPDATE (quantite_retournee, montant_retourne) ON vente_lignes TO gestion_app;--> statement-breakpoint
GRANT UPDATE (cloture_id) ON paiements TO gestion_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON clients TO gestion_app;--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON paniers TO gestion_app;--> statement-breakpoint
-- Nouvelle permission, ajoutée aux gérants des entreprises déjà inscrites.
UPDATE roles SET permissions = array_append(permissions, 'ventes:cloturer')
WHERE code = 'gerant' AND NOT 'ventes:cloturer' = ANY(permissions);
