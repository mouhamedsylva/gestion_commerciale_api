import { Injectable, NotFoundException } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service';
import { BddService } from '../bdd/bdd.service';
import { logos } from '../bdd/schema';
import type { Acteur } from '../commun/acteur';
import type { Image } from '../commun/images';

export const TAILLE_MAX_LOGO = 500 * 1024;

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

  async remplacer(acteur: Acteur, image: Image) {
    const { type, empreinte } = image;
    await this.bdd.pourEntreprise(acteur.tenantId, async (tx) => {
      await tx
        .insert(logos)
        .values({ tenantId: acteur.tenantId, ...image })
        .onConflictDoUpdate({
          target: logos.tenantId,
          set: image,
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
