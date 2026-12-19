import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import type { Abonnement } from '../entreprise/abonnement';

/** Utilisateur authentifié à l'origine de la requête. */
export interface Acteur {
  id: string;
  tenantId: string;
  sessionId: string;
  nom: string;
  role: { id: string; code: string | null; nom: string };
  permissions: string[];
  deuxFacteurs: boolean;
  abonnement: Abonnement;
  ip: string | null;
}

export type RequeteAuthentifiee = Request & { acteur?: Acteur };

export const ActeurCourant = createParamDecorator(
  (_: unknown, ctx: ExecutionContext) =>
    ctx.switchToHttp().getRequest<RequeteAuthentifiee>().acteur,
);
