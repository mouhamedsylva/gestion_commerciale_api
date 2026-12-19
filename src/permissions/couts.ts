import type { Acteur } from '../commun/acteur';
import { possede } from './catalogue';

const CHAMPS = new Set([
  'prixAchat',
  'coutMoyen',
  'coutUnitaire',
  'valeurStock',
  'valeurEcart',
]);

export const voitCouts = (acteur: Acteur) =>
  possede(acteur.permissions, 'sensible:voir_prix_achat');

function retirer(valeur: unknown): unknown {
  if (Array.isArray(valeur)) return valeur.map(retirer);
  if (
    valeur === null ||
    typeof valeur !== 'object' ||
    Object.getPrototypeOf(valeur) !== Object.prototype
  ) {
    return valeur;
  }
  return Object.fromEntries(
    Object.entries(valeur)
      .filter(([cle]) => !CHAMPS.has(cle))
      .map(([cle, v]) => [cle, retirer(v)]),
  );
}

/** Retire tout prix d'achat de la réponse si l'utilisateur n'y a pas droit. */
export function masquerCouts<T>(acteur: Acteur, reponse: T): T {
  return voitCouts(acteur) ? reponse : (retirer(reponse) as T);
}
