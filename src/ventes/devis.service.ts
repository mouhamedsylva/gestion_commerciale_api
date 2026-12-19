import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, gte, lt, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../audit/audit.service';
import type { Tx } from '../bdd/bdd.service';
import { BddService } from '../bdd/bdd.service';
import { numeroter } from '../bdd/compteurs';
import { devis, utilisateurs, ventes } from '../bdd/schema';
import { verrouillerClientActif } from '../clients/clients.service';
import type { Acteur } from '../commun/acteur';
import { decalage } from '../commun/pagination';
import { lireParametres } from '../entreprise/lire-parametres';
import { PREFIXES } from '../entreprise/parametres';
import { masquerCouts } from '../permissions/couts';
import { filtreDocument, LectureService } from './lecture.service';
import {
  aujourdhui,
  figerClient,
  figerEmetteur,
  verrouillerDemande,
} from './outils';
import { TarificationService } from './tarification.service';
import type {
  CreerDevisDto,
  FiltreDevisDto,
  VendreDevisDto,
} from './ventes.dto';
import { VentesService } from './ventes.service';

type Devis = typeof devis.$inferSelect;
type Contenu = Pick<
  Devis,
  | 'client'
  | 'lignes'
  | 'total'
  | 'tva'
  | 'remise'
  | 'remiseGlobale'
  | 'valideJusquau'
> & {
  clientId?: string | null;
  note?: string | null;
  origineId?: string;
};

const VUE = {
  id: devis.id,
  numero: devis.numero,
  type: devis.type,
  statut: devis.statut,
  creeLe: devis.creeLe,
  valideJusquau: devis.valideJusquau,
  origineId: devis.origineId,
  clientId: devis.clientId,
  client: devis.client,
  total: devis.total,
  tva: devis.tva,
  remise: devis.remise,
  remiseGlobale: devis.remiseGlobale,
  note: devis.note,
  vendeur: { id: utilisateurs.id, nom: utilisateurs.nom },
  vente: { id: ventes.id, numero: ventes.numero },
};

@Injectable()
export class DevisService {
  constructor(
    private readonly bdd: BddService,
    private readonly audit: AuditService,
    private readonly tarification: TarificationService,
    private readonly ventes: VentesService,
    private readonly lecture: LectureService,
  ) {}

  creer(acteur: Acteur, dto: CreerDevisDto) {
    return this.bdd.pourEntreprise(acteur.tenantId, async (tx) => {
      const id = dto.id ?? randomUUID();
      await verrouillerDemande(tx, id);
      if (await tx.$count(devis, eq(devis.id, id))) return this.devis(tx, id);
      const { client, chiffrage } = await this.tarification.chiffrer(
        tx,
        acteur,
        dto,
      );
      await this.inserer(tx, acteur, id, dto.type ?? 'devis', {
        ...chiffrage,
        clientId: client?.id,
        client: figerClient(client, dto.clientNom),
        valideJusquau: dto.valideJusquau ?? null,
        note: dto.note,
      });
      return this.devis(tx, id);
    });
  }

  lister(acteur: Acteur, f: FiltreDevisDto) {
    const filtre = and(
      f.type ? eq(devis.type, f.type) : undefined,
      f.statut ? eq(devis.statut, f.statut) : undefined,
      f.clientId ? eq(devis.clientId, f.clientId) : undefined,
      f.du ? gte(devis.creeLe, new Date(f.du)) : undefined,
      f.au ? lt(devis.creeLe, new Date(f.au)) : undefined,
      filtreDocument(devis.numero, devis.client, f.recherche),
    );
    return this.bdd.pourEntreprise(acteur.tenantId, async (tx) => ({
      total: await tx.$count(devis, filtre),
      lignes: await this.requete(tx)
        .where(filtre)
        .orderBy(desc(devis.creeLe), desc(devis.numero))
        .limit(f.limite)
        .offset(decalage(f)),
    }));
  }

  lire(acteur: Acteur, id: string) {
    return this.bdd.pourEntreprise(acteur.tenantId, (tx) => this.devis(tx, id));
  }

  annuler(acteur: Acteur, id: string) {
    return this.bdd.pourEntreprise(acteur.tenantId, async (tx) => {
      const d = await this.verrouillerEnCours(tx, id);
      await this.changerStatut(tx, acteur, d, 'annule');
      return this.devis(tx, id);
    });
  }

  /** Le client accepte le devis : bon de commande aux mêmes conditions. */
  commander(acteur: Acteur, id: string) {
    return this.bdd.pourEntreprise(acteur.tenantId, async (tx) => {
      const d = await this.verrouillerEnCours(tx, id);
      if (d.type !== 'devis') {
        throw new ConflictException('C’est déjà un bon de commande');
      }
      this.exigerValide(d);
      const commandeId = randomUUID();
      await this.inserer(tx, acteur, commandeId, 'commande', {
        clientId: d.clientId,
        client: d.client,
        lignes: d.lignes,
        total: d.total,
        tva: d.tva,
        remise: d.remise,
        remiseGlobale: d.remiseGlobale,
        note: d.note,
        valideJusquau: null,
        origineId: d.id,
      });
      await this.changerStatut(tx, acteur, d, 'converti');
      return this.devis(tx, commandeId);
    });
  }

  /** Vend aux prix et remises promis, même si les tarifs ont changé. */
  async vendre(acteur: Acteur, id: string, dto: VendreDevisDto) {
    const venteId = dto.id ?? randomUUID();
    const vente = await this.bdd.pourEntreprise(acteur.tenantId, async (tx) => {
      if (await this.ventes.dejaVendue(tx, venteId)) {
        return this.lecture.vente(tx, venteId);
      }
      const d = await this.verrouillerEnCours(tx, id);
      this.exigerValide(d);
      const clientId = d.clientId ?? dto.clientId;
      const client = clientId
        ? await verrouillerClientActif(tx, clientId)
        : null;
      await this.ventes.enregistrer(tx, acteur, {
        id: venteId,
        devisId: d.id,
        client,
        clientFige: client ? figerClient(client) : d.client,
        chiffrage: d,
        note: d.note,
        depotId: dto.depotId,
        paiements: dto.paiements,
        credit: dto.credit,
        echeanceLe: dto.echeanceLe,
      });
      await this.changerStatut(tx, acteur, d, 'converti');
      return this.lecture.vente(tx, venteId);
    });
    return masquerCouts(acteur, vente);
  }

  private async inserer(
    tx: Tx,
    acteur: Acteur,
    id: string,
    type: Devis['type'],
    contenu: Contenu,
  ) {
    const p = await lireParametres(tx);
    const emetteur = await figerEmetteur(tx);
    const numero = await numeroter(
      tx,
      acteur.tenantId,
      type === 'devis' ? p.prefixeDevis : PREFIXES.commande,
      p.numerotationAvecAnnee,
    );
    await tx.insert(devis).values({
      ...contenu,
      id,
      tenantId: acteur.tenantId,
      type,
      numero,
      emetteur,
      vendeurId: acteur.id,
      creeLe: sql`clock_timestamp()`,
    });
    await this.audit.consigner(tx, acteur, {
      action: 'creation',
      entite: type,
      entiteId: id,
      apres: { numero, total: contenu.total, remise: contenu.remise },
    });
  }

  private async changerStatut(
    tx: Tx,
    acteur: Acteur,
    d: Devis,
    statut: 'converti' | 'annule',
  ) {
    await tx.update(devis).set({ statut }).where(eq(devis.id, d.id));
    await this.audit.consigner(tx, acteur, {
      action: statut === 'converti' ? 'conversion' : 'annulation',
      entite: d.type,
      entiteId: d.id,
    });
  }

  private async verrouillerEnCours(tx: Tx, id: string): Promise<Devis> {
    const [d] = await tx
      .select()
      .from(devis)
      .where(eq(devis.id, id))
      .for('no key update');
    if (!d) throw new NotFoundException('Devis introuvable');
    if (d.statut !== 'en_cours') {
      throw new ConflictException(
        `${d.numero} est déjà ${d.statut === 'converti' ? 'transformé' : 'annulé'}`,
      );
    }
    return d;
  }

  private exigerValide(d: Devis) {
    if (d.valideJusquau && d.valideJusquau < aujourdhui()) {
      throw new ConflictException({
        statusCode: 409,
        code: 'DEVIS_EXPIRE',
        message: `${d.numero} a expiré : faites un nouveau devis`,
      });
    }
  }

  private async devis(tx: Tx, id: string) {
    const [d] = await this.requete(tx, { lignes: devis.lignes }).where(
      eq(devis.id, id),
    );
    if (!d) throw new NotFoundException('Devis introuvable');
    return d;
  }

  private requete<C extends object = object>(tx: Tx, plus = {} as C) {
    return tx
      .select({ ...VUE, ...plus })
      .from(devis)
      .innerJoin(utilisateurs, eq(utilisateurs.id, devis.vendeurId))
      .leftJoin(ventes, eq(ventes.devisId, devis.id));
  }
}
