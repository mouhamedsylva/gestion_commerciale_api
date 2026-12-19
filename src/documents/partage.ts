import { createHmac, timingSafeEqual } from 'node:crypto';

/** L'ordre est enregistré dans les liens déjà envoyés : ajouter à la fin. */
export const GENRES = [
  'vente',
  'devis',
  'avoir',
  'paiement',
  'bon-livraison',
] as const;
export type Genre = (typeof GENRES)[number];

export interface Partage {
  tenantId: string;
  genre: Genre;
  id: string;
}

const DUREE_S = 30 * 24 * 3600;
const TAILLE = 37;
const SIGNATURE = 16;

const octets = (uuid: string) => Buffer.from(uuid.replace(/-/g, ''), 'hex');
const uuid = (o: Buffer) =>
  o
    .toString('hex')
    .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');

/** Clé propre aux liens : un lien ne peut pas servir de jeton d'accès. */
const signer = (secret: string, contenu: Buffer) =>
  createHmac('sha256', createHmac('sha256', secret).update('partage').digest())
    .update(contenu)
    .digest()
    .subarray(0, SIGNATURE);

/** Jeton court et signé, pour qu'un client ouvre son document sans compte. */
export function creerLien(secret: string, p: Partage) {
  const expire = Math.floor(Date.now() / 1000) + DUREE_S;
  const contenu = Buffer.alloc(TAILLE);
  octets(p.tenantId).copy(contenu, 0);
  octets(p.id).copy(contenu, 16);
  contenu.writeUInt8(GENRES.indexOf(p.genre), 32);
  contenu.writeUInt32BE(expire, 33);
  return {
    jeton: Buffer.concat([contenu, signer(secret, contenu)]).toString(
      'base64url',
    ),
    expireLe: new Date(expire * 1000),
  };
}

export function lireLien(secret: string, jeton: string): Partage | null {
  const brut = Buffer.from(jeton, 'base64url');
  if (brut.length !== TAILLE + SIGNATURE) return null;
  const contenu = brut.subarray(0, TAILLE);
  if (!timingSafeEqual(signer(secret, contenu), brut.subarray(TAILLE))) {
    return null;
  }
  if (contenu.readUInt32BE(33) * 1000 < Date.now()) return null;
  return {
    tenantId: uuid(contenu.subarray(0, 16)),
    id: uuid(contenu.subarray(16, 32)),
    genre: GENRES[contenu.readUInt8(32)],
  };
}
