import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  and,
  asc,
  eq,
  inArray,
  isNotNull,
  isNull,
  ne,
  or,
  sql,
} from 'drizzle-orm';
import { AuditService } from '../audit/audit.service';
import type { Tx } from '../bdd/bdd.service';
import { BddService } from '../bdd/bdd.service';
import { reserver } from '../bdd/compteurs';
import {
  categories,
  depots,
  mouvementsStock,
  photosProduits,
  produits,
  stocks,
  tarifs,
  unitesProduit,
} from '../bdd/schema';
import { brancheDe, CategoriesService } from '../categories/categories.service';
import type { Acteur } from '../commun/acteur';
import type { Image } from '../commun/images';
import { decalage } from '../commun/pagination';
import { sansAccents } from '../commun/validation';
import { lireParametres } from '../entreprise/lire-parametres';
import { possede } from '../permissions/catalogue';
import { masquerCouts, voitCouts } from '../permissions/couts';
import { seuilEffectif } from '../stock/seuil';
import type {
  CreerProduitDto,
  FiltreProduitsDto,
  ModifierProduitDto,
  TarifDto,
  UniteDto,
} from './produits.dto';

const VUE = {
  id: produits.id,
  nom: produits.nom,
  reference: produits.reference,
  codeBarres: produits.codeBarres,
  categorieId: produits.categorieId,
  unite: produits.unite,
  prixAchat: produits.prixAchat,
  coutMoyen: produits.coutMoyen,
  prixVente: produits.prixVente,
  tvaTaux: produits.tvaTaux,
  seuilAlerte: produits.seuilAlerte,
  stockTotal: produits.stockTotal,
  archiveLe: produits.archiveLe,
};

export const texteRecherche = (p: {
  nom: string;
  reference: string;
  codeBarres?: string | null;
}) => sansAccents(`${p.nom} ${p.reference} ${p.codeBarres ?? ''}`);

/** Tous les mots doivent être présents, dans n'importe quel ordre. */
export function filtreRecherche(saisie: string | undefined) {
  const mots = sansAccents(saisie ?? '')
    .split(/\s+/)
    .filter(Boolean);
  return and(
    ...mots.map(
      (m) =>
        sql`${produits.recherche} LIKE ${`%${m.replace(/[\\%_]/g, '\\$&')}%`}`,
    ),
  );
}

@Injectable()
export class ProduitsService {
  constructor(
    private readonly bdd: BddService,
    private readonly audit: AuditService,
    private readonly categoriesService: CategoriesService,
  ) {}

  async lister(acteur: Acteur, f: FiltreProduitsDto) {
    const reponse = await this.bdd.pourEntreprise(
      acteur.tenantId,
      async (tx) => {
        const { seuilAlerteDefaut } = await lireParametres(tx);
        const seuil = seuilEffectif(seuilAlerteDefaut);
        const filtre = and(
          f.archives
            ? isNotNull(produits.archiveLe)
            : isNull(produits.archiveLe),
          filtreRecherche(f.recherche),
          f.categorieId
            ? sql`${produits.categorieId} IN ${brancheDe(f.categorieId)}`
            : undefined,
          f.sousSeuil ? sql`${produits.stockTotal} <= ${seuil}` : undefined,
        );
        const [{ total }] = await tx
          .select({ total: sql<number>`count(*)`.mapWith(Number) })
          .from(produits)
          .leftJoin(categories, eq(categories.id, produits.categorieId))
          .where(filtre);
        // La page d'abord, les jointures ensuite : sinon PostgreSQL les ferait
        // pour tous les résultats avant de n'en garder que quelques-uns.
        const page = tx
          .select({ id: produits.id })
          .from(produits)
          .leftJoin(categories, eq(categories.id, produits.categorieId))
          .where(filtre)
          .orderBy(asc(produits.nom), asc(produits.id))
          .limit(f.limite)
          .offset(decalage(f))
          .as('page');
        const lignes = await tx
          .select({
            ...VUE,
            categorie: categories.nom,
            seuilEffectif: seuil,
            sousSeuil: sql<boolean>`${produits.stockTotal} <= ${seuil}`,
            photo: photosProduits.empreinte,
            ...(f.depotId && {
              stockDepot: sql<number>`coalesce((SELECT s.quantite FROM stocks s
                  WHERE s.produit_id = ${produits.id} AND s.depot_id = ${f.depotId}), 0)`.mapWith(
                Number,
              ),
            }),
          })
          .from(page)
          .innerJoin(produits, eq(produits.id, page.id))
          .leftJoin(categories, eq(categories.id, produits.categorieId))
          .leftJoin(photosProduits, eq(photosProduits.produitId, produits.id))
          .orderBy(asc(produits.nom), asc(produits.id));
        return { total, lignes };
      },
    );
    return masquerCouts(acteur, reponse);
  }

  async lire(acteur: Acteur, id: string) {
    const fiche = await this.bdd.pourEntreprise(acteur.tenantId, (tx) =>
      this.fiche(tx, id),
    );
    return masquerCouts(acteur, fiche);
  }

  /** Lecture d'un code-barres : le produit et, le cas échéant, son conditionnement. */
  async parCode(acteur: Acteur, code: string) {
    const trouve = await this.bdd.pourEntreprise(
      acteur.tenantId,
      async (tx) => {
        const [unite] = await tx
          .select()
          .from(unitesProduit)
          .where(eq(unitesProduit.codeBarres, code));
        const [p] = await tx
          .select({ id: produits.id })
          .from(produits)
          .where(
            and(
              isNull(produits.archiveLe),
              unite
                ? eq(produits.id, unite.produitId)
                : eq(produits.codeBarres, code),
            ),
          );
        if (!p) throw new NotFoundException('Aucun produit avec ce code');
        return {
          produit: await this.fiche(tx, p.id),
          unite: unite?.nom ?? null,
        };
      },
    );
    return masquerCouts(acteur, trouve);
  }

  async creer(acteur: Acteur, dto: CreerProduitDto) {
    if (dto.prixAchat !== undefined) this.exigerCouts(acteur);
    const { unites = [], tarifs: prix = [], prixAchat = 0, ...champs } = dto;
    const fiche = await this.bdd.pourEntreprise(acteur.tenantId, async (tx) => {
      if (dto.categorieId) {
        await this.categoriesService.exiger(tx, dto.categorieId);
      }
      await this.exigerCodesLibres(tx, acteur.tenantId, [
        dto.codeBarres,
        ...unites.map((u) => u.codeBarres),
      ]);
      const reference =
        dto.reference ??
        (await this.genererReferences(tx, acteur.tenantId, 1))[0];
      const [{ id }] = await tx
        .insert(produits)
        .values({
          ...champs,
          reference,
          prixAchat,
          coutMoyen: prixAchat,
          recherche: texteRecherche({ ...champs, reference }),
          tenantId: acteur.tenantId,
        })
        .returning({ id: produits.id });
      await this.remplacerUnites(tx, acteur.tenantId, id, dto.unite, unites);
      await this.remplacerTarifs(tx, acteur.tenantId, id, prix);
      const cree = await this.fiche(tx, id);
      await this.audit.consigner(tx, acteur, {
        action: 'creation',
        entite: 'produit',
        entiteId: id,
        apres: cree,
      });
      return cree;
    });
    return masquerCouts(acteur, fiche);
  }

  async modifier(acteur: Acteur, id: string, dto: ModifierProduitDto) {
    const { unites, tarifs: prix, archive, ...champs } = dto;
    const fiche = await this.bdd.pourEntreprise(acteur.tenantId, async (tx) => {
      await this.verrouiller(tx, id);
      const avant = await this.fiche(tx, id);
      this.exigerDroitsPrix(acteur, avant, dto);
      if (dto.categorieId) {
        await this.categoriesService.exiger(tx, dto.categorieId);
      }
      const mouvemente =
        (await tx.$count(mouvementsStock, eq(mouvementsStock.produitId, id))) >
        0;
      if (dto.unite && dto.unite !== avant.unite && mouvemente) {
        throw new ConflictException(
          'L’unité de base ne peut plus changer : le stock est compté avec elle',
        );
      }
      if (archive && avant.stockTotal !== 0) {
        throw new ConflictException(
          'Ce produit est encore en stock : sortez ce stock avant de l’archiver',
        );
      }
      await this.exigerCodesLibres(
        tx,
        acteur.tenantId,
        [
          dto.codeBarres === undefined ? avant.codeBarres : dto.codeBarres,
          ...(unites ?? avant.unites).map((u) => u.codeBarres),
        ],
        id,
      );
      const complet = { ...avant, ...champs };
      await tx
        .update(produits)
        .set({
          ...champs,
          recherche: texteRecherche(complet),
          // Avant tout mouvement, le coût moyen suit le prix d'achat saisi.
          ...(dto.prixAchat !== undefined &&
            !mouvemente && { coutMoyen: dto.prixAchat }),
          ...(archive !== undefined && {
            archiveLe: archive ? (avant.archiveLe ?? new Date()) : null,
          }),
        })
        .where(eq(produits.id, id));
      if (unites || dto.unite) {
        await this.remplacerUnites(
          tx,
          acteur.tenantId,
          id,
          complet.unite,
          unites ?? avant.unites,
        );
      }
      if (prix) await this.remplacerTarifs(tx, acteur.tenantId, id, prix);
      const apres = await this.fiche(tx, id);
      await this.audit.consigner(tx, acteur, {
        action: 'modification',
        entite: 'produit',
        entiteId: id,
        avant,
        apres,
      });
      return apres;
    });
    return masquerCouts(acteur, fiche);
  }

  async lirePhoto(acteur: Acteur, id: string) {
    const [photo] = await this.bdd.pourEntreprise(acteur.tenantId, (tx) =>
      tx.select().from(photosProduits).where(eq(photosProduits.produitId, id)),
    );
    if (!photo) throw new NotFoundException('Aucune photo');
    return photo;
  }

  async remplacerPhoto(acteur: Acteur, id: string, image: Image) {
    await this.bdd.pourEntreprise(acteur.tenantId, async (tx) => {
      await this.verrouiller(tx, id);
      await tx
        .insert(photosProduits)
        .values({ tenantId: acteur.tenantId, produitId: id, ...image })
        .onConflictDoUpdate({
          target: [photosProduits.tenantId, photosProduits.produitId],
          set: image,
        });
    });
    return { photo: image.empreinte };
  }

  async supprimerPhoto(acteur: Acteur, id: string) {
    const { rowCount } = await this.bdd.pourEntreprise(acteur.tenantId, (tx) =>
      tx.delete(photosProduits).where(eq(photosProduits.produitId, id)),
    );
    if (!rowCount) throw new NotFoundException('Aucune photo');
  }

  /** Références libres `P00001`, en sautant celles saisies à la main. */
  async genererReferences(
    tx: Tx,
    tenantId: string,
    nombre: number,
    interdites = new Set<string>(),
  ): Promise<string[]> {
    const libres: string[] = [];
    while (libres.length < nombre) {
      const manque = nombre - libres.length;
      const debut = await reserver(tx, tenantId, 'produit', manque);
      const candidates = Array.from(
        { length: manque },
        (_, i) => `P${String(debut + i).padStart(5, '0')}`,
      );
      const prises = await tx
        .select({ reference: produits.reference })
        .from(produits)
        .where(inArray(produits.reference, candidates));
      const occupees = new Set(prises.map((p) => p.reference));
      libres.push(
        ...candidates.filter((c) => !occupees.has(c) && !interdites.has(c)),
      );
    }
    return libres;
  }

  /** Met en file les attributions de codes-barres de l'entreprise. */
  verrouillerCodes(tx: Tx, tenantId: string) {
    return tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${`codes:${tenantId}`}, 0))`,
    );
  }

  /** Codes déjà pris par un autre produit ou un de ses conditionnements. */
  async codesPris(tx: Tx, codes: string[], saufProduit?: string) {
    if (!codes.length) return new Set<string>();
    const surProduits = await tx
      .select({ code: produits.codeBarres })
      .from(produits)
      .where(
        and(
          inArray(produits.codeBarres, codes),
          saufProduit ? ne(produits.id, saufProduit) : undefined,
        ),
      );
    const surUnites = await tx
      .select({ code: unitesProduit.codeBarres })
      .from(unitesProduit)
      .where(
        and(
          inArray(unitesProduit.codeBarres, codes),
          saufProduit ? ne(unitesProduit.produitId, saufProduit) : undefined,
        ),
      );
    return new Set([...surProduits, ...surUnites].map((l) => l.code!));
  }

  private async exigerCodesLibres(
    tx: Tx,
    tenantId: string,
    codes: (string | null | undefined)[],
    saufProduit?: string,
  ) {
    const presents = codes.filter((c): c is string => !!c);
    if (!presents.length) return;
    await this.verrouillerCodes(tx, tenantId);
    if (
      new Set(presents).size < presents.length ||
      (await this.codesPris(tx, presents, saufProduit)).size
    ) {
      throw new ConflictException('Ce code-barres est déjà utilisé');
    }
  }

  private async fiche(tx: Tx, id: string) {
    const [p] = await tx
      .select({
        ...VUE,
        description: produits.description,
        creeLe: produits.creeLe,
        photo: photosProduits.empreinte,
      })
      .from(produits)
      .leftJoin(photosProduits, eq(photosProduits.produitId, produits.id))
      .where(eq(produits.id, id));
    if (!p) throw new NotFoundException('Produit introuvable');
    return {
      ...p,
      unites: await tx
        .select({
          nom: unitesProduit.nom,
          facteur: unitesProduit.facteur,
          codeBarres: unitesProduit.codeBarres,
          prixVente: unitesProduit.prixVente,
        })
        .from(unitesProduit)
        .where(eq(unitesProduit.produitId, id))
        .orderBy(asc(unitesProduit.facteur), asc(unitesProduit.nom)),
      tarifs: await tx
        .select({
          niveau: tarifs.niveau,
          quantiteMin: tarifs.quantiteMin,
          prix: tarifs.prix,
        })
        .from(tarifs)
        .where(eq(tarifs.produitId, id))
        .orderBy(asc(tarifs.niveau), asc(tarifs.quantiteMin)),
      stocks: await tx
        .select({
          depotId: stocks.depotId,
          depot: depots.nom,
          quantite: stocks.quantite,
        })
        .from(stocks)
        .innerJoin(depots, eq(depots.id, stocks.depotId))
        .where(
          and(
            eq(stocks.produitId, id),
            or(isNull(depots.archiveLe), ne(stocks.quantite, 0)),
          ),
        )
        .orderBy(asc(depots.nom)),
    };
  }

  private async verrouiller(tx: Tx, id: string) {
    const [p] = await tx
      .select({ id: produits.id })
      .from(produits)
      .where(eq(produits.id, id))
      .for('update');
    if (!p) throw new NotFoundException('Produit introuvable');
  }

  private async remplacerUnites(
    tx: Tx,
    tenantId: string,
    produitId: string,
    base: string,
    unites: UniteDto[],
  ) {
    if (unites.some((u) => u.nom === base)) {
      throw new ConflictException(
        `« ${base} » est déjà l’unité de base du produit`,
      );
    }
    await tx
      .delete(unitesProduit)
      .where(eq(unitesProduit.produitId, produitId));
    if (unites.length) {
      await tx
        .insert(unitesProduit)
        .values(unites.map((u) => ({ ...u, tenantId, produitId })));
    }
  }

  private async remplacerTarifs(
    tx: Tx,
    tenantId: string,
    produitId: string,
    lignes: TarifDto[],
  ) {
    await tx.delete(tarifs).where(eq(tarifs.produitId, produitId));
    if (lignes.length) {
      await tx
        .insert(tarifs)
        .values(lignes.map((t) => ({ ...t, tenantId, produitId })));
    }
  }

  private exigerCouts(acteur: Acteur) {
    if (!voitCouts(acteur)) {
      throw new ForbiddenException('Vous n’avez pas accès aux prix d’achat');
    }
  }

  /** Renvoyer un prix inchangé reste permis à qui ne peut pas le modifier. */
  private exigerDroitsPrix(
    acteur: Acteur,
    avant: {
      prixVente: number;
      prixAchat: number;
      unites: UniteDto[];
      tarifs: TarifDto[];
    },
    dto: ModifierProduitDto,
  ) {
    if (dto.prixAchat !== undefined) this.exigerCouts(acteur);
    const cles = (lignes: string[]) => [...lignes].sort().join('|');
    const prixUnites = (u: UniteDto[]) =>
      cles(
        u
          .filter((x) => x.prixVente != null)
          .map((x) => `${x.nom}:${x.prixVente}`),
      );
    const prixTarifs = (t: TarifDto[]) =>
      cles(t.map((x) => `${x.niveau}:${x.quantiteMin}:${x.prix}`));
    const change =
      (dto.prixVente ?? avant.prixVente) !== avant.prixVente ||
      (dto.prixAchat ?? avant.prixAchat) !== avant.prixAchat ||
      prixUnites(dto.unites ?? avant.unites) !== prixUnites(avant.unites) ||
      prixTarifs(dto.tarifs ?? avant.tarifs) !== prixTarifs(avant.tarifs);
    if (change && !possede(acteur.permissions, 'sensible:modifier_prix')) {
      throw new ForbiddenException('Vous ne pouvez pas modifier les prix');
    }
  }
}
