import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  sql,
} from 'drizzle-orm';
import { AuditService } from '../audit/audit.service';
import type { Tx } from '../bdd/bdd.service';
import { BddService } from '../bdd/bdd.service';
import { numeroter } from '../bdd/compteurs';
import {
  categories,
  depots,
  inventaireLignes,
  inventaires,
  produits,
  stocks,
  utilisateurs,
} from '../bdd/schema';
import { brancheDe } from '../categories/categories.service';
import type { Acteur } from '../commun/acteur';
import type { PaginationDto } from '../commun/pagination';
import { decalage } from '../commun/pagination';
import { PREFIXES } from '../entreprise/parametres';
import { masquerCouts } from '../permissions/couts';
import { filtreRecherche } from '../produits/produits.service';
import { ajouter } from '../stock/calculs';
import { MouvementsService } from '../stock/mouvements.service';
import type {
  ComptagesDto,
  FiltreLignesDto,
  OuvrirInventaireDto,
} from './inventaires.dto';

const l = inventaireLignes;
const ecart = sql<
  number | null
>`${l.quantiteComptee} - ${l.quantiteTheorique}`.mapWith(Number);

@Injectable()
export class InventairesService {
  constructor(
    private readonly bdd: BddService,
    private readonly audit: AuditService,
    private readonly mouvements: MouvementsService,
  ) {}

  /** Prépare la liste des produits à compter dans le dépôt. */
  ouvrir(acteur: Acteur, dto: OuvrirInventaireDto) {
    return this.bdd.pourEntreprise(acteur.tenantId, async (tx) => {
      const [depot] = await tx
        .select({ archiveLe: depots.archiveLe })
        .from(depots)
        .where(eq(depots.id, dto.depotId))
        .for('share');
      if (!depot || depot.archiveLe) {
        throw new BadRequestException('Dépôt introuvable ou archivé');
      }
      const [inventaire] = await tx
        .insert(inventaires)
        .values({
          ...dto,
          tenantId: acteur.tenantId,
          numero: await numeroter(tx, acteur.tenantId, PREFIXES.inventaire),
          creePar: acteur.id,
        })
        .returning({ id: inventaires.id, numero: inventaires.numero });
      const categorie = dto.categorieId
        ? sql`AND categorie_id IN ${brancheDe(dto.categorieId)}`
        : sql``;
      const { rowCount } = await tx.execute(sql`
        INSERT INTO inventaire_lignes (tenant_id, inventaire_id, produit_id)
        SELECT tenant_id, ${inventaire.id}, id FROM produits
        WHERE archive_le IS NULL ${categorie}`);
      if (!rowCount) throw new BadRequestException('Aucun produit à compter');
      await this.audit.consigner(tx, acteur, {
        action: 'creation',
        entite: 'inventaire',
        entiteId: inventaire.id,
        apres: { ...dto, numero: inventaire.numero },
      });
      return { ...inventaire, produits: rowCount };
    });
  }

  lister(acteur: Acteur, page: PaginationDto) {
    return this.bdd.pourEntreprise(acteur.tenantId, async (tx) => ({
      total: await tx.$count(inventaires),
      lignes: await this.requete(tx)
        .orderBy(desc(inventaires.creeLe), desc(inventaires.numero))
        .limit(page.limite)
        .offset(decalage(page)),
    }));
  }

  async lire(acteur: Acteur, id: string) {
    const reponse = await this.bdd.pourEntreprise(
      acteur.tenantId,
      async (tx) => {
        const [inventaire] = await this.requete(tx).where(
          eq(inventaires.id, id),
        );
        if (!inventaire) throw new NotFoundException('Inventaire introuvable');
        const [avancement] = await tx
          .select({
            produits: sql<number>`count(*)`.mapWith(Number),
            comptes: sql<number>`count(${l.quantiteComptee})`.mapWith(Number),
            ecarts:
              sql<number>`count(*) FILTER (WHERE ${l.quantiteComptee} <> ${l.quantiteTheorique})`.mapWith(
                Number,
              ),
            valeurEcart:
              sql<number>`coalesce(round(sum((${l.quantiteComptee} - ${l.quantiteTheorique}) * ${produits.coutMoyen})), 0)`.mapWith(
                Number,
              ),
          })
          .from(l)
          .innerJoin(produits, eq(produits.id, l.produitId))
          .where(eq(l.inventaireId, id));
        return { ...inventaire, ...avancement };
      },
    );
    return masquerCouts(acteur, reponse);
  }

  lignes(acteur: Acteur, id: string, f: FiltreLignesDto) {
    return this.bdd.pourEntreprise(acteur.tenantId, async (tx) => {
      const filtre = and(
        eq(l.inventaireId, id),
        filtreRecherche(f.recherche),
        f.voir === 'a_compter' ? isNull(l.quantiteComptee) : undefined,
        f.voir === 'comptees' ? isNotNull(l.quantiteComptee) : undefined,
        f.voir === 'ecarts'
          ? sql`${l.quantiteComptee} <> ${l.quantiteTheorique}`
          : undefined,
      );
      const [{ total }] = await tx
        .select({ total: sql<number>`count(*)`.mapWith(Number) })
        .from(l)
        .innerJoin(produits, eq(produits.id, l.produitId))
        .where(filtre);
      const lignes = await tx
        .select({
          produitId: l.produitId,
          nom: produits.nom,
          reference: produits.reference,
          codeBarres: produits.codeBarres,
          unite: produits.unite,
          quantiteTheorique: l.quantiteTheorique,
          quantiteComptee: l.quantiteComptee,
          ecart,
          compteLe: l.compteLe,
          comptePar: utilisateurs.nom,
        })
        .from(l)
        .innerJoin(produits, eq(produits.id, l.produitId))
        .leftJoin(utilisateurs, eq(utilisateurs.id, l.comptePar))
        .where(filtre)
        .orderBy(asc(produits.nom), asc(produits.id))
        .limit(f.limite)
        .offset(decalage(f));
      return { total, lignes };
    });
  }

  /**
   * Le stock théorique est relevé au moment du comptage. L'écart reste donc
   * juste même si la boutique vend entre le comptage et la validation.
   */
  compter(acteur: Acteur, id: string, dto: ComptagesDto) {
    return this.bdd.pourEntreprise(acteur.tenantId, async (tx) => {
      const { depotId } = await this.verrouillerEnCours(tx, id);
      const lignes = await this.mouvements.convertir(tx, dto.lignes);
      const ids = lignes.map((x) => x.produitId);
      await this.mouvements.verrouillerProduits(tx, ids);
      if (
        (await tx.$count(produits, inArray(produits.id, ids))) !== ids.length
      ) {
        throw new BadRequestException('Produit introuvable');
      }
      const enStock = new Map(
        (
          await tx
            .select({ id: stocks.produitId, quantite: stocks.quantite })
            .from(stocks)
            .where(
              and(eq(stocks.depotId, depotId), inArray(stocks.produitId, ids)),
            )
        ).map((s) => [s.id, s.quantite]),
      );
      const compteLe = new Date();
      const resultat = lignes.map(({ produitId, quantite }) => {
        const quantiteTheorique = enStock.get(produitId) ?? 0;
        return {
          produitId,
          quantiteTheorique,
          quantiteComptee: quantite,
          ecart: ajouter(quantite, -quantiteTheorique),
        };
      });
      await tx
        .insert(l)
        .values(
          resultat.map(({ produitId, quantiteTheorique, quantiteComptee }) => ({
            tenantId: acteur.tenantId,
            inventaireId: id,
            produitId,
            quantiteTheorique,
            quantiteComptee,
            comptePar: acteur.id,
            compteLe,
          })),
        )
        .onConflictDoUpdate({
          target: [l.tenantId, l.inventaireId, l.produitId],
          set: {
            quantiteTheorique: sql`excluded.quantite_theorique`,
            quantiteComptee: sql`excluded.quantite_comptee`,
            comptePar: acteur.id,
            compteLe,
          },
        });
      return { lignes: resultat };
    });
  }

  /** Les produits non comptés gardent leur stock actuel. */
  valider(acteur: Acteur, id: string) {
    return this.bdd.pourEntreprise(acteur.tenantId, async (tx) => {
      const { depotId, numero } = await this.verrouillerEnCours(tx, id);
      const ecarts = await tx
        .select({ produitId: l.produitId, ecart })
        .from(l)
        .where(
          and(
            eq(l.inventaireId, id),
            sql`${l.quantiteComptee} <> ${l.quantiteTheorique}`,
          ),
        );
      await this.mouvements.appliquer(
        tx,
        acteur,
        ecarts.map((e) => ({
          produitId: e.produitId,
          depotId,
          type: e.ecart > 0 ? 'ajustement_positif' : 'ajustement_negatif',
          quantite: e.ecart,
          motif: `Inventaire ${numero}`,
          source: { type: 'inventaire', id },
        })),
      );
      const nonComptes = await tx.$count(
        l,
        and(eq(l.inventaireId, id), isNull(l.quantiteComptee)),
      );
      await this.clore(tx, acteur, id, 'valide');
      return { ajustements: ecarts.length, nonComptes };
    });
  }

  async annuler(acteur: Acteur, id: string) {
    await this.bdd.pourEntreprise(acteur.tenantId, async (tx) => {
      await this.verrouillerEnCours(tx, id);
      await this.clore(tx, acteur, id, 'annule');
    });
  }

  private async clore(
    tx: Tx,
    acteur: Acteur,
    id: string,
    statut: 'valide' | 'annule',
  ) {
    await tx
      .update(inventaires)
      .set({ statut, closPar: acteur.id, closLe: new Date() })
      .where(eq(inventaires.id, id));
    await this.audit.consigner(tx, acteur, {
      action: statut === 'valide' ? 'validation' : 'annulation',
      entite: 'inventaire',
      entiteId: id,
    });
  }

  private async verrouillerEnCours(tx: Tx, id: string) {
    const [inventaire] = await tx
      .select()
      .from(inventaires)
      .where(eq(inventaires.id, id))
      .for('update');
    if (!inventaire) throw new NotFoundException('Inventaire introuvable');
    if (inventaire.statut !== 'en_cours') {
      throw new ConflictException('Cet inventaire est déjà clos');
    }
    return inventaire;
  }

  private requete(tx: Tx) {
    return tx
      .select({
        id: inventaires.id,
        numero: inventaires.numero,
        statut: inventaires.statut,
        creeLe: inventaires.creeLe,
        closLe: inventaires.closLe,
        depot: { id: depots.id, nom: depots.nom },
        categorie: categories.nom,
        creePar: utilisateurs.nom,
      })
      .from(inventaires)
      .innerJoin(depots, eq(depots.id, inventaires.depotId))
      .innerJoin(utilisateurs, eq(utilisateurs.id, inventaires.creePar))
      .leftJoin(categories, eq(categories.id, inventaires.categorieId));
  }
}
