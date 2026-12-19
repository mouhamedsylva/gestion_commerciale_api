import type { Tx } from '../bdd/bdd.service';
import { entreprises } from '../bdd/schema';
import type { Parametres } from './parametres';
import { PARAMETRES_DEFAUT } from './parametres';

/** Paramètres de l'entreprise courante, complétés par les valeurs par défaut. */
export async function lireParametres(tx: Tx): Promise<Parametres> {
  const [e] = await tx
    .select({ parametres: entreprises.parametres })
    .from(entreprises);
  return { ...PARAMETRES_DEFAUT, ...e.parametres };
}
