import { Injectable, NotFoundException } from '@nestjs/common';
import type { AnyColumn } from 'drizzle-orm';
import { and, asc, desc, eq, gte, lt, or, sql } from 'drizzle-orm';
import type { Tx } from '../bdd/bdd.service';
import { BddService } from '../bdd/bdd.service';
import {
  avoirLignes,
  avoirs,
  bonsLivraison,
  depots,
  paiements,
  utilisateurs,
  venteLignes,
  ventes,
} from '../bdd/schema';
import type { Acteur } from '../commun/acteur';
import { decalage } from '../commun/pagination';
import { masquerCouts } from '../permissions/couts';
import type { FiltreVentesDto, StatutVente } from './ventes.dto';

const STATUT = sql<StatutVente>`CASE
  WHEN ${ventes.avoirs} = ${ventes.total} THEN 'annulee'
  WHEN ${ventes.resteDu} = 0 THEN 'payee'
  WHEN ${ventes.paye} > 0 THEN 'partielle'
  ELSE 'impayee' END`;

const VUE = {
  id: ventes.id,
  numero: ventes.numero,
  type: ventes.type,
  statut: STATUT,
  creeLe: ventes.creeLe,
  clientId: ventes.clientId,
  client: ventes.client,
  depot: { id: depots.id, nom: depots.nom },
  vendeur: { id: utilisateurs.id, nom: utilisateurs.nom },
  devisId: ventes.devisId,
  total: ventes.total,
  tva: ventes.tva,
  remise: ventes.remise,
  remiseGlobale: ventes.remiseGlobale,
  paye: ventes.paye,
  avoirs: ventes.avoirs,
  resteDu: ventes.resteDu,
  echeanceLe: ventes.echeanceLe,
  note: ventes.note,
};

const somme = (colonne: AnyColumn) =>
  sql<number>`coalesce(sum(${colonne}), 0)`.mapWith(Number);

/** Numéro du document ou nom du client. */
export function filtreDocument(
  numero: AnyColumn,
  client: AnyColumn,
  saisie: string | undefined,
) {
  const texte = saisie?.trim().replace(/[\\%_]/g, '\\$&');
  if (!texte) return undefined;
  return or(
    sql`${numero} ILIKE ${`%${texte}%`}`,
    sql`${client} ->> 'nom' ILIKE ${`%${texte}%`}`,
  );
}

@Injectable()
export class LectureService {
  constructor(private readonly bdd: BddService) {}

  /** Journal des ventes ; `totaux` porte sur tout le filtre, pas la page. */
  lister(acteur: Acteur, f: FiltreVentesDto) {
    const filtre = and(
      f.du ? gte(ventes.creeLe, new Date(f.du)) : undefined,
      f.au ? lt(ventes.creeLe, new Date(f.au)) : undefined,
      f.clientId ? eq(ventes.clientId, f.clientId) : undefined,
      f.vendeurId ? eq(ventes.vendeurId, f.vendeurId) : undefined,
      f.depotId ? eq(ventes.depotId, f.depotId) : undefined,
      f.statut ? sql`${STATUT} = ${f.statut}` : undefined,
      f.mode === 'credit' ? sql`${ventes.resteDu} > 0` : undefined,
      f.mode && f.mode !== 'credit'
        ? sql`EXISTS (SELECT 1 FROM paiements p
            WHERE p.vente_id = ${ventes.id} AND p.mode = ${f.mode})`
        : undefined,
      filtreDocument(ventes.numero, ventes.client, f.recherche),
    );
    return this.bdd.pourEntreprise(acteur.tenantId, async (tx) => {
      const [{ total, ...totaux }] = await tx
        .select({
          total: sql<number>`count(*)`.mapWith(Number),
          montant: somme(ventes.total),
          avoirs: somme(ventes.avoirs),
          paye: somme(ventes.paye),
          resteDu: somme(ventes.resteDu),
        })
        .from(ventes)
        .where(filtre);
      const lignes = await this.requete(tx)
        .where(filtre)
        .orderBy(desc(ventes.creeLe), desc(ventes.numero))
        .limit(f.limite)
        .offset(decalage(f));
      return { total, totaux, lignes };
    });
  }

  async lire(acteur: Acteur, id: string) {
    const vente = await this.bdd.pourEntreprise(acteur.tenantId, (tx) =>
      this.vente(tx, id),
    );
    return masquerCouts(acteur, vente);
  }

  /** Vente complète. Contient les coûts : à passer par `masquerCouts`. */
  async vente(tx: Tx, id: string) {
    const [vente] = await this.requete(tx).where(eq(ventes.id, id));
    if (!vente) throw new NotFoundException('Vente introuvable');
    const [bon] = await tx
      .select({ id: bonsLivraison.id, numero: bonsLivraison.numero })
      .from(bonsLivraison)
      .where(eq(bonsLivraison.venteId, id));
    return {
      ...vente,
      bonLivraison: bon ?? null,
      lignes: await this.lignes(tx, id),
      paiements: await tx
        .select({
          id: paiements.id,
          numero: paiements.numero,
          creeLe: paiements.creeLe,
          mode: paiements.mode,
          montant: paiements.montant,
          recu: paiements.recu,
          monnaie: sql<
            number | null
          >`${paiements.recu} - ${paiements.montant}`.mapWith(Number),
          reference: paiements.reference,
          avoirId: paiements.avoirId,
          utilisateur: { id: utilisateurs.id, nom: utilisateurs.nom },
        })
        .from(paiements)
        .innerJoin(utilisateurs, eq(utilisateurs.id, paiements.utilisateurId))
        .where(eq(paiements.venteId, id))
        .orderBy(asc(paiements.creeLe), asc(paiements.numero)),
      listeAvoirs: await tx
        .select({
          id: avoirs.id,
          numero: avoirs.numero,
          creeLe: avoirs.creeLe,
          motif: avoirs.motif,
          total: avoirs.total,
          rembourse: avoirs.rembourse,
        })
        .from(avoirs)
        .where(eq(avoirs.venteId, id))
        .orderBy(asc(avoirs.creeLe)),
    };
  }

  lignes(tx: Tx, venteId: string) {
    const l = venteLignes;
    return tx
      .select({
        position: l.position,
        produitId: l.produitId,
        designation: l.designation,
        reference: l.reference,
        unite: l.unite,
        facteur: l.facteur,
        quantite: l.quantite,
        quantiteBase: l.quantiteBase,
        prixUnitaire: l.prixUnitaire,
        remise: l.remise,
        remiseGlobale: l.remiseGlobale,
        tvaTaux: l.tvaTaux,
        tva: l.tva,
        total: l.total,
        coutUnitaire: l.coutUnitaire,
        quantiteRetournee: l.quantiteRetournee,
        montantRetourne: l.montantRetourne,
      })
      .from(l)
      .where(eq(l.venteId, venteId))
      .orderBy(asc(l.position));
  }

  lignesAvoir(tx: Tx, avoirId: string) {
    return tx
      .select({
        position: avoirLignes.position,
        designation: venteLignes.designation,
        reference: venteLignes.reference,
        unite: venteLignes.unite,
        quantite: avoirLignes.quantite,
        total: avoirLignes.total,
        reintegre: avoirLignes.reintegre,
      })
      .from(avoirLignes)
      .innerJoin(
        venteLignes,
        and(
          eq(venteLignes.venteId, avoirLignes.venteId),
          eq(venteLignes.position, avoirLignes.position),
        ),
      )
      .where(eq(avoirLignes.avoirId, avoirId))
      .orderBy(asc(avoirLignes.position));
  }

  async verrouillerVente(tx: Tx, id: string) {
    const [vente] = await tx
      .select()
      .from(ventes)
      .where(eq(ventes.id, id))
      .for('no key update');
    if (!vente) throw new NotFoundException('Vente introuvable');
    return vente;
  }

  private requete(tx: Tx) {
    return tx
      .select(VUE)
      .from(ventes)
      .innerJoin(depots, eq(depots.id, ventes.depotId))
      .innerJoin(utilisateurs, eq(utilisateurs.id, ventes.vendeurId));
  }
}
