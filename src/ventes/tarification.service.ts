import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { asc, eq, inArray, isNull } from 'drizzle-orm';
import type { Tx } from '../bdd/bdd.service';
import {
  depots,
  produits,
  tarifs,
  unitesProduit,
  utilisateurs,
} from '../bdd/schema';
import type { Client } from '../clients/clients.service';
import { verrouillerClientActif } from '../clients/clients.service';
import type { Acteur } from '../commun/acteur';
import { lireParametres } from '../entreprise/lire-parametres';
import { possede } from '../permissions/catalogue';
import { arrondirQuantite } from '../stock/calculs';
import { calculer, prixApplicable } from './calcul';
import type { LigneChiffree, Totaux } from './types';
import type { PanierDto } from './ventes.dto';

export interface Chiffrage extends Totaux {
  lignes: LigneChiffree[];
}

/** Seul endroit où se décident les prix et les remises. */
@Injectable()
export class TarificationService {
  /** Verrouille le client, dont dépendent les prix et le crédit. */
  async chiffrer(
    tx: Tx,
    acteur: Acteur,
    panier: PanierDto,
  ): Promise<{ client: Client | null; chiffrage: Chiffrage }> {
    const client = panier.clientId
      ? await verrouillerClientActif(tx, panier.clientId)
      : null;
    const p = await lireParametres(tx);
    const ids = [...new Set(panier.lignes.map((l) => l.produitId))];
    const fiches = new Map(
      (await tx.select().from(produits).where(inArray(produits.id, ids))).map(
        (f) => [f.id, f],
      ),
    );
    const prix = await tx
      .select()
      .from(tarifs)
      .where(inArray(tarifs.produitId, ids));
    const unites = await tx
      .select()
      .from(unitesProduit)
      .where(inArray(unitesProduit.produitId, ids));

    const calcul = calculer(
      panier.lignes.map((l) => {
        const fiche = fiches.get(l.produitId);
        if (!fiche) throw new BadRequestException('Produit introuvable');
        if (fiche.archiveLe) {
          throw new ConflictException(`« ${fiche.nom} » est archivé`);
        }
        const nomUnite = l.unite ?? fiche.unite;
        const unite =
          nomUnite === fiche.unite
            ? { facteur: 1, prixVente: null }
            : unites.find((u) => u.produitId === fiche.id && u.nom === l.unite);
        if (!unite) {
          throw new BadRequestException(
            `Unité « ${l.unite} » inconnue pour « ${fiche.nom} »`,
          );
        }
        const quantiteBase = arrondirQuantite(l.quantite * unite.facteur);
        if (!quantiteBase) {
          throw new BadRequestException(
            `Quantité trop petite pour « ${fiche.nom} »`,
          );
        }
        return {
          ...l,
          fiche,
          unite: nomUnite,
          facteur: unite.facteur,
          quantiteBase,
          tvaTaux: p.tvaActive ? (fiche.tvaTaux ?? p.tvaTaux) : 0,
          prixUnitaire: prixApplicable({
            prixVente: fiche.prixVente,
            tarifs: prix.filter((t) => t.produitId === fiche.id),
            niveau: client?.niveau ?? 'detail',
            facteur: unite.facteur,
            prixUnite: unite.prixVente,
            quantiteBase,
          }),
        };
      }),
      panier,
    );
    await this.controlerRemise(tx, acteur, calcul.brut, calcul.remise);
    const chiffrage = {
      total: calcul.total,
      tva: calcul.tva,
      remise: calcul.remise,
      remiseGlobale: calcul.remiseGlobale,
      lignes: calcul.lignes.map(({ ligne, ...montants }) => ({
        produitId: ligne.produitId,
        designation: ligne.fiche.nom,
        reference: ligne.fiche.reference,
        unite: ligne.unite,
        facteur: ligne.facteur,
        quantite: ligne.quantite,
        quantiteBase: ligne.quantiteBase,
        prixUnitaire: ligne.prixUnitaire,
        tvaTaux: ligne.tvaTaux,
        ...montants,
      })),
    };
    return { client, chiffrage };
  }

  /** Plafond sur la remise totale du document, lignes et globale réunies. */
  private async controlerRemise(
    tx: Tx,
    acteur: Acteur,
    brut: number,
    remise: number,
  ) {
    if (!remise) return;
    if (!possede(acteur.permissions, 'sensible:accorder_remise')) {
      throw new ForbiddenException('Vous ne pouvez pas accorder de remise');
    }
    const [{ remiseMax }] = await tx
      .select({ remiseMax: utilisateurs.remiseMax })
      .from(utilisateurs)
      .where(eq(utilisateurs.id, acteur.id));
    // Arrondi compris : 10 % de 1 005 F donnent 101 F.
    if (remiseMax !== null && remise > Math.ceil((brut / 10_000) * remiseMax)) {
      throw new ForbiddenException({
        statusCode: 403,
        code: 'REMISE_MAX_DEPASSEE',
        message: `Votre remise est limitée à ${remiseMax / 100} %`,
        remiseMax,
      });
    }
  }

  /** Le dépôt demandé, sinon l'unique dépôt actif. */
  async depot(tx: Tx, id: string | undefined): Promise<string> {
    const actifs = await tx
      .select({ id: depots.id })
      .from(depots)
      .where(id ? eq(depots.id, id) : isNull(depots.archiveLe))
      .orderBy(asc(depots.nom))
      .limit(2);
    if (!actifs.length) throw new BadRequestException('Dépôt introuvable');
    if (actifs.length > 1) throw new BadRequestException('Indiquez le dépôt');
    return actifs[0].id;
  }
}
