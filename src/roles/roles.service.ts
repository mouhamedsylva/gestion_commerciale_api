import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { asc, eq } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service';
import type { Tx } from '../bdd/bdd.service';
import { BddService } from '../bdd/bdd.service';
import { roles, utilisateurs } from '../bdd/schema';
import type { Acteur } from '../commun/acteur';
import { CODE_PROPRIETAIRE, couvre } from '../permissions/catalogue';
import type { CreerRoleDto, ModifierRoleDto } from './roles.dto';

const VUE = {
  id: roles.id,
  code: roles.code,
  nom: roles.nom,
  permissions: roles.permissions,
};

/** Personne ne peut donner, ni modifier chez autrui, un droit qu'il n'a pas. */
export function exigerDelegation(acteur: Acteur, permissions: string[]) {
  if (!couvre(acteur.permissions, permissions)) {
    throw new ForbiddenException('Ce rôle dépasse vos propres droits');
  }
}

@Injectable()
export class RolesService {
  constructor(
    private readonly bdd: BddService,
    private readonly audit: AuditService,
  ) {}

  lister(acteur: Acteur) {
    return this.bdd.pourEntreprise(acteur.tenantId, (tx) =>
      tx.select(VUE).from(roles).orderBy(asc(roles.nom)),
    );
  }

  creer(acteur: Acteur, dto: CreerRoleDto) {
    exigerDelegation(acteur, dto.permissions);
    return this.bdd.pourEntreprise(acteur.tenantId, async (tx) => {
      const [role] = await tx
        .insert(roles)
        .values({
          tenantId: acteur.tenantId,
          nom: dto.nom,
          permissions: dto.permissions,
        })
        .returning(VUE);
      await this.audit.consigner(tx, acteur, {
        action: 'creation',
        entite: 'role',
        entiteId: role.id,
        apres: role,
      });
      return role;
    });
  }

  modifier(acteur: Acteur, id: string, dto: ModifierRoleDto) {
    return this.bdd.pourEntreprise(acteur.tenantId, async (tx) => {
      const avant = await this.verrouiller(tx, id);
      if (avant.code === CODE_PROPRIETAIRE) {
        throw new BadRequestException(
          'Le rôle Propriétaire ne peut pas être modifié',
        );
      }
      exigerDelegation(acteur, avant.permissions);
      exigerDelegation(acteur, dto.permissions ?? []);
      const { nom = avant.nom, permissions = avant.permissions } = dto;
      const [apres] = await tx
        .update(roles)
        .set({ nom, permissions })
        .where(eq(roles.id, id))
        .returning(VUE);
      await this.audit.consigner(tx, acteur, {
        action: 'modification',
        entite: 'role',
        entiteId: id,
        avant,
        apres,
      });
      return apres;
    });
  }

  supprimer(acteur: Acteur, id: string) {
    return this.bdd.pourEntreprise(acteur.tenantId, async (tx) => {
      const avant = await this.verrouiller(tx, id);
      if (avant.code) {
        throw new BadRequestException(
          'Un rôle prédéfini ne peut pas être supprimé',
        );
      }
      exigerDelegation(acteur, avant.permissions);
      if (await tx.$count(utilisateurs, eq(utilisateurs.roleId, id))) {
        throw new ConflictException(
          'Ce rôle est encore attribué à des utilisateurs',
        );
      }
      await tx.delete(roles).where(eq(roles.id, id));
      await this.audit.consigner(tx, acteur, {
        action: 'suppression',
        entite: 'role',
        entiteId: id,
        avant,
      });
    });
  }

  private async verrouiller(tx: Tx, id: string) {
    const [role] = await tx
      .select(VUE)
      .from(roles)
      .where(eq(roles.id, id))
      .for('update');
    if (!role) throw new NotFoundException('Rôle introuvable');
    return role;
  }
}
