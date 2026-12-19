import { sql } from 'drizzle-orm';
import type { Tx } from './bdd.service';
import { compteurs } from './schema';

/**
 * Réserve `nombre` valeurs consécutives et renvoie la première. La ligne reste
 * verrouillée jusqu'à la fin de la transaction : ni trou, ni doublon.
 */
export async function reserver(
  tx: Tx,
  tenantId: string,
  cle: string,
  nombre = 1,
): Promise<number> {
  const [{ valeur }] = await tx
    .insert(compteurs)
    .values({ tenantId, cle, valeur: nombre })
    .onConflictDoUpdate({
      target: [compteurs.tenantId, compteurs.cle],
      set: { valeur: sql`${compteurs.valeur} + ${nombre}` },
    })
    .returning({ valeur: compteurs.valeur });
  return valeur - nombre + 1;
}

/** Numéro de document : `TRF-2026-00001`, ou `TRF-00001` sans l'année. */
export async function numeroter(
  tx: Tx,
  tenantId: string,
  prefixe: string,
  avecAnnee = true,
) {
  // Le Sénégal est à l'heure UTC toute l'année.
  const serie = avecAnnee
    ? `${prefixe}-${new Date().getUTCFullYear()}`
    : prefixe;
  const n = await reserver(tx, tenantId, serie.replace('-', ':'));
  return `${serie}-${String(n).padStart(5, '0')}`;
}
