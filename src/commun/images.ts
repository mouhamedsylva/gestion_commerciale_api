import { BadRequestException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';

export interface Image {
  type: string;
  contenu: Buffer;
  empreinte: string;
}

/** Fichier reçu par multer, gardé en mémoire. */
export interface FichierRecu {
  buffer: Buffer;
  originalname: string;
}

/** Se fie au contenu, jamais au type annoncé. SVG exclu : il peut porter du script. */
function typeImage(o: Buffer): string | null {
  if (o.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) {
    return 'image/png';
  }
  if (o.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) {
    return 'image/jpeg';
  }
  if (
    o.toString('latin1', 0, 4) === 'RIFF' &&
    o.toString('latin1', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

export function lireImage(
  fichier: FichierRecu | undefined,
  webp = true,
): Image {
  const contenu = fichier?.buffer;
  const type = contenu && typeImage(contenu);
  if (!type || (type === 'image/webp' && !webp)) {
    throw new BadRequestException(
      `Envoyez une image ${webp ? 'PNG, JPEG ou WebP' : 'PNG ou JPEG'}`,
    );
  }
  return {
    type,
    contenu,
    empreinte: createHash('sha256').update(contenu).digest('hex'),
  };
}

/** Répond avec l'image, ou 304 si le navigateur a déjà cette version. */
export function envoyerImage(req: Request, res: Response, image: Image) {
  res.set({ ETag: `"${image.empreinte}"`, 'Cache-Control': 'private' });
  if (req.fresh) res.status(304).end();
  else res.type(image.type).send(image.contenu);
}

/** Description OpenAPI d'un envoi de fichier. */
export const CORPS_FICHIER = {
  schema: {
    type: 'object',
    required: ['fichier'],
    properties: { fichier: { type: 'string', format: 'binary' } },
  },
};
