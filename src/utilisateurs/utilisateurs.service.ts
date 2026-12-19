import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service';
import { SANS_2FA } from '../auth/deux-facteurs.service';
import { MotsDePasseService, SANS_ECHEC } from '../auth/mots-de-passe.service';
import { SessionsService } from '../auth/sessions.service';
import type { Tx } from '../bdd/bdd.service';
import { BddService } from '../bdd/bdd.service';
import { entreprises, roles, utilisateurs } from '../bdd/schema';
import type { Acteur } from '../commun/acteur';
import { LIMITE_UTILISATEURS } from '../entreprise/plans';
import { CODE_PROPRIETAIRE } from '../permissions/catalogue';
import { exigerDelegation } from '../roles/roles.service';
import type {
  CreerUtilisateurDto,
  ModifierUtilisateurDto,
} from './utilisateurs.dto';

const VUE = {
  id: utilisateurs.id,
  nom: utilisateurs.nom,
  telephone: utilisateurs.telephone,
  email: utilisateurs.email,
  statut: utilisateurs.statut,
  roleId: utilisateurs.roleId,
  remiseMax: utilisateurs.remiseMax,
  deuxFacteursLe: utilisateurs.totpActiveLe,
  derniereConnexionLe: utilisateurs.derniereConnexionLe,
  creeLe: utilisateurs.creeLe,
};

type Plan = keyof typeof LIMITE_UTILISATEURS;

@Injectable()
export class UtilisateursService {
  constructor(
    private readonly bdd: BddService,
    private readonly audit: AuditService,
    private readonly sessions: SessionsService,
    private readonly motsDePasse: MotsDePasseService,
  ) {}

  lister(acteur: Acteur) {
    return this.bdd.pourEntreprise(acteur.tenantId, (tx) =>
      tx
        .select({ ...VUE, role: { nom: roles.nom, code: roles.code } })
        .from(utilisateurs)
        .innerJoin(roles, eq(roles.id, utilisateurs.roleId))
        .orderBy(asc(utilisateurs.nom)),
    );
  }

  async creer(acteur: Acteur, dto: CreerUtilisateurDto) {
    this.exigerIdentifiant(dto);
    const { motDePasse, ...champs } = dto;
    const motDePasseHash = await this.motsDePasse.hacher(motDePasse);
    return this.bdd.pourEntreprise(acteur.tenantId, async (tx) => {
      const plan = await this.verrouillerEntreprise(tx);
      exigerDelegation(acteur, (await this.role(tx, dto.roleId)).permissions);
      await this.exigerPlaceDisponible(tx, plan);
      if (dto.remiseMax !== undefined) {
        await this.exigerPlafondRemise(tx, acteur, dto.remiseMax);
      }
      const [cree] = await tx
        .insert(utilisateurs)
        .values({ ...champs, motDePasseHash, tenantId: acteur.tenantId })
        .returning(VUE);
      await this.audit.consigner(tx, acteur, {
        action: 'creation',
        entite: 'utilisateur',
        entiteId: cree.id,
        apres: cree,
      });
      return cree;
    });
  }

  modifier(acteur: Acteur, id: string, dto: ModifierUtilisateurDto) {
    return this.bdd.pourEntreprise(acteur.tenantId, async (tx) => {
      const plan = await this.verrouillerEntreprise(tx);
      const { role, ...avant } = await this.trouver(tx, id);
      exigerDelegation(acteur, role.permissions);

      const cible = {
        nom: dto.nom ?? avant.nom,
        telephone:
          dto.telephone === undefined ? avant.telephone : dto.telephone,
        email: dto.email === undefined ? avant.email : dto.email,
        roleId: dto.roleId ?? avant.roleId,
        statut: dto.statut ?? avant.statut,
        remiseMax:
          dto.remiseMax === undefined ? avant.remiseMax : dto.remiseMax,
      };
      if (cible.remiseMax !== avant.remiseMax) {
        await this.exigerPlafondRemise(tx, acteur, cible.remiseMax);
      }
      this.exigerIdentifiant(cible);

      const nouveauRole =
        cible.roleId === avant.roleId
          ? role
          : await this.role(tx, cible.roleId);
      exigerDelegation(acteur, nouveauRole.permissions);

      const etaitProprietaire =
        role.code === CODE_PROPRIETAIRE && avant.statut === 'actif';
      const resteProprietaire =
        nouveauRole.code === CODE_PROPRIETAIRE && cible.statut === 'actif';
      if (
        etaitProprietaire &&
        !resteProprietaire &&
        (await this.compterProprietaires(tx)) === 1
      ) {
        throw new ConflictException(
          'L’entreprise doit garder au moins un propriétaire actif',
        );
      }
      if (avant.statut === 'desactive' && cible.statut === 'actif') {
        await this.exigerPlaceDisponible(tx, plan);
      }

      const [apres] = await tx
        .update(utilisateurs)
        .set(cible)
        .where(eq(utilisateurs.id, id))
        .returning(VUE);
      if (cible.statut === 'desactive') {
        await this.sessions.revoquerToutes(tx, id);
      }
      await this.audit.consigner(tx, acteur, {
        action: 'modification',
        entite: 'utilisateur',
        entiteId: id,
        avant,
        apres,
      });
      return apres;
    });
  }

  /** Pour un employé qui a oublié son mot de passe ; ferme toutes ses sessions. */
  async reinitialiserMotDePasse(acteur: Acteur, id: string, secret: string) {
    const motDePasseHash = await this.motsDePasse.hacher(secret);
    await this.bdd.pourEntreprise(acteur.tenantId, async (tx) => {
      const { role } = await this.trouver(tx, id);
      exigerDelegation(acteur, role.permissions);
      await tx
        .update(utilisateurs)
        .set({
          motDePasseHash,
          pinHash: null,
          ...SANS_ECHEC,
        })
        .where(eq(utilisateurs.id, id));
      await this.sessions.revoquerToutes(tx, id);
      await this.audit.consigner(tx, acteur, {
        action: 'reinitialisation_mot_de_passe',
        entite: 'utilisateur',
        entiteId: id,
      });
    });
  }

  /** Pour un employé qui a perdu son téléphone et ses codes de secours. */
  async retirer2fa(acteur: Acteur, id: string) {
    await this.bdd.pourEntreprise(acteur.tenantId, async (tx) => {
      const { role } = await this.trouver(tx, id);
      if (id === acteur.id) {
        throw new BadRequestException(
          'Désactivez votre propre double authentification depuis votre compte',
        );
      }
      exigerDelegation(acteur, role.permissions);
      await tx
        .update(utilisateurs)
        .set(SANS_2FA)
        .where(eq(utilisateurs.id, id));
      await this.audit.consigner(tx, acteur, {
        action: 'desactivation_2fa',
        entite: 'utilisateur',
        entiteId: id,
      });
    });
  }

  /**
   * Met en file les changements d'utilisateurs d'une même entreprise : deux
   * requêtes simultanées ne peuvent ni dépasser la limite du plan, ni retirer
   * les deux derniers propriétaires.
   */
  private async verrouillerEntreprise(tx: Tx): Promise<Plan> {
    const [{ plan }] = await tx
      .select({ plan: entreprises.plan })
      .from(entreprises)
      .for('update');
    return plan;
  }

  private async exigerPlaceDisponible(tx: Tx, plan: Plan) {
    const actifs = await tx.$count(
      utilisateurs,
      eq(utilisateurs.statut, 'actif'),
    );
    const limite = LIMITE_UTILISATEURS[plan];
    if (actifs >= limite) {
      throw new ConflictException(
        `Votre abonnement est limité à ${limite} utilisateurs actifs`,
      );
    }
  }

  /** Personne n'accorde, même à soi, un plafond plus haut que le sien. */
  private async exigerPlafondRemise(
    tx: Tx,
    acteur: Acteur,
    demande: number | null,
  ) {
    const [{ remiseMax }] = await tx
      .select({ remiseMax: utilisateurs.remiseMax })
      .from(utilisateurs)
      .where(eq(utilisateurs.id, acteur.id));
    if (remiseMax !== null && (demande === null || demande > remiseMax)) {
      throw new ForbiddenException('Cette remise dépasse votre propre plafond');
    }
  }

  private async compterProprietaires(tx: Tx) {
    const lignes = await tx
      .select({ id: utilisateurs.id })
      .from(utilisateurs)
      .innerJoin(roles, eq(roles.id, utilisateurs.roleId))
      .where(
        and(
          eq(roles.code, CODE_PROPRIETAIRE),
          eq(utilisateurs.statut, 'actif'),
        ),
      );
    return lignes.length;
  }

  private async role(tx: Tx, id: string) {
    // Verrou partagé : le rôle ne peut pas changer avant la fin de l'opération.
    const [role] = await tx
      .select({ code: roles.code, permissions: roles.permissions })
      .from(roles)
      .where(eq(roles.id, id))
      .for('share');
    if (!role) throw new BadRequestException('Rôle introuvable');
    return role;
  }

  private async trouver(tx: Tx, id: string) {
    const [utilisateur] = await tx
      .select({
        ...VUE,
        role: { code: roles.code, permissions: roles.permissions },
      })
      .from(utilisateurs)
      .innerJoin(roles, eq(roles.id, utilisateurs.roleId))
      .where(eq(utilisateurs.id, id))
      .for('update', { of: utilisateurs });
    if (!utilisateur) throw new NotFoundException('Utilisateur introuvable');
    return utilisateur;
  }

  private exigerIdentifiant(u: {
    telephone?: string | null;
    email?: string | null;
  }) {
    if (!u.telephone && !u.email) {
      throw new BadRequestException('Indiquez un téléphone ou un e-mail');
    }
  }
}
