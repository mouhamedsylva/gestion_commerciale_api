import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service';
import { BddService } from '../bdd/bdd.service';
import { reinitialisations, utilisateurs } from '../bdd/schema';
import type { Environnement } from '../config/environnement';
import { MessagerieService } from '../messagerie/messagerie.module';
import { composerJeton, empreinte, lireJeton, nouveauSecret } from './jetons';
import { MotsDePasseService, SANS_ECHEC } from './mots-de-passe.service';
import { SessionsService } from './sessions.service';

const VALIDITE_MS = 30 * 60_000;
const MAX_PAR_HEURE = 3;

@Injectable()
export class ReinitialisationService {
  private readonly logger = new Logger('Reinitialisation');
  private readonly frontUrl: string;

  constructor(
    private readonly bdd: BddService,
    private readonly audit: AuditService,
    private readonly messagerie: MessagerieService,
    private readonly motsDePasse: MotsDePasseService,
    private readonly sessions: SessionsService,
    config: ConfigService<Environnement, true>,
  ) {
    this.frontUrl = config.get('FRONT_URL', { infer: true });
  }

  /**
   * Traité en arrière-plan : la réponse, identique et immédiate, ne révèle
   * ni l'existence du compte ni la présence d'une adresse e-mail.
   */
  demander(identifiant: string, ip: string | null) {
    this.envoyerLien(identifiant, ip).catch((e: unknown) =>
      this.logger.error('Envoi du lien impossible', e),
    );
  }

  private async envoyerLien(identifiant: string, ip: string | null) {
    const compte = await this.bdd.trouverCompte(identifiant);
    if (!compte) return;
    const secret = nouveauSecret();
    const envoi = await this.bdd.pourEntreprise(compte.tenantId, async (tx) => {
      const [u] = await tx
        .select()
        .from(utilisateurs)
        .where(eq(utilisateurs.id, compte.id))
        .for('update');
      if (!u.email || u.statut !== 'actif') return null;
      const recentes = await tx.$count(
        reinitialisations,
        and(
          eq(reinitialisations.utilisateurId, u.id),
          gt(reinitialisations.creeLe, new Date(Date.now() - 3600_000)),
        ),
      );
      if (recentes >= MAX_PAR_HEURE) return null;
      const [{ id }] = await tx
        .insert(reinitialisations)
        .values({
          tenantId: compte.tenantId,
          utilisateurId: u.id,
          jetonHash: empreinte(secret),
          expireLe: new Date(Date.now() + VALIDITE_MS),
        })
        .returning({ id: reinitialisations.id });
      await this.audit.consigner(
        tx,
        { ...compte, ip },
        {
          action: 'demande_reinitialisation',
          entite: 'utilisateur',
          entiteId: u.id,
        },
      );
      return { id, email: u.email, nom: u.nom };
    });
    if (!envoi) return;
    // Dans le fragment (#) : le jeton n'apparaît dans aucun journal de serveur.
    const lien = `${this.frontUrl}/reinitialiser#${composerJeton(compte.tenantId, envoi.id, secret)}`;
    await this.messagerie.envoyer({
      a: envoi.email,
      sujet: 'Réinitialisation de votre mot de passe',
      texte: `Bonjour ${envoi.nom},

Pour choisir un nouveau mot de passe, ouvrez ce lien (valable 30 minutes) :
${lien}

Si vous n'avez rien demandé, ignorez ce message : votre mot de passe reste inchangé.`,
    });
  }

  async reinitialiser(jeton: string, motDePasse: string, ip: string | null) {
    const lu = lireJeton(jeton);
    if (!lu) throw this.invalide();
    const motDePasseHash = await this.motsDePasse.hacher(motDePasse);
    await this.bdd.pourEntreprise(lu.tenantId, async (tx) => {
      const [demande] = await tx
        .select()
        .from(reinitialisations)
        .where(
          and(
            eq(reinitialisations.id, lu.id),
            eq(reinitialisations.jetonHash, empreinte(lu.secret)),
            isNull(reinitialisations.utiliseeLe),
            gt(reinitialisations.expireLe, new Date()),
          ),
        )
        .for('update');
      if (!demande) throw this.invalide();
      const { utilisateurId } = demande;
      // Rend aussi inutilisables les autres liens déjà envoyés.
      await tx
        .update(reinitialisations)
        .set({ utiliseeLe: new Date() })
        .where(
          and(
            eq(reinitialisations.utilisateurId, utilisateurId),
            isNull(reinitialisations.utiliseeLe),
          ),
        );
      await tx
        .update(utilisateurs)
        .set({ motDePasseHash, ...SANS_ECHEC })
        .where(eq(utilisateurs.id, utilisateurId));
      await this.sessions.revoquerToutes(tx, utilisateurId);
      await this.audit.consigner(
        tx,
        { id: utilisateurId, tenantId: lu.tenantId, ip },
        {
          action: 'reinitialisation_mot_de_passe',
          entite: 'utilisateur',
          entiteId: utilisateurId,
        },
      );
    });
  }

  private invalide() {
    return new BadRequestException('Ce lien est invalide ou a expiré');
  }
}
