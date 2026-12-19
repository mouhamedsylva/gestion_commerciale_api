import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { hash, verify } from '@node-rs/argon2';
import { eq, sql } from 'drizzle-orm';
import type { Tx } from '../bdd/bdd.service';
import { BddService } from '../bdd/bdd.service';
import { utilisateurs } from '../bdd/schema';

const MAX_ECHECS = 5;
const VERROUILLAGE_MS = 15 * 60_000;

/** Champs à remettre à zéro une fois l'authentification complète. */
export const SANS_ECHEC = { echecsConnexion: 0, verrouilleJusqua: null };

interface Compte {
  id: string;
  tenantId: string;
}

@Injectable()
export class MotsDePasseService {
  private readonly leurre = hash('leurre');

  constructor(private readonly bdd: BddService) {}

  hacher(secret: string) {
    return hash(secret);
  }

  /** Même durée qu'une vraie vérification, pour ne pas révéler les comptes. */
  async verifierLeurre(secret: string) {
    await verify(await this.leurre, secret);
  }

  /**
   * Vérifie un mot de passe ou un PIN. La tentative est comptée AVANT la
   * vérification, pour que des essais simultanés ne dépassent pas la limite.
   * En cas de succès, l'appelant enregistre SANS_ECHEC quand tous les
   * facteurs sont validés : le second facteur est ainsi protégé lui aussi.
   */
  async verifier(
    compte: Compte,
    champ: 'motDePasseHash' | 'pinHash',
    secret: string,
  ): Promise<boolean> {
    const attendu = await this.bdd.pourEntreprise(
      compte.tenantId,
      async (tx) => {
        const [u] = await tx
          .select()
          .from(utilisateurs)
          .where(eq(utilisateurs.id, compte.id))
          .for('update');
        if (!u) return null;
        const maintenant = Date.now();
        if (u.verrouilleJusqua && u.verrouilleJusqua.getTime() > maintenant) {
          throw new HttpException(
            'Trop de tentatives. Réessayez dans quelques minutes.',
            HttpStatus.TOO_MANY_REQUESTS,
          );
        }
        // Un verrou expiré redonne un quota complet.
        const echecs = (u.verrouilleJusqua ? 0 : u.echecsConnexion) + 1;
        await tx
          .update(utilisateurs)
          .set({
            echecsConnexion: echecs,
            verrouilleJusqua:
              echecs >= MAX_ECHECS
                ? new Date(maintenant + VERROUILLAGE_MS)
                : null,
          })
          .where(eq(utilisateurs.id, u.id));
        return u[champ];
      },
    );
    if (!attendu) {
      await this.verifierLeurre(secret);
      return false;
    }
    return verify(attendu, secret);
  }

  /** Rend la tentative en cours, sans effacer les échecs précédents. */
  async restituerTentative(tx: Tx, id: string) {
    await tx
      .update(utilisateurs)
      .set({
        echecsConnexion: sql`greatest(${utilisateurs.echecsConnexion} - 1, 0)`,
        verrouilleJusqua: sql`CASE WHEN ${utilisateurs.echecsConnexion} > ${MAX_ECHECS}
          THEN ${utilisateurs.verrouilleJusqua} END`,
      })
      .where(eq(utilisateurs.id, id));
  }

  /** Confirme l'identité d'un utilisateur déjà connecté. */
  async exiger(compte: Compte, secret: string) {
    // 400 et non 401 : la session reste valable.
    if (!(await this.verifier(compte, 'motDePasseHash', secret))) {
      throw new BadRequestException('Mot de passe actuel incorrect');
    }
    await this.bdd.pourEntreprise(compte.tenantId, (tx) =>
      tx
        .update(utilisateurs)
        .set(SANS_ECHEC)
        .where(eq(utilisateurs.id, compte.id)),
    );
  }
}
