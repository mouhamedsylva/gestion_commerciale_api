import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../audit/audit.service';
import type { Tx } from '../bdd/bdd.service';
import { BddService } from '../bdd/bdd.service';
import { numeroter } from '../bdd/compteurs';
import { clients, paiements, ventes } from '../bdd/schema';
import { verrouillerClient } from '../clients/clients.service';
import type { Acteur } from '../commun/acteur';
import { lireParametres } from '../entreprise/lire-parametres';
import { PREFIXES } from '../entreprise/parametres';
import { masquerCouts } from '../permissions/couts';
import { LectureService } from './lecture.service';
import { verrouillerDemande } from './outils';
import { TarificationService } from './tarification.service';
import type { EncaisserDto, ReglementDto } from './ventes.dto';

@Injectable()
export class PaiementsService {
  constructor(
    private readonly bdd: BddService,
    private readonly audit: AuditService,
    private readonly lecture: LectureService,
    private readonly tarification: TarificationService,
  ) {}

  /** Paiement reçu après la vente ; renvoie la vente à jour. */
  async encaisser(acteur: Acteur, venteId: string, dto: EncaisserDto) {
    const apres = await this.bdd.pourEntreprise(acteur.tenantId, async (tx) => {
      const id = dto.id ?? randomUUID();
      await verrouillerDemande(tx, id);
      const vente = await this.lecture.verrouillerVente(tx, venteId);
      const [deja] = await tx
        .select({ venteId: paiements.venteId })
        .from(paiements)
        .where(eq(paiements.id, id));
      if (deja) {
        if (deja.venteId !== venteId) {
          throw new ConflictException('Ce paiement est déjà enregistré');
        }
        return this.lecture.vente(tx, venteId);
      }
      if (dto.montant > vente.resteDu) {
        throw new ConflictException({
          statusCode: 409,
          code: 'PAIEMENT_TROP_ELEVE',
          message: `Il reste ${vente.resteDu} F à payer`,
          resteDu: vente.resteDu,
        });
      }
      await this.exigerModes(tx, [dto]);
      if (vente.clientId) await verrouillerClient(tx, vente.clientId);
      const resteDu = vente.resteDu - dto.montant;
      await tx
        .update(ventes)
        .set({ paye: vente.paye + dto.montant, resteDu })
        .where(eq(ventes.id, venteId));
      await this.ajusterSolde(tx, vente.clientId, -dto.montant);
      const depotId = dto.depotId
        ? await this.tarification.depot(tx, dto.depotId)
        : vente.depotId;
      const numero = await this.inserer(tx, acteur, dto, {
        id,
        venteId,
        depotId,
        resteApres: resteDu,
      });
      await this.audit.consigner(tx, acteur, {
        action: 'paiement',
        entite: 'vente',
        entiteId: venteId,
        apres: { numero, mode: dto.mode, montant: dto.montant, resteDu },
      });
      return this.lecture.vente(tx, venteId);
    });
    return masquerCouts(acteur, apres);
  }

  /** Un montant négatif est un remboursement. */
  async inserer(
    tx: Tx,
    acteur: Acteur,
    { mode, montant, recu, reference }: ReglementDto,
    suite: {
      id?: string;
      venteId: string;
      depotId: string;
      resteApres: number;
      avoirId?: string;
    },
  ) {
    const numero = await numeroter(tx, acteur.tenantId, PREFIXES.paiement);
    await tx.insert(paiements).values({
      ...suite,
      id: suite.id ?? randomUUID(),
      tenantId: acteur.tenantId,
      numero,
      mode,
      montant,
      recu,
      reference,
      utilisateurId: acteur.id,
    });
    return numero;
  }

  async exigerModes(tx: Tx, reglements: ReglementDto[]) {
    const { modesPaiement } = await lireParametres(tx);
    for (const r of reglements) {
      if (!modesPaiement.includes(r.mode)) {
        throw new BadRequestException(
          `Le mode de paiement « ${r.mode} » n’est pas activé`,
        );
      }
      if (r.recu === undefined) continue;
      if (r.mode !== 'especes' || r.recu < r.montant) {
        throw new BadRequestException(
          'Le montant reçu concerne les espèces et doit couvrir le paiement',
        );
      }
    }
  }

  async ajusterSolde(tx: Tx, clientId: string | null, ecart: number) {
    if (!clientId || !ecart) return;
    await tx
      .update(clients)
      .set({ solde: sql`${clients.solde} + ${ecart}` })
      .where(eq(clients.id, clientId));
  }
}
