import { createHash, randomBytes } from 'node:crypto';

/*
 * Jetons opaques `entreprise.identifiant.secret`. L'entreprise y figure pour
 * ouvrir le bon contexte RLS ; seul le secret, haché en base, donne l'accès.
 */
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export const empreinte = (secret: string) =>
  createHash('sha256').update(secret).digest('hex');

export const nouveauSecret = () => randomBytes(32).toString('base64url');

export const composerJeton = (tenantId: string, id: string, secret: string) =>
  `${tenantId}.${id}.${secret}`;

export function lireJeton(jeton: string) {
  const [tenantId, id, secret] = jeton.split('.');
  if (!UUID.test(tenantId) || !UUID.test(id ?? '') || !secret) return null;
  return { tenantId, id, secret };
}
