import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../audit/audit.service';
import type { Tx } from '../bdd/bdd.service';
import { BddService } from '../bdd/bdd.service';
import { numeroter } from '../bdd/compteurs';
import { insererEnMasse } from '../bdd/masse';
import { bonsLivraison, stocks, venteLignes, ventes } from '../bdd/schema';
import type { Client } from '../clients/clients.service';
import type { Acteur } from '../commun/acteur';
import { lireParametres } from '../entreprise/lire-parametres';
import type { Parametres } from '../entreprise/parametres';
import { PREFIXES } from '../entreprise/parametres';
import { possede } from '../permissions/catalogue';
import { masquerCouts } from '../permissions/couts';
import { MouvementsService } from '../stock/mouvements.service';
import { LectureService } from './lecture.service';
import {
  aujourdhui,
  figerClient,
  figerEmetteur,
  jourDans,
  verrouillerDemande,
} from './outils';
import { PaiementsService } from './paiements.service';
import type { Chiffrage } from './tarification.service';
import { TarificationService } from './tarification.service';
import type { ClientFige } from './types';
import type { PanierDto, ReglementDto, VenteDto } from './ventes.dto';

interface VenteChiffree {
  id: string;
  /** Verrouillé par l'appelant. */
  client: Client | null;
  clientFige: ClientFige | null;
  chiffrage: Chiffrage;
  devisId?: string;
  note?: string | null;
  depotId?: string;
  paiements: ReglementDto[];
  credit?: boolean;
  echeanceLe?: string;
}

@Injectable()
export class VentesService {
  constructor(
    private readonly bdd: BddService,
    private readonly audit: AuditService,
    private readonly mouvements: MouvementsService,
    private readonly tarification: TarificationService,
    private readonly paiements: PaiementsService,
    private readonly lecture: LectureService,
  ) {}

  /** Aperçu du panier : prix, remises, total et stock, sans rien enregistrer. */
  calculer(acteur: Acteur, dto: PanierDto) {
    return this.bdd.pourEntreprise(acteur.tenantId, async (tx) => {
      const { chiffrage } = await this.tarification.chiffrer(tx, acteur, dto);
      const depotId = await this.tarification.depot(tx, dto.depotId);
      const enStock = await tx
        .select({ produitId: stocks.produitId, quantite: stocks.quantite })
        .from(stocks)
        .where(
          and(
            eq(stocks.depotId, depotId),
            inArray(
              stocks.produitId,
              chiffrage.lignes.map((l) => l.produitId),
            ),
          ),
        );
      return {
        ...chiffrage,
        depotId,
        lignes: chiffrage.lignes.map((l) => ({
          ...l,
          /** Stock du dépôt, en unité de base. */
          disponible:
            enStock.find((s) => s.produitId === l.produitId)?.quantite ?? 0,
        })),
      };
    });
  }

  async vendre(acteur: Acteur, dto: VenteDto) {
    const id = dto.id ?? randomUUID();
    const vente = await this.bdd.pourEntreprise(acteur.tenantId, async (tx) => {
      if (await this.dejaVendue(tx, id)) return this.lecture.vente(tx, id);
      const { client, chiffrage } = await this.tarification.chiffrer(
        tx,
        acteur,
        dto,
      );
      if (
        dto.totalAttendu !== undefined &&
        dto.totalAttendu !== chiffrage.total
      ) {
        throw new ConflictException({
          statusCode: 409,
          code: 'TOTAL_DIFFERENT',
          message: `Les prix ont changé : le total est de ${chiffrage.total} F`,
          total: chiffrage.total,
        });
      }
      await this.enregistrer(tx, acteur, {
        ...dto,
        id,
        client,
        clientFige: figerClient(client, dto.clientNom),
        chiffrage,
      });
      return this.lecture.vente(tx, id);
    });
    return masquerCouts(acteur, vente);
  }

  async dejaVendue(tx: Tx, id: string) {
    await verrouillerDemande(tx, id);
    return (await tx.$count(ventes, eq(ventes.id, id))) > 0;
  }

  /** Vente, stock, paiements et solde du client : tout ou rien. */
  async enregistrer(tx: Tx, acteur: Acteur, v: VenteChiffree) {
    const p = await lireParametres(tx);
    const { total, tva, remise, remiseGlobale, lignes } = v.chiffrage;
    if (!total) {
      throw new BadRequestException('Le total de la vente est nul');
    }
    const paye = v.paiements.reduce((s, r) => s + r.montant, 0);
    if (paye && !possede(acteur.permissions, 'ventes:encaisser')) {
      throw new ForbiddenException('Vous ne pouvez pas encaisser de paiement');
    }
    if (paye > total) {
      throw new BadRequestException(
        `Les paiements dépassent le total de ${total} F`,
      );
    }
    await this.paiements.exigerModes(tx, v.paiements);
    const resteDu = total - paye;
    const echeanceLe = resteDu ? this.accorderCredit(p, v, resteDu) : null;

    const depotId = await this.tarification.depot(tx, v.depotId);
    const couts = await this.mouvements.appliquer(
      tx,
      acteur,
      lignes.map((l) => ({
        produitId: l.produitId,
        depotId,
        type: 'vente',
        quantite: -l.quantiteBase,
        source: { type: 'vente', id: v.id },
      })),
    );
    const emetteur = await figerEmetteur(tx);
    const type = v.client ? 'facture' : 'recu';
    const numero = await numeroter(
      tx,
      acteur.tenantId,
      type === 'facture' ? p.prefixeFacture : p.prefixeRecu,
      p.numerotationAvecAnnee,
    );
    await tx.insert(ventes).values({
      id: v.id,
      tenantId: acteur.tenantId,
      numero,
      type,
      clientId: v.client?.id,
      client: v.clientFige,
      emetteur,
      depotId,
      vendeurId: acteur.id,
      devisId: v.devisId,
      total,
      tva,
      remise,
      remiseGlobale,
      paye,
      resteDu,
      echeanceLe,
      note: v.note,
      // Le compteur est verrouillé : dates et numéros se suivent.
      creeLe: sql`clock_timestamp()`,
    });
    await insererEnMasse(
      tx,
      venteLignes,
      lignes.map((l, i) => ({
        ...l,
        tenantId: acteur.tenantId,
        venteId: v.id,
        position: i + 1,
        coutUnitaire: couts[i],
      })),
    );
    let resteApres = total;
    for (const r of v.paiements) {
      resteApres -= r.montant;
      await this.paiements.inserer(tx, acteur, r, {
        venteId: v.id,
        depotId,
        resteApres,
      });
    }
    await this.paiements.ajusterSolde(tx, v.client?.id ?? null, resteDu);
    await this.audit.consigner(tx, acteur, {
      action: 'creation',
      entite: 'vente',
      entiteId: v.id,
      apres: { numero, total, remise, paye, resteDu },
    });
  }

  /** Un seul bon par vente, pour toute la marchandise vendue. */
  livrer(acteur: Acteur, venteId: string, adresse?: string | null) {
    return this.bdd.pourEntreprise(acteur.tenantId, async (tx) => {
      const vente = await this.lecture.verrouillerVente(tx, venteId);
      const vue = { id: bonsLivraison.id, numero: bonsLivraison.numero };
      const [deja] = await tx
        .select(vue)
        .from(bonsLivraison)
        .where(eq(bonsLivraison.venteId, venteId));
      if (deja) return deja;
      if (vente.avoirs === vente.total) {
        throw new ConflictException('Cette vente est annulée');
      }
      const [bon] = await tx
        .insert(bonsLivraison)
        .values({
          tenantId: acteur.tenantId,
          numero: await numeroter(tx, acteur.tenantId, PREFIXES.bonLivraison),
          venteId,
          adresse: adresse ?? vente.client?.adresse,
          utilisateurId: acteur.id,
        })
        .returning(vue);
      await this.audit.consigner(tx, acteur, {
        action: 'creation',
        entite: 'bon_livraison',
        entiteId: bon.id,
        apres: { numero: bon.numero, vente: vente.numero },
      });
      return bon;
    });
  }

  /** Contrôle la vente à crédit et renvoie son échéance. */
  private accorderCredit(p: Parametres, v: VenteChiffree, resteDu: number) {
    if (!v.credit) {
      throw new BadRequestException(
        `Il manque ${resteDu} F : complétez le paiement ou vendez à crédit`,
      );
    }
    if (!p.modesPaiement.includes('credit')) {
      throw new BadRequestException('La vente à crédit n’est pas activée');
    }
    if (!v.client) {
      throw new BadRequestException(
        'Une vente à crédit exige un client enregistré',
      );
    }
    // Le client est verrouillé : deux ventes simultanées ne passent pas
    // toutes les deux sous le plafond.
    const plafond = v.client.plafondCredit ?? p.creditPlafondDefaut;
    if (plafond !== null && v.client.solde + resteDu > plafond) {
      throw new ConflictException({
        statusCode: 409,
        code: 'PLAFOND_CREDIT_DEPASSE',
        message: `« ${v.client.nom} » dépasserait son plafond de crédit`,
        plafond,
        solde: v.client.solde,
        disponible: Math.max(0, plafond - v.client.solde),
      });
    }
    const echeance = v.echeanceLe ?? jourDans(p.creditDelaiJours);
    if (echeance < aujourdhui()) {
      throw new BadRequestException('L’échéance est déjà passée');
    }
    return echeance;
  }
}
