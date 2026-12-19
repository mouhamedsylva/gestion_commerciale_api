import { Injectable, NotFoundException } from '@nestjs/common';
import { asc, eq } from 'drizzle-orm';
import { BddService } from '../bdd/bdd.service';
import { paniers, utilisateurs } from '../bdd/schema';
import type { Acteur } from '../commun/acteur';
import type { SuspendrePanierDto } from './ventes.dto';

/** Paniers en attente, visibles par tous les vendeurs de l'entreprise. */
@Injectable()
export class PaniersService {
  constructor(private readonly bdd: BddService) {}

  lister(acteur: Acteur) {
    return this.bdd.pourEntreprise(acteur.tenantId, (tx) =>
      tx
        .select({
          id: paniers.id,
          nom: paniers.nom,
          creeLe: paniers.creeLe,
          contenu: paniers.contenu,
          utilisateur: { id: utilisateurs.id, nom: utilisateurs.nom },
        })
        .from(paniers)
        .innerJoin(utilisateurs, eq(utilisateurs.id, paniers.utilisateurId))
        .orderBy(asc(paniers.creeLe)),
    );
  }

  async suspendre(acteur: Acteur, { nom, ...contenu }: SuspendrePanierDto) {
    const [panier] = await this.bdd.pourEntreprise(acteur.tenantId, (tx) =>
      tx
        .insert(paniers)
        .values({
          tenantId: acteur.tenantId,
          nom,
          contenu,
          utilisateurId: acteur.id,
        })
        .returning({ id: paniers.id, nom: paniers.nom }),
    );
    return panier;
  }

  /** Retire le panier et rend son contenu : deux caisses ne le reprennent pas. */
  async reprendre(acteur: Acteur, id: string) {
    const [panier] = await this.bdd.pourEntreprise(acteur.tenantId, (tx) =>
      tx
        .delete(paniers)
        .where(eq(paniers.id, id))
        .returning({ nom: paniers.nom, contenu: paniers.contenu }),
    );
    if (!panier) throw new NotFoundException('Panier introuvable');
    return panier;
  }
}
