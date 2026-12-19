import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../audit/audit.service';
import type { Tx } from '../bdd/bdd.service';
import { BddService } from '../bdd/bdd.service';
import { numeroter } from '../bdd/compteurs';
import { cloturesCaisse, depots, paiements, utilisateurs } from '../bdd/schema';
import type { Acteur } from '../commun/acteur';
import { decalage } from '../commun/pagination';
import { PREFIXES } from '../entreprise/parametres';
import { verrouillerDemande } from './outils';
import { TarificationService } from './tarification.service';
import type { ComptageMode } from './types';
import type { CloturerDto, FiltreCloturesDto } from './ventes.dto';
import { MODES_REGLEMENT } from './ventes.dto';

/** Une caisse par dépôt : elle regroupe les paiements de tous ses vendeurs. */
@Injectable()
export class CloturesService {
  constructor(
    private readonly bdd: BddService,
    private readonly audit: AuditService,
    private readonly tarification: TarificationService,
  ) {}

  /** Encaissements nets par mode depuis la dernière clôture. */
  enCours(acteur: Acteur, depotDemande?: string) {
    return this.bdd.pourEntreprise(acteur.tenantId, async (tx) => {
      const depotId = await this.tarification.depot(tx, depotDemande);
      const modes = await tx
        .select({
          mode: paiements.mode,
          montant: sql<number>`sum(${paiements.montant})`.mapWith(Number),
          nombre: sql<number>`count(*)`.mapWith(Number),
        })
        .from(paiements)
        .where(and(eq(paiements.depotId, depotId), isNull(paiements.clotureId)))
        .groupBy(paiements.mode);
      return { depotId, modes };
    });
  }

  cloturer(acteur: Acteur, dto: CloturerDto) {
    const comptes = new Map(dto.comptes.map((c) => [c.mode, c.montant]));
    if (!comptes.has('especes')) {
      throw new BadRequestException('Comptez au moins les espèces');
    }
    return this.bdd.pourEntreprise(acteur.tenantId, async (tx) => {
      const id = dto.id ?? randomUUID();
      await verrouillerDemande(tx, id);
      if (await tx.$count(cloturesCaisse, eq(cloturesCaisse.id, id))) {
        return this.cloture(tx, id);
      }
      const depotId = await this.tarification.depot(tx, dto.depotId);
      // Une seule clôture à la fois par caisse.
      await tx
        .select({ id: depots.id })
        .from(depots)
        .where(eq(depots.id, depotId))
        .for('no key update');
      const numero = await numeroter(tx, acteur.tenantId, PREFIXES.cloture);
      const fondDeCaisse = dto.fondDeCaisse ?? 0;
      // Les paiements d'abord figés dans la clôture, puis additionnés : un
      // paiement simultané sera entièrement dans celle-ci ou dans la suivante.
      const aClore = await tx
        .select({
          id: paiements.id,
          mode: paiements.mode,
          montant: paiements.montant,
        })
        .from(paiements)
        .where(and(eq(paiements.depotId, depotId), isNull(paiements.clotureId)))
        .for('update');
      if (!aClore.length && !fondDeCaisse) {
        throw new ConflictException(
          'Aucun paiement depuis la dernière clôture',
        );
      }
      const detail = MODES_REGLEMENT.flatMap((mode): ComptageMode[] => {
        const lignes = aClore.filter((p) => p.mode === mode);
        const compte = comptes.get(mode) ?? null;
        if (!lignes.length && compte === null) return [];
        const attendu =
          lignes.reduce((s, p) => s + p.montant, 0) +
          (mode === 'especes' ? fondDeCaisse : 0);
        return [
          {
            mode,
            attendu,
            compte,
            ecart: compte === null ? null : compte - attendu,
          },
        ];
      });
      const ecart = detail.reduce((s, d) => s + (d.ecart ?? 0), 0);
      await tx.insert(cloturesCaisse).values({
        id,
        tenantId: acteur.tenantId,
        numero,
        depotId,
        fondDeCaisse,
        detail,
        ecart,
        note: dto.note,
        utilisateurId: acteur.id,
      });
      await tx.execute(sql`
        UPDATE paiements SET cloture_id = ${id}
        WHERE id IN (SELECT value::uuid FROM jsonb_array_elements_text(
          ${JSON.stringify(aClore.map((p) => p.id))}::jsonb))`);
      await this.audit.consigner(tx, acteur, {
        action: 'cloture',
        entite: 'caisse',
        entiteId: id,
        apres: { numero, detail, ecart },
      });
      return this.cloture(tx, id);
    });
  }

  lister(acteur: Acteur, f: FiltreCloturesDto) {
    const filtre = f.depotId
      ? eq(cloturesCaisse.depotId, f.depotId)
      : undefined;
    return this.bdd.pourEntreprise(acteur.tenantId, async (tx) => ({
      total: await tx.$count(cloturesCaisse, filtre),
      lignes: await this.requete(tx)
        .where(filtre)
        .orderBy(desc(cloturesCaisse.creeLe))
        .limit(f.limite)
        .offset(decalage(f)),
    }));
  }

  private async cloture(tx: Tx, id: string) {
    const [c] = await this.requete(tx).where(eq(cloturesCaisse.id, id));
    return c;
  }

  private requete(tx: Tx) {
    return tx
      .select({
        id: cloturesCaisse.id,
        numero: cloturesCaisse.numero,
        creeLe: cloturesCaisse.creeLe,
        depot: { id: depots.id, nom: depots.nom },
        utilisateur: { id: utilisateurs.id, nom: utilisateurs.nom },
        fondDeCaisse: cloturesCaisse.fondDeCaisse,
        detail: cloturesCaisse.detail,
        ecart: cloturesCaisse.ecart,
        note: cloturesCaisse.note,
      })
      .from(cloturesCaisse)
      .innerJoin(depots, eq(depots.id, cloturesCaisse.depotId))
      .innerJoin(
        utilisateurs,
        eq(utilisateurs.id, cloturesCaisse.utilisateurId),
      );
  }
}
