import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../audit/audit.service';
import type { Tx } from '../bdd/bdd.service';
import { BddService } from '../bdd/bdd.service';
import { numeroter } from '../bdd/compteurs';
import { insererEnMasse } from '../bdd/masse';
import { avoirLignes, avoirs, venteLignes, ventes } from '../bdd/schema';
import { verrouillerClient } from '../clients/clients.service';
import type { Acteur } from '../commun/acteur';
import { lireParametres } from '../entreprise/lire-parametres';
import { arrondirQuantite } from '../stock/calculs';
import { MouvementsService } from '../stock/mouvements.service';
import { partRetournee } from './calcul';
import { LectureService } from './lecture.service';
import { figerEmetteur, verrouillerDemande } from './outils';
import { PaiementsService } from './paiements.service';
import { TarificationService } from './tarification.service';
import type { AvoirDto, LigneAvoirDto } from './ventes.dto';

type LigneVendue = Awaited<ReturnType<LectureService['lignes']>>[number];

@Injectable()
export class AvoirsService {
  constructor(
    private readonly bdd: BddService,
    private readonly audit: AuditService,
    private readonly mouvements: MouvementsService,
    private readonly paiements: PaiementsService,
    private readonly tarification: TarificationService,
    private readonly lecture: LectureService,
  ) {}

  /**
   * Retour partiel ou annulation complète. L'avoir réduit d'abord ce que le
   * client doit encore ; seul l'excédent lui est rendu.
   */
  creer(acteur: Acteur, venteId: string, dto: AvoirDto) {
    return this.bdd.pourEntreprise(acteur.tenantId, async (tx) => {
      const id = dto.id ?? randomUUID();
      await verrouillerDemande(tx, id);
      if (await tx.$count(avoirs, eq(avoirs.id, id))) return this.avoir(tx, id);

      const vente = await this.lecture.verrouillerVente(tx, venteId);
      const retours = this.retours(
        await this.lecture.lignes(tx, venteId),
        dto.lignes,
      );
      const total = retours.reduce((s, r) => s + r.part.total, 0);
      const deduit = Math.min(total, vente.resteDu);
      const rembourse = total - deduit;
      const mode = dto.modeRemboursement;
      if (rembourse && !mode) {
        throw new BadRequestException({
          statusCode: 400,
          code: 'MODE_REMBOURSEMENT_REQUIS',
          message: `Indiquez comment rendre ${rembourse} F au client`,
          rembourse,
        });
      }
      if (rembourse && mode) {
        await this.paiements.exigerModes(tx, [{ mode, montant: rembourse }]);
      }
      if (vente.clientId) await verrouillerClient(tx, vente.clientId);
      const depotId = dto.depotId
        ? await this.tarification.depot(tx, dto.depotId)
        : vente.depotId;
      await this.mouvements.appliquer(
        tx,
        acteur,
        retours
          .filter((r) => r.reintegrer && r.part.quantiteBase > 0)
          .map(({ ligne, part }) => ({
            produitId: ligne.produitId,
            depotId,
            type: 'retour_client',
            quantite: part.quantiteBase,
            // La marchandise revient à la valeur où elle était sortie.
            coutUnitaire: ligne.coutUnitaire,
            motif: dto.motif,
            source: { type: 'avoir', id },
          })),
      );

      const p = await lireParametres(tx);
      const emetteur = await figerEmetteur(tx);
      const numero = await numeroter(
        tx,
        acteur.tenantId,
        p.prefixeAvoir,
        p.numerotationAvecAnnee,
      );
      await tx.insert(avoirs).values({
        id,
        tenantId: acteur.tenantId,
        numero,
        venteId,
        motif: dto.motif,
        emetteur,
        total,
        tva: retours.reduce((s, r) => s + r.part.tva, 0),
        rembourse,
        utilisateurId: acteur.id,
        creeLe: sql`clock_timestamp()`,
      });
      await insererEnMasse(
        tx,
        avoirLignes,
        retours.map(({ ligne, quantite, reintegrer, part }) => ({
          tenantId: acteur.tenantId,
          avoirId: id,
          venteId,
          position: ligne.position,
          quantite,
          total: part.total,
          reintegre: reintegrer,
        })),
      );
      for (const { ligne, part } of retours) {
        await tx
          .update(venteLignes)
          .set({
            quantiteRetournee: part.quantiteRetournee,
            montantRetourne: part.montantRetourne,
          })
          .where(
            and(
              eq(venteLignes.venteId, venteId),
              eq(venteLignes.position, ligne.position),
            ),
          );
      }
      const resteDu = vente.resteDu - deduit;
      await tx
        .update(ventes)
        .set({
          avoirs: vente.avoirs + total,
          paye: vente.paye - rembourse,
          resteDu,
        })
        .where(eq(ventes.id, venteId));
      await this.paiements.ajusterSolde(tx, vente.clientId, -deduit);
      if (rembourse && mode) {
        await this.paiements.inserer(
          tx,
          acteur,
          { mode, montant: -rembourse },
          { venteId, depotId, avoirId: id, resteApres: resteDu },
        );
      }
      await this.audit.consigner(tx, acteur, {
        action: dto.lignes ? 'retour' : 'annulation',
        entite: 'vente',
        entiteId: venteId,
        apres: { numero, motif: dto.motif, total, rembourse },
      });
      return this.avoir(tx, id);
    });
  }

  lire(acteur: Acteur, id: string) {
    return this.bdd.pourEntreprise(acteur.tenantId, (tx) => this.avoir(tx, id));
  }

  /** Sans précision, tout ce qui n'a pas encore été retourné. */
  private retours(vendues: LigneVendue[], saisies?: LigneAvoirDto[]) {
    const reste = (l: LigneVendue) =>
      arrondirQuantite(l.quantite - l.quantiteRetournee);
    const demandees: LigneAvoirDto[] =
      saisies ??
      vendues
        .filter((l) => reste(l) > 0)
        .map((l) => ({ position: l.position, quantite: reste(l) }));
    if (!demandees.length) {
      throw new ConflictException('Cette vente est déjà annulée');
    }
    return demandees.map(({ position, quantite, reintegrer = true }) => {
      const ligne = vendues.find((l) => l.position === position);
      if (!ligne) {
        throw new BadRequestException(`Ligne ${position} introuvable`);
      }
      if (quantite > reste(ligne)) {
        throw new ConflictException(
          `« ${ligne.designation} » : il reste ${reste(ligne)} à retourner`,
        );
      }
      return {
        ligne,
        quantite,
        reintegrer,
        part: partRetournee(ligne, quantite),
      };
    });
  }

  private async avoir(tx: Tx, id: string) {
    const [avoir] = await tx
      .select({
        id: avoirs.id,
        numero: avoirs.numero,
        creeLe: avoirs.creeLe,
        motif: avoirs.motif,
        total: avoirs.total,
        tva: avoirs.tva,
        rembourse: avoirs.rembourse,
        vente: {
          id: ventes.id,
          numero: ventes.numero,
          resteDu: ventes.resteDu,
        },
      })
      .from(avoirs)
      .innerJoin(ventes, eq(ventes.id, avoirs.venteId))
      .where(eq(avoirs.id, id));
    if (!avoir) throw new NotFoundException('Avoir introuvable');
    return { ...avoir, lignes: await this.lecture.lignesAvoir(tx, id) };
  }
}
