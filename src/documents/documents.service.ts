import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { and, eq } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { AuditService } from '../audit/audit.service';
import type { Tx } from '../bdd/bdd.service';
import { BddService } from '../bdd/bdd.service';
import {
  avoirs,
  bonsLivraison,
  devis,
  logos,
  paiements,
  utilisateurs,
  ventes,
} from '../bdd/schema';
import type { Acteur } from '../commun/acteur';
import type { Environnement } from '../config/environnement';
import { lireParametres } from '../entreprise/lire-parametres';
import { MessagerieService } from '../messagerie/messagerie.module';
import { LectureService } from '../ventes/lecture.service';
import type { LigneChiffree, Totaux } from '../ventes/types';
import type { LigneModele, LigneTotal, Modele } from './modele';
import { dateCourte, francs, LIBELLES_MODE, nombre, pourcent } from './modele';
import type { Genre, Partage } from './partage';
import { creerLien, lireLien } from './partage';
import type { Format } from './rendu';
import { rendre } from './rendu';

export type FormatDemande = 'a4' | 'ticket';

const origine = alias(devis, 'origine');

@Injectable()
export class DocumentsService {
  private readonly logger = new Logger('Documents');

  constructor(
    private readonly bdd: BddService,
    private readonly audit: AuditService,
    private readonly lecture: LectureService,
    private readonly messagerie: MessagerieService,
    private readonly config: ConfigService<Environnement, true>,
  ) {}

  async pdf({ tenantId, genre, id }: Partage, demande: FormatDemande) {
    const { modele, logo, format } = await this.bdd.pourEntreprise(
      tenantId,
      async (tx) => {
        const [logo] = await tx.select().from(logos);
        const { largeurTicket } = await lireParametres(tx);
        const format: Format =
          demande === 'a4'
            ? { type: 'a4' }
            : { type: 'ticket', largeur: largeurTicket };
        return { modele: await this.modele(tx, genre, id), logo, format };
      },
    );
    return {
      nom: `${modele.numero}.pdf`,
      contenu: await rendre(modele, logo ?? null, format),
    };
  }

  /** Document ouvert par un client grâce au lien reçu. */
  pdfPartage(jeton: string, demande: FormatDemande) {
    const partage = lireLien(this.secret, jeton);
    if (!partage) throw new NotFoundException('Ce lien n’est plus valable');
    return this.pdf(partage, demande);
  }

  /** Lien valable 30 jours, et lien WhatsApp avec le message déjà écrit. */
  async partager(acteur: Acteur, genre: Genre, id: string) {
    const { tenantId } = acteur;
    const modele = await this.bdd.pourEntreprise(tenantId, (tx) =>
      this.modele(tx, genre, id),
    );
    const { jeton, expireLe } = creerLien(this.secret, { tenantId, genre, id });
    const api = this.config.get('API_URL', { infer: true });
    const url = `${api}/api/v1/documents/partages/${jeton}`;
    const texte = `Bonjour, voici votre document de ${modele.emetteur.nom} : ${modele.titre.toLowerCase()} ${modele.numero}\n${url}`;
    const numero = modele.client?.telephone?.replace(/\D/g, '') ?? '';
    return {
      url,
      expireLe,
      whatsapp: `https://wa.me/${numero}?text=${encodeURIComponent(texte)}`,
    };
  }

  async envoyer(acteur: Acteur, genre: Genre, id: string, adresse?: string) {
    const { tenantId } = acteur;
    const modele = await this.bdd.pourEntreprise(tenantId, (tx) =>
      this.modele(tx, genre, id),
    );
    const a = adresse ?? modele.client?.email;
    if (!a) {
      throw new BadRequestException('Ce client n’a pas d’adresse e-mail');
    }
    const { nom, contenu } = await this.pdf({ tenantId, genre, id }, 'a4');
    const { titre, numero, emetteur } = modele;
    try {
      await this.messagerie.envoyer({
        a,
        sujet: `${titre} ${numero} — ${emetteur.nom}`,
        texte: `Bonjour,\n\nVeuillez trouver ci-joint : ${titre.toLowerCase()} ${numero}.\n\n${emetteur.nom}${emetteur.telephone ? `\n${emetteur.telephone}` : ''}`,
        piecesJointes: [{ nom, contenu }],
      });
    } catch (erreur) {
      this.logger.error(erreur);
      throw new BadGatewayException('L’e-mail n’a pas pu être envoyé');
    }
    await this.bdd.pourEntreprise(tenantId, (tx) =>
      this.audit.consigner(tx, acteur, {
        action: 'envoi_email',
        entite: genre,
        entiteId: id,
        apres: { numero, a },
      }),
    );
    return { a };
  }

  private get secret() {
    return this.config.get('JWT_SECRET', { infer: true });
  }

  private modele(tx: Tx, genre: Genre, id: string): Promise<Modele> {
    switch (genre) {
      case 'vente':
        return this.vente(tx, id);
      case 'devis':
        return this.devis(tx, id);
      case 'avoir':
        return this.avoir(tx, id);
      case 'paiement':
        return this.paiement(tx, id);
      case 'bon-livraison':
        return this.bonLivraison(tx, id);
    }
  }

  private async vente(tx: Tx, id: string): Promise<Modele> {
    const v = await this.lecture.vente(tx, id);
    const [{ emetteur }] = await tx
      .select({ emetteur: ventes.emetteur })
      .from(ventes)
      .where(eq(ventes.id, id));
    const annulee = v.statut === 'annulee';
    const recus = v.paiements.filter((p) => p.montant > 0);
    const rendu = v.listeAvoirs.reduce((s, a) => s + a.rembourse, 0);
    const monnaie = recus.reduce((s, p) => s + (p.monnaie ?? 0), 0);
    return {
      ...VIDE,
      titre: v.type === 'facture' ? 'Facture' : 'Reçu de caisse',
      numero: v.numero,
      date: v.creeLe,
      infos: [
        ['Vendeur', v.vendeur.nom],
        ...(v.resteDu && v.echeanceLe
          ? [['Échéance', dateCourte(v.echeanceLe)] as [string, string]]
          : []),
      ],
      emetteur,
      client: v.client,
      lignes: v.lignes.map(ligneChiffree),
      totaux: [
        ...totauxChiffres(v, v.lignes),
        ...recus.map((p) => ({
          libelle: `Payé (${libelleMode(p)})`,
          valeur: francs(p.montant),
        })),
        ...(monnaie
          ? [{ libelle: 'Monnaie rendue', valeur: francs(monnaie) }]
          : []),
        ...v.listeAvoirs.map((a) => ({
          libelle: `Avoir ${a.numero}`,
          valeur: francs(-a.total),
        })),
        ...(rendu
          ? [{ libelle: 'Remboursé au client', valeur: francs(rendu) }]
          : []),
        ...(v.resteDu
          ? [
              {
                libelle: 'Reste à payer',
                valeur: francs(v.resteDu),
                fort: true,
              },
            ]
          : []),
      ],
      notes: v.note ? [v.note] : [],
      avecCoordonnees: v.resteDu > 0,
      tampon: annulee ? 'ANNULÉ' : null,
    };
  }

  private async devis(tx: Tx, id: string): Promise<Modele> {
    const [d] = await tx
      .select({
        devis,
        vendeur: utilisateurs.nom,
        origine: origine.numero,
      })
      .from(devis)
      .innerJoin(utilisateurs, eq(utilisateurs.id, devis.vendeurId))
      .leftJoin(origine, eq(origine.id, devis.origineId))
      .where(eq(devis.id, id));
    if (!d) throw new NotFoundException('Devis introuvable');
    const { devis: v } = d;
    return {
      ...VIDE,
      titre: v.type === 'devis' ? 'Devis' : 'Bon de commande',
      numero: v.numero,
      date: v.creeLe,
      infos: [
        ['Vendeur', d.vendeur],
        ...(v.valideJusquau
          ? [
              ['Valable jusqu’au', dateCourte(v.valideJusquau)] as [
                string,
                string,
              ],
            ]
          : []),
        ...(d.origine ? [['Devis', d.origine] as [string, string]] : []),
      ],
      emetteur: v.emetteur,
      client: v.client,
      lignes: v.lignes.map(ligneChiffree),
      totaux: totauxChiffres(v, v.lignes),
      notes: v.note ? [v.note] : [],
      avecCoordonnees: true,
      tampon: v.statut === 'annule' ? 'ANNULÉ' : null,
    };
  }

  private async avoir(tx: Tx, id: string): Promise<Modele> {
    const [a] = await tx
      .select({ avoir: avoirs, vente: ventes.numero, client: ventes.client })
      .from(avoirs)
      .innerJoin(ventes, eq(ventes.id, avoirs.venteId))
      .where(eq(avoirs.id, id));
    if (!a) throw new NotFoundException('Avoir introuvable');
    const { total, tva, rembourse, motif, numero, creeLe, emetteur } = a.avoir;
    const [reglement] = await tx
      .select({ mode: paiements.mode, reference: paiements.reference })
      .from(paiements)
      .where(
        and(eq(paiements.venteId, a.avoir.venteId), eq(paiements.avoirId, id)),
      );
    const lignes = await this.lecture.lignesAvoir(tx, id);
    return {
      ...VIDE,
      titre: 'Avoir',
      numero,
      date: creeLe,
      infos: [['Sur la vente', a.vente]],
      emetteur,
      client: a.client,
      lignes: lignes.map((l) => ({
        designation: l.designation,
        reference: l.reference,
        quantite: `${nombre(l.quantite)} ${l.unite}`,
        total: francs(l.total),
      })),
      totaux: [
        { libelle: 'Total de l’avoir', valeur: francs(total), fort: true },
        ...(tva ? [{ libelle: 'dont TVA', valeur: francs(tva) }] : []),
        ...(total > rembourse
          ? [
              {
                libelle: 'Déduit du reste à payer',
                valeur: francs(total - rembourse),
              },
            ]
          : []),
        ...(reglement
          ? [
              {
                libelle: `Remboursé (${libelleMode(reglement)})`,
                valeur: francs(rembourse),
              },
            ]
          : []),
      ],
      notes: [`Motif : ${motif}`],
    };
  }

  private async paiement(tx: Tx, id: string): Promise<Modele> {
    const [p] = await tx
      .select({
        paiement: paiements,
        utilisateur: utilisateurs.nom,
        vente: ventes.numero,
        emetteur: ventes.emetteur,
        client: ventes.client,
      })
      .from(paiements)
      .innerJoin(ventes, eq(ventes.id, paiements.venteId))
      .innerJoin(utilisateurs, eq(utilisateurs.id, paiements.utilisateurId))
      .where(eq(paiements.id, id));
    if (!p) throw new NotFoundException('Paiement introuvable');
    const { montant, recu, resteApres, numero, creeLe } = p.paiement;
    const rendu = montant < 0;
    return {
      ...VIDE,
      titre: rendu ? 'Reçu de remboursement' : 'Reçu de paiement',
      numero,
      date: creeLe,
      infos: [
        ['Sur la vente', p.vente],
        [rendu ? 'Rendu par' : 'Reçu par', p.utilisateur],
      ],
      emetteur: p.emetteur,
      client: p.client,
      totaux: [
        { libelle: 'Mode', valeur: libelleMode(p.paiement) },
        {
          libelle: rendu ? 'Montant remboursé' : 'Montant payé',
          valeur: francs(Math.abs(montant)),
          fort: true,
        },
        ...(recu && recu > montant
          ? [
              { libelle: 'Reçu', valeur: francs(recu) },
              { libelle: 'Monnaie rendue', valeur: francs(recu - montant) },
            ]
          : []),
        { libelle: 'Reste à payer', valeur: francs(resteApres) },
      ],
    };
  }

  private async bonLivraison(tx: Tx, id: string): Promise<Modele> {
    const [b] = await tx
      .select({
        bon: bonsLivraison,
        vente: ventes.numero,
        emetteur: ventes.emetteur,
        client: ventes.client,
      })
      .from(bonsLivraison)
      .innerJoin(ventes, eq(ventes.id, bonsLivraison.venteId))
      .where(eq(bonsLivraison.id, id));
    if (!b) throw new NotFoundException('Bon de livraison introuvable');
    const lignes = await this.lecture.lignes(tx, b.bon.venteId);
    return {
      ...VIDE,
      titre: 'Bon de livraison',
      numero: b.bon.numero,
      date: b.bon.creeLe,
      infos: [
        ['Sur la vente', b.vente],
        ...(b.bon.adresse
          ? [['Livrer à', b.bon.adresse] as [string, string]]
          : []),
      ],
      emetteur: b.emetteur,
      client: b.client,
      lignes: lignes.map(({ designation, reference, quantite, unite }) => ({
        designation,
        reference,
        quantite: `${nombre(quantite)} ${unite}`,
      })),
      signature: true,
    };
  }
}

const VIDE = {
  lignes: null,
  totaux: [],
  notes: [],
  avecCoordonnees: false,
  signature: false,
  tampon: null,
} satisfies Partial<Modele>;

const libelleMode = (p: { mode: string; reference: string | null }) =>
  [LIBELLES_MODE[p.mode] ?? p.mode, p.reference].filter(Boolean).join(' ');

const ligneChiffree = (l: LigneChiffree): LigneModele => ({
  designation: l.designation,
  reference: l.reference,
  quantite: `${nombre(l.quantite)} ${l.unite}`,
  prixUnitaire: francs(l.prixUnitaire),
  remise: l.remise ? francs(l.remise) : undefined,
  // La remise globale figure dans les totaux.
  total: francs(l.total + l.remiseGlobale),
});

function totauxChiffres(
  { total, tva, remiseGlobale }: Totaux,
  lignes: LigneChiffree[],
): LigneTotal[] {
  const parTaux = new Map<number, number>();
  for (const l of lignes) {
    if (l.tva) parTaux.set(l.tvaTaux, (parTaux.get(l.tvaTaux) ?? 0) + l.tva);
  }
  return [
    ...(remiseGlobale
      ? [
          { libelle: 'Sous-total', valeur: francs(total + remiseGlobale) },
          { libelle: 'Remise', valeur: francs(-remiseGlobale) },
        ]
      : []),
    ...(tva
      ? [
          { libelle: 'Total HT', valeur: francs(total - tva) },
          ...[...parTaux].map(([taux, montant]) => ({
            libelle: `TVA ${pourcent(taux)}`,
            valeur: francs(montant),
          })),
        ]
      : []),
    {
      libelle: tva ? 'Total TTC' : 'Total',
      valeur: francs(total),
      fort: true,
    },
  ];
}
