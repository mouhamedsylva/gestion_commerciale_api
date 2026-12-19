import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { asc, eq, sql } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service';
import type { Tx } from '../bdd/bdd.service';
import { BddService } from '../bdd/bdd.service';
import { categories, produits } from '../bdd/schema';
import type { Acteur } from '../commun/acteur';
import type { CreerCategorieDto, ModifierCategorieDto } from './categories.dto';

/** Sous-requête : la catégorie et toutes ses descendantes. */
export const brancheDe = (id: string) => sql`(
  WITH RECURSIVE branche AS (
    SELECT id FROM categories WHERE id = ${id}
    UNION SELECT c.id FROM categories c JOIN branche b ON c.parent_id = b.id
  ) SELECT id FROM branche)`;

@Injectable()
export class CategoriesService {
  constructor(
    private readonly bdd: BddService,
    private readonly audit: AuditService,
  ) {}

  /** Liste à plat : le front reconstruit l'arbre avec `parentId`. */
  lister(acteur: Acteur) {
    return this.bdd.pourEntreprise(acteur.tenantId, (tx) =>
      tx
        .select({
          id: categories.id,
          parentId: categories.parentId,
          nom: categories.nom,
          seuilAlerte: categories.seuilAlerte,
        })
        .from(categories)
        .orderBy(asc(categories.nom)),
    );
  }

  creer(acteur: Acteur, dto: CreerCategorieDto) {
    return this.bdd.pourEntreprise(acteur.tenantId, async (tx) => {
      if (dto.parentId) await this.exiger(tx, dto.parentId);
      const [categorie] = await tx
        .insert(categories)
        .values({ ...dto, tenantId: acteur.tenantId })
        .returning();
      await this.audit.consigner(tx, acteur, {
        action: 'creation',
        entite: 'categorie',
        entiteId: categorie.id,
        apres: categorie,
      });
      return categorie;
    });
  }

  modifier(acteur: Acteur, id: string, dto: ModifierCategorieDto) {
    return this.bdd.pourEntreprise(acteur.tenantId, async (tx) => {
      await this.verrouillerArbre(tx, acteur.tenantId);
      const avant = await this.trouver(tx, id);
      if (dto.parentId) {
        await this.exiger(tx, dto.parentId);
        const { rows } = await tx.execute(
          sql`SELECT 1 WHERE ${dto.parentId}::uuid IN ${brancheDe(id)}`,
        );
        if (rows.length) {
          throw new BadRequestException(
            'Une catégorie ne peut pas être rangée dans elle-même',
          );
        }
      }
      // Passe par `avant` : un corps vide ne doit pas produire un SET vide.
      const [apres] = await tx
        .update(categories)
        .set({ nom: avant.nom, ...dto })
        .where(eq(categories.id, id))
        .returning();
      await this.audit.consigner(tx, acteur, {
        action: 'modification',
        entite: 'categorie',
        entiteId: id,
        avant,
        apres,
      });
      return apres;
    });
  }

  supprimer(acteur: Acteur, id: string) {
    return this.bdd.pourEntreprise(acteur.tenantId, async (tx) => {
      await this.verrouillerArbre(tx, acteur.tenantId);
      const avant = await this.trouver(tx, id);
      if (
        (await tx.$count(categories, eq(categories.parentId, id))) ||
        (await tx.$count(produits, eq(produits.categorieId, id)))
      ) {
        throw new ConflictException(
          'Cette catégorie contient des produits ou des sous-catégories',
        );
      }
      await tx.delete(categories).where(eq(categories.id, id));
      await this.audit.consigner(tx, acteur, {
        action: 'suppression',
        entite: 'categorie',
        entiteId: id,
        avant,
      });
    });
  }

  async exiger(tx: Tx, id: string) {
    if (!(await tx.$count(categories, eq(categories.id, id)))) {
      throw new BadRequestException('Catégorie introuvable');
    }
  }

  /** Deux déplacements simultanés pourraient sinon créer une boucle. */
  private verrouillerArbre(tx: Tx, tenantId: string) {
    return tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${`categories:${tenantId}`}, 0))`,
    );
  }

  private async trouver(tx: Tx, id: string) {
    const [categorie] = await tx
      .select()
      .from(categories)
      .where(eq(categories.id, id))
      .for('update');
    if (!categorie) throw new NotFoundException('Catégorie introuvable');
    return categorie;
  }
}
