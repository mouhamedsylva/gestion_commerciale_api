import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service';
import { BddService } from '../bdd/bdd.service';
import { logos } from '../bdd/schema';
import type { Acteur } from '../commun/acteur';

export const TAILLE_MAX_LOGO = 500 * 1024;

/** Se fie au contenu, jamais au type annoncé. SVG exclu : il peut porter du script. */
export function typeImage(o: Buffer): string | null {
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

@Injectable()
export class LogoService {
  constructor(
    private readonly bdd: BddService,
    private readonly audit: AuditService,
  ) {}

  async lire(acteur: Acteur) {
    const [logo] = await this.bdd.pourEntreprise(acteur.tenantId, (tx) =>
      tx.select().from(logos).where(eq(logos.tenantId, acteur.tenantId)),
    );
    if (!logo) throw new NotFoundException('Aucun logo');
    return logo;
  }

  async remplacer(acteur: Acteur, contenu: Buffer | undefined) {
    const type = contenu && typeImage(contenu);
    if (!type) {
      throw new BadRequestException('Envoyez une image PNG, JPEG ou WebP');
    }
    const empreinte = createHash('sha256').update(contenu).digest('hex');
    await this.bdd.pourEntreprise(acteur.tenantId, async (tx) => {
      await tx
        .insert(logos)
        .values({ tenantId: acteur.tenantId, type, contenu, empreinte })
        .onConflictDoUpdate({
          target: logos.tenantId,
          set: { type, contenu, empreinte },
        });
      await this.audit.consigner(tx, acteur, {
        action: 'modification',
        entite: 'logo',
        apres: { type, empreinte },
      });
    });
    return { logo: empreinte };
  }

  async supprimer(acteur: Acteur) {
    await this.bdd.pourEntreprise(acteur.tenantId, async (tx) => {
      const { rowCount } = await tx
        .delete(logos)
        .where(eq(logos.tenantId, acteur.tenantId));
      if (!rowCount) throw new NotFoundException('Aucun logo');
      await this.audit.consigner(tx, acteur, {
        action: 'suppression',
        entite: 'logo',
      });
    });
  }
}
