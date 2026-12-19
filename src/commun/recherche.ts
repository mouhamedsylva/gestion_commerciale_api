import type { AnyColumn } from 'drizzle-orm';
import { and, sql } from 'drizzle-orm';
import { sansAccents } from './validation';

/**
 * Tous les mots doivent être présents, dans n'importe quel ordre. La colonne
 * doit contenir un texte passé par `sansAccents`.
 */
export function contientMots(colonne: AnyColumn, saisie: string | undefined) {
  const mots = sansAccents(saisie ?? '')
    .split(/\s+/)
    .filter(Boolean);
  return and(
    ...mots.map(
      (m) => sql`${colonne} LIKE ${`%${m.replace(/[\\%_]/g, '\\$&')}%`}`,
    ),
  );
}
