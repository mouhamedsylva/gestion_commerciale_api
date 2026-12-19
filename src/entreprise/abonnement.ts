import type { entreprises } from '../bdd/schema';

const JOUR_MS = 24 * 3600_000;
export const JOURS_GRACE = 7;

export type StatutAbonnement = 'essai' | 'actif' | 'grace' | 'lecture_seule';

/**
 * Statut déduit des dates : aucune tâche planifiée n'est nécessaire pour
 * passer en grâce puis en lecture seule. Les données ne sont jamais supprimées.
 */
export function etatAbonnement(
  e: Pick<
    typeof entreprises.$inferSelect,
    'plan' | 'essaiFinLe' | 'abonnementFinLe'
  >,
  maintenant = new Date(),
) {
  const finLe = e.abonnementFinLe ?? e.essaiFinLe;
  const lectureSeuleLe = new Date(finLe.getTime() + JOURS_GRACE * JOUR_MS);
  let statut: StatutAbonnement;
  if (maintenant < finLe) statut = e.abonnementFinLe ? 'actif' : 'essai';
  else statut = maintenant < lectureSeuleLe ? 'grace' : 'lecture_seule';
  return { plan: e.plan, statut, finLe, lectureSeuleLe };
}
export type Abonnement = ReturnType<typeof etatAbonnement>;
