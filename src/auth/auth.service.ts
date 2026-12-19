import {
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { and, asc, eq, isNotNull } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service';
import { BddService } from '../bdd/bdd.service';
import { depots, entreprises, roles, utilisateurs } from '../bdd/schema';
import type { Acteur } from '../commun/acteur';
import { PARAMETRES_DEFAUT } from '../entreprise/parametres';
import { CODE_PROPRIETAIRE, ROLES_PREDEFINIS } from '../permissions/catalogue';
import type {
  ChangerMotDePasseDto,
  ConnexionDto,
  ConnexionPinDto,
  DefinirPinDto,
  InscriptionDto,
} from './auth.dto';
import { DeuxFacteursService } from './deux-facteurs.service';
import { MotsDePasseService, SANS_ECHEC } from './mots-de-passe.service';
import type { Contexte, Jetons } from './sessions.service';
import { SessionsService } from './sessions.service';

const DUREE_ESSAI_MS = 14 * 24 * 3600_000;

@Injectable()
export class AuthService {
  constructor(
    private readonly bdd: BddService,
    private readonly sessions: SessionsService,
    private readonly motsDePasse: MotsDePasseService,
    private readonly deuxFacteurs: DeuxFacteursService,
    private readonly audit: AuditService,
  ) {}

  async inscrire(dto: InscriptionDto, contexte: Contexte) {
    const tenantId = randomUUID();
    const motDePasseHash = await this.motsDePasse.hacher(dto.motDePasse);
    return this.bdd.pourEntreprise(tenantId, async (tx) => {
      await tx.insert(entreprises).values({
        id: tenantId,
        nom: dto.entreprise,
        telephone: dto.telephone,
        email: dto.email,
        essaiFinLe: new Date(Date.now() + DUREE_ESSAI_MS),
        parametres: PARAMETRES_DEFAUT,
      });
      await tx.insert(depots).values({ tenantId, nom: 'Boutique principale' });
      const crees = await tx
        .insert(roles)
        .values(ROLES_PREDEFINIS.map((r) => ({ ...r, tenantId })))
        .returning({ id: roles.id, code: roles.code });
      const [compte] = await tx
        .insert(utilisateurs)
        .values({
          tenantId,
          roleId: crees.find((r) => r.code === CODE_PROPRIETAIRE)!.id,
          nom: dto.nom,
          telephone: dto.telephone,
          email: dto.email,
          motDePasseHash,
          derniereConnexionLe: new Date(),
        })
        .returning({ id: utilisateurs.id, tenantId: utilisateurs.tenantId });
      await this.audit.consigner(
        tx,
        { ...compte, ip: contexte.ip },
        {
          action: 'inscription',
          entite: 'entreprise',
          entiteId: tenantId,
          apres: { nom: dto.entreprise },
        },
      );
      return this.sessions.ouvrir(tx, compte, contexte);
    });
  }

  async connecter(dto: ConnexionDto, contexte: Contexte) {
    const compte = await this.bdd.trouverCompte(dto.identifiant);
    if (!compte) {
      await this.motsDePasse.verifierLeurre(dto.motDePasse);
      throw new UnauthorizedException('Identifiant ou mot de passe incorrect');
    }
    const valide = await this.motsDePasse.verifier(
      compte,
      'motDePasseHash',
      dto.motDePasse,
    );
    return this.terminerConnexion(
      compte,
      valide,
      'mot_de_passe',
      dto.code,
      contexte,
    );
  }

  /** Changement rapide de caissier : remplace la session ouverte sur l'appareil. */
  async connecterParPin(
    acteur: Acteur,
    dto: ConnexionPinDto,
    contexte: Contexte,
  ) {
    const compte = { id: dto.utilisateurId, tenantId: acteur.tenantId };
    const existe = await this.bdd.pourEntreprise(acteur.tenantId, (tx) =>
      tx.$count(utilisateurs, eq(utilisateurs.id, compte.id)),
    );
    if (!existe) throw new UnauthorizedException('Code PIN incorrect');
    const valide = await this.motsDePasse.verifier(compte, 'pinHash', dto.pin);
    return this.terminerConnexion(
      compte,
      valide,
      'pin',
      dto.code,
      contexte,
      acteur.sessionId,
    );
  }

  async deconnecter(acteur: Acteur) {
    await this.bdd.pourEntreprise(acteur.tenantId, async (tx) => {
      await this.sessions.revoquer(tx, acteur.sessionId);
      await this.audit.consigner(tx, acteur, {
        action: 'deconnexion',
        entite: 'session',
        entiteId: acteur.sessionId,
      });
    });
  }

  async fermerSession(acteur: Acteur, id: string) {
    await this.bdd.pourEntreprise(acteur.tenantId, async (tx) => {
      if (!(await this.sessions.revoquer(tx, id, acteur.id))) {
        throw new NotFoundException('Session introuvable');
      }
      await this.audit.consigner(tx, acteur, {
        action: 'deconnexion_distance',
        entite: 'session',
        entiteId: id,
      });
    });
  }

  /** Comptes proposés sur l'écran de changement de caissier. */
  profilsPin(acteur: Acteur) {
    return this.bdd.pourEntreprise(acteur.tenantId, (tx) =>
      tx
        .select({ id: utilisateurs.id, nom: utilisateurs.nom })
        .from(utilisateurs)
        .where(
          and(
            eq(utilisateurs.statut, 'actif'),
            isNotNull(utilisateurs.pinHash),
          ),
        )
        .orderBy(asc(utilisateurs.nom)),
    );
  }

  async changerMotDePasse(acteur: Acteur, dto: ChangerMotDePasseDto) {
    await this.motsDePasse.exiger(acteur, dto.motDePasseActuel);
    const motDePasseHash = await this.motsDePasse.hacher(dto.nouveauMotDePasse);
    await this.bdd.pourEntreprise(acteur.tenantId, async (tx) => {
      await tx
        .update(utilisateurs)
        .set({ motDePasseHash })
        .where(eq(utilisateurs.id, acteur.id));
      await this.sessions.revoquerToutes(tx, acteur.id, acteur.sessionId);
      await this.audit.consigner(tx, acteur, {
        action: 'changement_mot_de_passe',
        entite: 'utilisateur',
        entiteId: acteur.id,
      });
    });
  }

  async definirPin(acteur: Acteur, dto: DefinirPinDto) {
    await this.motsDePasse.exiger(acteur, dto.motDePasseActuel);
    const pinHash = await this.motsDePasse.hacher(dto.pin);
    await this.bdd.pourEntreprise(acteur.tenantId, async (tx) => {
      await tx
        .update(utilisateurs)
        .set({ pinHash })
        .where(eq(utilisateurs.id, acteur.id));
      await this.audit.consigner(tx, acteur, {
        action: 'changement_pin',
        entite: 'utilisateur',
        entiteId: acteur.id,
      });
    });
  }

  private async terminerConnexion(
    compte: { id: string; tenantId: string },
    secretValide: boolean,
    methode: 'mot_de_passe' | 'pin',
    code: string | undefined,
    contexte: Contexte,
    sessionRemplacee?: string,
  ) {
    const resultat = await this.bdd.pourEntreprise(
      compte.tenantId,
      async (tx): Promise<Jetons | 'refus' | 'code_requis'> => {
        const [u] = await tx
          .select()
          .from(utilisateurs)
          .where(eq(utilisateurs.id, compte.id))
          .for('update');
        let accepte = secretValide && u.statut === 'actif';
        if (accepte && u.totpActiveLe) {
          if (!code) {
            await this.motsDePasse.restituerTentative(tx, u.id);
            return 'code_requis';
          }
          accepte = await this.deuxFacteurs.consommer(tx, u, code);
        }
        await this.audit.consigner(
          tx,
          { ...compte, ip: contexte.ip },
          {
            action: accepte ? 'connexion' : 'connexion_refusee',
            entite: 'utilisateur',
            entiteId: compte.id,
            apres: { methode },
          },
        );
        if (!accepte) return 'refus';
        await tx
          .update(utilisateurs)
          .set({ derniereConnexionLe: new Date(), ...SANS_ECHEC })
          .where(eq(utilisateurs.id, compte.id));
        if (sessionRemplacee) {
          await this.sessions.revoquer(tx, sessionRemplacee);
        }
        return this.sessions.ouvrir(tx, compte, contexte);
      },
    );
    // Levée hors transaction, pour conserver la trace d'audit du refus.
    if (resultat === 'code_requis') {
      throw new UnauthorizedException({
        statusCode: 401,
        code: 'CODE_2FA_REQUIS',
        message: 'Saisissez le code de votre application d’authentification',
      });
    }
    if (resultat === 'refus') {
      if (code)
        throw new UnauthorizedException('Identifiants ou code incorrects');
      throw new UnauthorizedException(
        methode === 'pin'
          ? 'Code PIN incorrect'
          : 'Identifiant ou mot de passe incorrect',
      );
    }
    return resultat;
  }
}
