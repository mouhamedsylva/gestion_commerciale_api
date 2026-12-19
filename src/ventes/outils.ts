import { sql } from 'drizzle-orm';
import type { Tx } from '../bdd/bdd.service';
import { entreprises } from '../bdd/schema';
import type { Client } from '../clients/clients.service';
import { PARAMETRES_DEFAUT } from '../entreprise/parametres';
import type { ClientFige, Emetteur } from './types';

/**
 * Met en file les demandes qui portent le même identifiant : la seconde voit
 * ce que la première a enregistré, au lieu de le répéter.
 */
export async function verrouillerDemande(tx: Tx, id: string) {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${id}, 0))`,
  );
}

export async function figerEmetteur(tx: Tx): Promise<Emetteur> {
  const [e] = await tx.select().from(entreprises);
  const { piedDePage, coordonneesPaiement } = {
    ...PARAMETRES_DEFAUT,
    ...e.parametres,
  };
  const { nom, telephone, email, adresse, ninea, rccm } = e;
  return {
    nom,
    telephone,
    email,
    adresse,
    ninea,
    rccm,
    piedDePage,
    coordonneesPaiement,
  };
}

export function figerClient(
  client: Client | null,
  nomDePassage?: string | null,
): ClientFige | null {
  if (!client) return nomDePassage ? { nom: nomDePassage } : null;
  const { nom, telephone, email, adresse, ninea, rccm } = client;
  return { nom, telephone, email, adresse, ninea, rccm };
}

/** Le Sénégal est à l'heure UTC toute l'année. */
export const jourDans = (jours: number) =>
  new Date(Date.now() + jours * 86_400_000).toISOString().slice(0, 10);
export const aujourdhui = () => jourDans(0);
