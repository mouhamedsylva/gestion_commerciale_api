import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { Tx } from '../bdd/bdd.service';
import { insererEnMasse } from '../bdd/masse';
import {
  depots,
  mouvementsStock,
  produits,
  stocks,
  unitesProduit,
} from '../bdd/schema';
import type { Acteur } from '../commun/acteur';
import { lireParametres } from '../entreprise/lire-parametres';
import { ajouter, arrondirQuantite, coutMoyenPondere } from './calculs';

export type TypeMouvement = typeof mouvementsStock.$inferSelect.type;

export interface Mouvement {
  produitId: string;
  depotId: string;
  type: TypeMouvement;
  /** En unité de base ; positive pour une entrée, négative pour une sortie. */
  quantite: number;
  /** Pour une entrée : met à jour le coût moyen pondéré. */
  coutUnitaire?: number;
  motif?: string | null;
  source?: { type: string; id: string };
}

export interface LigneSaisie {
  produitId: string;
  quantite: number;
  /** Conditionnement ; absent pour l'unité de base. */
  unite?: string;
  /** Coût de l'unité saisie. */
  coutUnitaire?: number;
}

const LOT = 1000;
function* parLots<T>(lignes: T[]) {
  for (let i = 0; i < lignes.length; i += LOT) yield lignes.slice(i, i + LOT);
}

/** Seul point d'écriture du stock : journal, dépôts, total et coût moyen. */
@Injectable()
export class MouvementsService {
  /**
   * Applique les mouvements dans l'ordre, tous ou aucun. Les produits sont
   * verrouillés par identifiant croissant : deux opérations simultanées
   * s'attendent sans jamais se bloquer mutuellement. Renvoie le coût unitaire
   * retenu pour chaque mouvement.
   */
  async appliquer(
    tx: Tx,
    acteur: Acteur,
    mouvements: Mouvement[],
  ): Promise<number[]> {
    if (!mouvements.length) return [];
    const ids = [...new Set(mouvements.map((m) => m.produitId))].sort();
    const fiches = new Map<
      string,
      { nom: string; archive: boolean; stockTotal: number; coutMoyen: number }
    >();
    const quantites = new Map<string, number>();
    const cle = (m: { produitId: string; depotId: string }) =>
      `${m.produitId}:${m.depotId}`;

    for (const lot of parLots(ids)) {
      const lignes = await tx
        .select({
          id: produits.id,
          nom: produits.nom,
          archiveLe: produits.archiveLe,
          stockTotal: produits.stockTotal,
          coutMoyen: produits.coutMoyen,
        })
        .from(produits)
        .where(inArray(produits.id, lot))
        .orderBy(asc(produits.id))
        .for('update');
      for (const { id, archiveLe, ...p } of lignes) {
        fiches.set(id, { ...p, archive: archiveLe !== null });
      }
      const enStock = await tx
        .select()
        .from(stocks)
        .where(inArray(stocks.produitId, lot));
      for (const s of enStock) quantites.set(cle(s), s.quantite);
    }
    await this.verifierDepots(tx, mouvements);
    const { stockNegatifAutorise } = await lireParametres(tx);

    const journal: (typeof mouvementsStock.$inferInsert)[] = [];
    for (const m of mouvements) {
      const fiche = fiches.get(m.produitId);
      if (!fiche) throw new BadRequestException('Produit introuvable');
      if (fiche.archive && m.type !== 'retour_client') {
        throw new ConflictException(`« ${fiche.nom} » est archivé`);
      }
      const avant = quantites.get(cle(m)) ?? 0;
      const apres = ajouter(avant, m.quantite);
      if (m.quantite < 0 && apres < 0 && !stockNegatifAutorise) {
        throw new ConflictException({
          statusCode: 409,
          code: 'STOCK_INSUFFISANT',
          message: `Stock insuffisant pour « ${fiche.nom} » : ${avant} disponible`,
          produitId: m.produitId,
          disponible: avant,
        });
      }
      if (m.quantite > 0 && m.coutUnitaire !== undefined) {
        fiche.coutMoyen = coutMoyenPondere(
          fiche.stockTotal,
          fiche.coutMoyen,
          m.quantite,
          m.coutUnitaire,
        );
      }
      fiche.stockTotal = ajouter(fiche.stockTotal, m.quantite);
      quantites.set(cle(m), apres);
      journal.push({
        tenantId: acteur.tenantId,
        utilisateurId: acteur.id,
        produitId: m.produitId,
        depotId: m.depotId,
        type: m.type,
        quantite: m.quantite,
        stockApres: apres,
        coutUnitaire: m.coutUnitaire ?? fiche.coutMoyen,
        motif: m.motif,
        sourceType: m.source?.type,
        sourceId: m.source?.id,
      });
    }

    await insererEnMasse(tx, mouvementsStock, journal);
    const touches = new Map(mouvements.map((m) => [cle(m), m]));
    await insererEnMasse(
      tx,
      stocks,
      [...touches].map(([c, { produitId, depotId }]) => ({
        tenantId: acteur.tenantId,
        produitId,
        depotId,
        quantite: quantites.get(c)!,
      })),
      sql`ON CONFLICT (tenant_id, produit_id, depot_id)
          DO UPDATE SET quantite = excluded.quantite`,
    );
    const totaux = [...fiches].map(([id, f]) => ({
      id,
      stock: f.stockTotal,
      cout: f.coutMoyen,
    }));
    await tx.execute(sql`
      UPDATE produits p SET stock_total = v.stock, cout_moyen = v.cout
      FROM jsonb_to_recordset(${JSON.stringify(totaux)}::jsonb)
        AS v(id uuid, stock numeric, cout numeric)
      WHERE p.id = v.id`);
    return journal.map((j) => j.coutUnitaire);
  }

  /** Ramène quantités et coûts à l'unité de base. */
  async convertir(tx: Tx, lignes: LigneSaisie[]) {
    const avecUnite = lignes.filter((l) => l.unite !== undefined);
    const facteurs = new Map<string, number>();
    if (avecUnite.length) {
      const ids = [...new Set(avecUnite.map((l) => l.produitId))];
      const unites = await tx
        .select()
        .from(unitesProduit)
        .where(inArray(unitesProduit.produitId, ids));
      for (const u of unites)
        facteurs.set(`${u.produitId}:${u.nom}`, u.facteur);
      const bases = await tx
        .select({ id: produits.id, unite: produits.unite })
        .from(produits)
        .where(inArray(produits.id, ids));
      for (const b of bases) facteurs.set(`${b.id}:${b.unite}`, 1);
    }
    return lignes.map(({ produitId, quantite, unite, coutUnitaire }) => {
      const facteur =
        unite === undefined ? 1 : facteurs.get(`${produitId}:${unite}`);
      if (facteur === undefined) {
        throw new BadRequestException(
          `Unité « ${unite} » inconnue pour ce produit`,
        );
      }
      return {
        produitId,
        quantite: arrondirQuantite(quantite * facteur),
        coutUnitaire:
          coutUnitaire === undefined ? undefined : coutUnitaire / facteur,
      };
    });
  }

  private async verifierDepots(tx: Tx, mouvements: Mouvement[]) {
    const ids = [...new Set(mouvements.map((m) => m.depotId))];
    // Verrou partagé : le dépôt ne peut pas être archivé entre-temps.
    const trouves = await tx
      .select({ nom: depots.nom, archiveLe: depots.archiveLe })
      .from(depots)
      .where(inArray(depots.id, ids))
      .orderBy(asc(depots.id))
      .for('share');
    if (trouves.length !== ids.length) {
      throw new BadRequestException('Dépôt introuvable');
    }
    const archive = trouves.find((d) => d.archiveLe);
    if (archive) throw new ConflictException(`« ${archive.nom} » est archivé`);
  }

  async verrouillerProduits(tx: Tx, ids: string[]) {
    await tx
      .select({ id: produits.id })
      .from(produits)
      .where(inArray(produits.id, ids))
      .orderBy(asc(produits.id))
      .for('update');
  }

  /** Produits ayant déjà un mouvement dans ce dépôt. */
  dejaMouvementes(tx: Tx, produitIds: string[], depotId: string) {
    return tx
      .selectDistinct({ id: mouvementsStock.produitId, nom: produits.nom })
      .from(mouvementsStock)
      .innerJoin(produits, eq(produits.id, mouvementsStock.produitId))
      .where(
        and(
          inArray(mouvementsStock.produitId, produitIds),
          eq(mouvementsStock.depotId, depotId),
        ),
      );
  }
}
