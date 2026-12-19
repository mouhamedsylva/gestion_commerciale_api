import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'node:crypto';
import { eq } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service';
import type { Tx } from '../bdd/bdd.service';
import { BddService } from '../bdd/bdd.service';
import { utilisateurs } from '../bdd/schema';
import type { Acteur } from '../commun/acteur';
import type { Environnement } from '../config/environnement';
import { MotsDePasseService, SANS_ECHEC } from './mots-de-passe.service';
import { base32, uriTotp, verifierTotp } from './totp';

type Utilisateur = typeof utilisateurs.$inferSelect;

const NB_CODES_SECOURS = 10;

/** État d'un compte sans double authentification. */
export const SANS_2FA = {
  totpSecret: null,
  totpActiveLe: null,
  totpDernierPas: null,
  codesSecours: [],
};

const empreinte = (code: string) =>
  createHash('sha256')
    .update(code.replace(/[\s-]/g, '').toUpperCase())
    .digest('hex');

@Injectable()
export class DeuxFacteursService {
  private readonly cle: Buffer;

  constructor(
    private readonly bdd: BddService,
    private readonly audit: AuditService,
    private readonly motsDePasse: MotsDePasseService,
    config: ConfigService<Environnement, true>,
  ) {
    this.cle = config.get('CLE_CHIFFREMENT', { infer: true });
  }

  /** Prépare un secret ; rien n'est exigé à la connexion avant `activer`. */
  async preparer(acteur: Acteur, motDePasse: string) {
    await this.motsDePasse.exiger(acteur, motDePasse);
    const secret = randomBytes(20);
    return this.bdd.pourEntreprise(acteur.tenantId, async (tx) => {
      const u = await this.verrouiller(tx, acteur.id);
      this.refuserSiActive(u);
      await tx
        .update(utilisateurs)
        .set({ ...SANS_2FA, totpSecret: this.chiffrer(secret, u.id) })
        .where(eq(utilisateurs.id, u.id));
      return {
        secret: base32(secret),
        uri: uriTotp(secret, u.email ?? u.telephone ?? u.nom),
      };
    });
  }

  activer(acteur: Acteur, code: string) {
    return this.bdd.pourEntreprise(acteur.tenantId, async (tx) => {
      const u = await this.verrouiller(tx, acteur.id);
      this.refuserSiActive(u);
      const pas =
        u.totpSecret &&
        verifierTotp(this.dechiffrer(u.totpSecret, u.id), code, null);
      if (!pas) throw new BadRequestException('Code incorrect');
      const codesSecours = Array.from({ length: NB_CODES_SECOURS }, () =>
        base32(randomBytes(10)).replace(/(.{4})(?=.)/g, '$1-'),
      );
      await tx
        .update(utilisateurs)
        .set({
          totpActiveLe: new Date(),
          totpDernierPas: pas,
          codesSecours: codesSecours.map(empreinte),
        })
        .where(eq(utilisateurs.id, u.id));
      await this.consigner(tx, acteur, 'activation_2fa');
      return { codesSecours };
    });
  }

  async desactiver(acteur: Acteur, motDePasse: string, code: string) {
    const valide =
      (await this.motsDePasse.verifier(acteur, 'motDePasseHash', motDePasse)) &&
      (await this.bdd.pourEntreprise(acteur.tenantId, async (tx) => {
        const u = await this.verrouiller(tx, acteur.id);
        if (!u.totpActiveLe || !(await this.consommer(tx, u, code))) {
          return false;
        }
        await tx
          .update(utilisateurs)
          .set({ ...SANS_2FA, ...SANS_ECHEC })
          .where(eq(utilisateurs.id, u.id));
        await this.consigner(tx, acteur, 'desactivation_2fa');
        return true;
      }));
    if (!valide) {
      throw new BadRequestException('Mot de passe ou code incorrect');
    }
  }

  /**
   * Accepte un code de l'application ou un code de secours, une seule fois.
   * `u` doit avoir été lu avec un verrou dans la même transaction.
   */
  async consommer(tx: Tx, u: Utilisateur, code: string): Promise<boolean> {
    if (!u.totpSecret) return false;
    const pas = verifierTotp(
      this.dechiffrer(u.totpSecret, u.id),
      code.replace(/\s/g, ''),
      u.totpDernierPas,
    );
    const secours = empreinte(code);
    if (pas === null && !u.codesSecours.includes(secours)) return false;
    await tx
      .update(utilisateurs)
      .set(
        pas === null
          ? { codesSecours: u.codesSecours.filter((c) => c !== secours) }
          : { totpDernierPas: pas },
      )
      .where(eq(utilisateurs.id, u.id));
    return true;
  }

  private refuserSiActive(u: Utilisateur) {
    if (u.totpActiveLe) {
      throw new ConflictException(
        'La double authentification est déjà activée',
      );
    }
  }

  private async verrouiller(tx: Tx, id: string) {
    const [u] = await tx
      .select()
      .from(utilisateurs)
      .where(eq(utilisateurs.id, id))
      .for('update');
    return u;
  }

  private consigner(tx: Tx, acteur: Acteur, action: string) {
    return this.audit.consigner(tx, acteur, {
      action,
      entite: 'utilisateur',
      entiteId: acteur.id,
    });
  }

  /** AES-256-GCM, lié à l'utilisateur : le secret est inutilisable ailleurs. */
  private chiffrer(clair: Buffer, utilisateurId: string) {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', this.cle, iv);
    c.setAAD(Buffer.from(utilisateurId));
    const corps = Buffer.concat([c.update(clair), c.final()]);
    return Buffer.concat([iv, c.getAuthTag(), corps]).toString('base64');
  }

  private dechiffrer(chiffre: string, utilisateurId: string) {
    const o = Buffer.from(chiffre, 'base64');
    const d = createDecipheriv('aes-256-gcm', this.cle, o.subarray(0, 12));
    d.setAAD(Buffer.from(utilisateurId));
    d.setAuthTag(o.subarray(12, 28));
    return Buffer.concat([d.update(o.subarray(28)), d.final()]);
  }
}
