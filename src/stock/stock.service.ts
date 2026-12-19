import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, desc, eq, gte, isNull, lt, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { AuditService } from '../audit/audit.service';
import type { Tx } from '../bdd/bdd.service';
import { BddService } from '../bdd/bdd.service';
import { numeroter } from '../bdd/compteurs';
import {
  categories,
  depots,
  mouvementsStock,
  produits,
  transferts,
  utilisateurs,
} from '../bdd/schema';
import type { Acteur } from '../commun/acteur';
import type { PaginationDto } from '../commun/pagination';
import { decalage } from '../commun/pagination';
import { lireParametres } from '../entreprise/lire-parametres';
import { PREFIXES } from '../entreprise/parametres';
import { possede } from '../permissions/catalogue';
import { masquerCouts, voitCouts } from '../permissions/couts';
import type { Mouvement } from './mouvements.service';
import { MouvementsService } from './mouvements.service';
import { seuilEffectif } from './seuil';
import type {
  EntreeDto,
  FiltreMouvementsDto,
  SortieDto,
  TransfertDto,
} from './stock.dto';

const source = alias(depots, 'source');
const destination = alias(depots, 'destination');

@Injectable()
export class StockService {
  constructor(
    private readonly bdd: BddService,
    private readonly audit: AuditService,
    private readonly mouvements: MouvementsService,
  ) {}

  async entrer(acteur: Acteur, dto: EntreeDto) {
    this.controlerAjustement(acteur, dto);
    if (
      dto.lignes.some((l) => l.coutUnitaire !== undefined) &&
      !voitCouts(acteur)
    ) {
      throw new ForbiddenException('Vous n’avez pas accès aux prix d’achat');
    }
    return this.operer(acteur, dto, 1);
  }

  async sortir(acteur: Acteur, dto: SortieDto) {
    this.controlerAjustement(acteur, dto);
    return this.operer(acteur, dto, -1);
  }

  async transferer(acteur: Acteur, dto: TransfertDto) {
    if (dto.depotSourceId === dto.depotDestinationId) {
      throw new BadRequestException('Choisissez deux dépôts différents');
    }
    return this.bdd.pourEntreprise(acteur.tenantId, async (tx) => {
      await this.exigerDepot(tx, dto.depotSourceId);
      await this.exigerDepot(tx, dto.depotDestinationId);
      const [bon] = await tx
        .insert(transferts)
        .values({
          tenantId: acteur.tenantId,
          numero: await numeroter(tx, acteur.tenantId, PREFIXES.transfert),
          depotSourceId: dto.depotSourceId,
          depotDestinationId: dto.depotDestinationId,
          motif: dto.motif,
          utilisateurId: acteur.id,
        })
        .returning({ id: transferts.id, numero: transferts.numero });
      const lignes = await this.mouvements.convertir(tx, dto.lignes);
      const commun = {
        motif: dto.motif,
        source: { type: 'transfert', id: bon.id },
      };
      await this.mouvements.appliquer(
        tx,
        acteur,
        lignes.flatMap(({ produitId, quantite }): Mouvement[] => [
          {
            ...commun,
            produitId,
            depotId: dto.depotSourceId,
            type: 'transfert_sortie',
            quantite: -quantite,
          },
          {
            ...commun,
            produitId,
            depotId: dto.depotDestinationId,
            type: 'transfert_entree',
            quantite,
          },
        ]),
      );
      await this.audit.consigner(tx, acteur, {
        action: 'creation',
        entite: 'transfert',
        entiteId: bon.id,
        apres: { ...dto, numero: bon.numero },
      });
      return bon;
    });
  }

  listerTransferts(acteur: Acteur, page: PaginationDto) {
    return this.bdd.pourEntreprise(acteur.tenantId, async (tx) => ({
      total: await tx.$count(transferts),
      lignes: await this.requeteTransferts(tx)
        .orderBy(desc(transferts.creeLe), desc(transferts.numero))
        .limit(page.limite)
        .offset(decalage(page)),
    }));
  }

  lireTransfert(acteur: Acteur, id: string) {
    return this.bdd.pourEntreprise(acteur.tenantId, async (tx) => {
      const [bon] = await this.requeteTransferts(tx).where(
        eq(transferts.id, id),
      );
      if (!bon) throw new NotFoundException('Transfert introuvable');
      const lignes = await tx
        .select({
          produitId: produits.id,
          nom: produits.nom,
          reference: produits.reference,
          unite: produits.unite,
          quantite: mouvementsStock.quantite,
        })
        .from(mouvementsStock)
        .innerJoin(produits, eq(produits.id, mouvementsStock.produitId))
        .where(
          and(
            eq(mouvementsStock.sourceId, id),
            eq(mouvementsStock.type, 'transfert_entree'),
          ),
        )
        .orderBy(asc(mouvementsStock.ordre));
      return { ...bon, lignes };
    });
  }

  async journal(acteur: Acteur, f: FiltreMouvementsDto) {
    const reponse = await this.bdd.pourEntreprise(
      acteur.tenantId,
      async (tx) => {
        const m = mouvementsStock;
        const filtre = and(
          f.produitId ? eq(m.produitId, f.produitId) : undefined,
          f.depotId ? eq(m.depotId, f.depotId) : undefined,
          f.utilisateurId ? eq(m.utilisateurId, f.utilisateurId) : undefined,
          f.type ? eq(m.type, f.type) : undefined,
          f.du ? gte(m.creeLe, new Date(f.du)) : undefined,
          f.au ? lt(m.creeLe, new Date(f.au)) : undefined,
        );
        return {
          total: await tx.$count(m, filtre),
          lignes: await tx
            .select({
              id: m.id,
              creeLe: m.creeLe,
              type: m.type,
              quantite: m.quantite,
              stockApres: m.stockApres,
              coutUnitaire: m.coutUnitaire,
              motif: m.motif,
              sourceType: m.sourceType,
              sourceId: m.sourceId,
              produit: {
                id: produits.id,
                nom: produits.nom,
                reference: produits.reference,
                unite: produits.unite,
              },
              depot: { id: depots.id, nom: depots.nom },
              utilisateur: { id: utilisateurs.id, nom: utilisateurs.nom },
            })
            .from(m)
            .innerJoin(produits, eq(produits.id, m.produitId))
            .innerJoin(depots, eq(depots.id, m.depotId))
            .innerJoin(utilisateurs, eq(utilisateurs.id, m.utilisateurId))
            .where(filtre)
            .orderBy(desc(m.ordre))
            .limit(f.limite)
            .offset(decalage(f)),
        };
      },
    );
    return masquerCouts(acteur, reponse);
  }

  /** Chiffres du badge d'alerte et du tableau de bord. */
  async resume(acteur: Acteur) {
    const [resume] = await this.bdd.pourEntreprise(
      acteur.tenantId,
      async (tx) => {
        const { seuilAlerteDefaut } = await lireParametres(tx);
        const seuil = seuilEffectif(seuilAlerteDefaut);
        const compte = (condition: ReturnType<typeof sql>) =>
          sql<number>`count(*) FILTER (WHERE ${condition})`.mapWith(Number);
        return tx
          .select({
            produits: sql<number>`count(*)`.mapWith(Number),
            sousSeuil: compte(sql`${produits.stockTotal} <= ${seuil}`),
            ruptures: compte(sql`${produits.stockTotal} <= 0`),
            valeurStock:
              sql<number>`coalesce(round(sum(${produits.stockTotal} * ${produits.coutMoyen})), 0)`.mapWith(
                Number,
              ),
          })
          .from(produits)
          .leftJoin(categories, eq(categories.id, produits.categorieId))
          .where(isNull(produits.archiveLe));
      },
    );
    return masquerCouts(acteur, resume);
  }

  private operer(acteur: Acteur, dto: EntreeDto | SortieDto, sens: 1 | -1) {
    return this.bdd.pourEntreprise(acteur.tenantId, async (tx) => {
      const lignes = await this.mouvements.convertir(tx, dto.lignes);
      if (dto.type === 'stock_initial') {
        await this.exigerPremierStock(
          tx,
          lignes.map((l) => l.produitId),
          dto.depotId,
        );
      }
      await this.mouvements.appliquer(
        tx,
        acteur,
        lignes.map((l) => ({
          ...l,
          depotId: dto.depotId,
          type: dto.type,
          quantite: sens * l.quantite,
          motif: dto.motif,
        })),
      );
      return { mouvements: lignes.length };
    });
  }

  /** Sinon « stock initial » permettrait d'ajuster le stock sans y avoir droit. */
  private async exigerPremierStock(tx: Tx, ids: string[], depotId: string) {
    await this.mouvements.verrouillerProduits(tx, ids);
    const [deja] = await this.mouvements.dejaMouvementes(tx, ids, depotId);
    if (deja) {
      throw new ConflictException(
        `« ${deja.nom} » a déjà un stock dans ce dépôt : faites un ajustement`,
      );
    }
  }

  private controlerAjustement(
    acteur: Acteur,
    { type, motif }: EntreeDto | SortieDto,
  ) {
    if (!type.startsWith('ajustement')) return;
    if (!possede(acteur.permissions, 'sensible:ajuster_stock')) {
      throw new ForbiddenException('Vous ne pouvez pas ajuster le stock');
    }
    if (!motif) {
      throw new BadRequestException('Indiquez le motif de l’ajustement');
    }
  }

  private async exigerDepot(tx: Tx, id: string) {
    if (!(await tx.$count(depots, eq(depots.id, id)))) {
      throw new BadRequestException('Dépôt introuvable');
    }
  }

  private requeteTransferts(tx: Tx) {
    return tx
      .select({
        id: transferts.id,
        numero: transferts.numero,
        creeLe: transferts.creeLe,
        motif: transferts.motif,
        source: { id: source.id, nom: source.nom },
        destination: { id: destination.id, nom: destination.nom },
        utilisateur: { id: utilisateurs.id, nom: utilisateurs.nom },
      })
      .from(transferts)
      .innerJoin(source, eq(source.id, transferts.depotSourceId))
      .innerJoin(destination, eq(destination.id, transferts.depotDestinationId))
      .innerJoin(utilisateurs, eq(utilisateurs.id, transferts.utilisateurId));
  }
}
