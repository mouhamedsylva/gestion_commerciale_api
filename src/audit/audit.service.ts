import { Injectable } from '@nestjs/common';
import { and, desc, eq, gte, lt } from 'drizzle-orm';
import type { Tx } from '../bdd/bdd.service';
import { BddService } from '../bdd/bdd.service';
import { journalAudit, utilisateurs } from '../bdd/schema';
import type { Acteur } from '../commun/acteur';
import { decalage } from '../commun/pagination';
import { masquerCouts } from '../permissions/couts';
import type { FiltreAuditDto } from './audit.dto';

export interface EvenementAudit {
  action: string;
  entite: string;
  entiteId?: string;
  avant?: unknown;
  apres?: unknown;
}

@Injectable()
export class AuditService {
  constructor(private readonly bdd: BddService) {}

  /** À appeler dans la transaction de l'action : l'un ne va pas sans l'autre. */
  async consigner(
    tx: Tx,
    auteur: Pick<Acteur, 'id' | 'tenantId' | 'ip'>,
    evenement: EvenementAudit,
  ) {
    await tx.insert(journalAudit).values({
      ...evenement,
      tenantId: auteur.tenantId,
      utilisateurId: auteur.id,
      adresseIp: auteur.ip,
    });
  }

  async lister(acteur: Acteur, f: FiltreAuditDto) {
    const lignes = await this.bdd.pourEntreprise(acteur.tenantId, (tx) =>
      tx
        .select({
          id: journalAudit.id,
          action: journalAudit.action,
          entite: journalAudit.entite,
          entiteId: journalAudit.entiteId,
          avant: journalAudit.avant,
          apres: journalAudit.apres,
          adresseIp: journalAudit.adresseIp,
          creeLe: journalAudit.creeLe,
          utilisateur: { id: utilisateurs.id, nom: utilisateurs.nom },
        })
        .from(journalAudit)
        .leftJoin(utilisateurs, eq(utilisateurs.id, journalAudit.utilisateurId))
        .where(
          and(
            f.utilisateurId
              ? eq(journalAudit.utilisateurId, f.utilisateurId)
              : undefined,
            f.action ? eq(journalAudit.action, f.action) : undefined,
            f.entite ? eq(journalAudit.entite, f.entite) : undefined,
            f.du ? gte(journalAudit.creeLe, new Date(f.du)) : undefined,
            f.au ? lt(journalAudit.creeLe, new Date(f.au)) : undefined,
          ),
        )
        .orderBy(desc(journalAudit.creeLe), journalAudit.id)
        .limit(f.limite)
        .offset(decalage(f)),
    );
    return masquerCouts(acteur, lignes);
  }
}
