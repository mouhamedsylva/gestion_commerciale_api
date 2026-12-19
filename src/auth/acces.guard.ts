import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Acces } from '../commun/acces';
import { ACCES, MEME_EN_LECTURE_SEULE } from '../commun/acces';
import type { RequeteAuthentifiee } from '../commun/acteur';
import { couvre } from '../permissions/catalogue';
import { SessionsService } from './sessions.service';

/**
 * Appliqué à toutes les routes. Une route sans @Public, @Connecte ou
 * @Permissions est refusée : un oubli bloque l'accès au lieu de l'ouvrir.
 */
@Injectable()
export class AccesGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionsService,
  ) {}

  async canActivate(ctx: ExecutionContext) {
    const cibles = [ctx.getHandler(), ctx.getClass()];
    const acces = this.reflector.getAllAndOverride<Acces | undefined>(
      ACCES,
      cibles,
    );
    if (acces === 'public') return true;

    const req = ctx.switchToHttp().getRequest<RequeteAuthentifiee>();
    const [type, jeton] = req.get('authorization')?.split(' ') ?? [];
    if (type?.toLowerCase() !== 'bearer' || !jeton) {
      throw new UnauthorizedException('Connexion requise');
    }
    req.acteur = await this.sessions.authentifier(jeton, req.ip ?? null);

    if (
      acces !== 'connecte' &&
      (!acces?.length || !couvre(req.acteur.permissions, acces))
    ) {
      throw new ForbiddenException('Vous n’avez pas accès à cette action');
    }
    if (
      req.acteur.abonnement.statut === 'lecture_seule' &&
      !['GET', 'HEAD'].includes(req.method) &&
      !this.reflector.getAllAndOverride<boolean>(MEME_EN_LECTURE_SEULE, cibles)
    ) {
      throw new HttpException(
        {
          statusCode: HttpStatus.PAYMENT_REQUIRED,
          code: 'ABONNEMENT_EXPIRE',
          message:
            'Abonnement expiré : vos données restent consultables. Renouvelez-le pour continuer.',
        },
        HttpStatus.PAYMENT_REQUIRED,
      );
    }
    return true;
  }
}
