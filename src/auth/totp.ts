import { createHmac, timingSafeEqual } from 'node:crypto';

/* TOTP (RFC 6238) : SHA-1, 6 chiffres, 30 s — ce qu'attendent
   Google Authenticator et les applications équivalentes. */
const PERIODE_S = 30;
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32(octets: Buffer): string {
  let bits = '';
  for (const o of octets) bits += o.toString(2).padStart(8, '0');
  return bits.replace(
    /.{1,5}/g,
    (b) => ALPHABET[parseInt(b.padEnd(5, '0'), 2)],
  );
}

export const pasCourant = (maintenant = Date.now()) =>
  Math.floor(maintenant / 1000 / PERIODE_S);

export function codeTotp(secret: Buffer, pas: number): string {
  const compteur = Buffer.alloc(8);
  compteur.writeBigUInt64BE(BigInt(pas));
  const h = createHmac('sha1', secret).update(compteur).digest();
  const valeur = h.readUInt32BE(h[h.length - 1] & 0xf) & 0x7fffffff;
  return String(valeur % 1_000_000).padStart(6, '0');
}

/** Renvoie la période du code accepté, à ±30 s près, sinon `null`. */
export function verifierTotp(
  secret: Buffer,
  code: string,
  dernierPas: number | null,
  maintenant = Date.now(),
): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const courant = pasCourant(maintenant);
  for (const pas of [courant - 1, courant, courant + 1]) {
    if (dernierPas !== null && pas <= dernierPas) continue;
    if (timingSafeEqual(Buffer.from(codeTotp(secret, pas)), Buffer.from(code)))
      return pas;
  }
  return null;
}

export function uriTotp(secret: Buffer, compte: string): string {
  const emetteur = encodeURIComponent('Gestion commerciale');
  return `otpauth://totp/${emetteur}:${encodeURIComponent(compte)}?secret=${base32(secret)}&issuer=${emetteur}`;
}
