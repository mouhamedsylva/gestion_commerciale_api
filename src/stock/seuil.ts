import { sql } from 'drizzle-orm';
import { categories, produits } from '../bdd/schema';

/**
 * Seuil du produit, sinon de sa catégorie, sinon de l'entreprise. La requête
 * doit joindre `categories`.
 */
export const seuilEffectif = (defaut: number) =>
  sql<number>`coalesce(${produits.seuilAlerte}, ${categories.seuilAlerte}, ${defaut}::numeric)`.mapWith(
    Number,
  );
