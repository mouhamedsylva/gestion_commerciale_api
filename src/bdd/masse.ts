import type { SQL } from 'drizzle-orm';
import { getTableColumns, getTableName, sql } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import type { Tx } from './bdd.service';

/**
 * Insère beaucoup de lignes avec un seul paramètre JSON. Un INSERT classique
 * en demande un par valeur : c'est lent à construire et limité à 65 535.
 * Toutes les lignes doivent avoir les mêmes champs.
 */
export async function insererEnMasse<T extends PgTable>(
  tx: Tx,
  table: T,
  lignes: T['$inferInsert'][],
  suite: SQL = sql``,
) {
  if (!lignes.length) return;
  const colonnes = getTableColumns(table);
  const champs = Object.keys(lignes[0]).map(
    (cle) => [cle, colonnes[cle].name] as const,
  );
  const json = JSON.stringify(
    lignes.map((ligne) =>
      Object.fromEntries(
        champs.map(([cle, nom]) => [
          nom,
          (ligne as Record<string, unknown>)[cle] ?? null,
        ]),
      ),
    ),
  );
  const cible = sql.identifier(getTableName(table));
  const noms = sql.join(
    champs.map(([, nom]) => sql.identifier(nom)),
    sql`, `,
  );
  // L'ordre du tableau est conservé : il fixe l'ordre du journal de stock.
  await tx.execute(sql`
    INSERT INTO ${cible} (${noms})
    SELECT ${noms} FROM jsonb_populate_recordset(null::${cible}, ${json}::jsonb)
    ${suite}`);
}
