import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'node:crypto';
import { and, desc, eq, gt, isNull, ne } from 'drizzle-orm';
import type { Tx } from '../bdd/bdd.service';
import { BddService } from '../bdd/bdd.service';
import { entreprises, roles, sessions, utilisateurs } from '../bdd/schema';
import type { Acteur } from '../commun/acteur';
import { etatAbonnement } from '../entreprise/abonnement';
import { composerJeton, empreinte, lireJeton, nouveauSecret } from './jetons';

export const DUREE_SESSION_MS = 30 * 24 * 3600_000;
export const DUREE_ACCES_S = 15 * 60;
/** Deux onglets peuvent renouveler en même temps sans que ce soit un vol. */
const TOLERANCE_REUTILISATION_MS = 30_000;

export interface Contexte {
  ip: string | null;
  appareil: string | null;
}
export interface Jetons {
  acces: string;
  rafraichissement: string;
}
interface ContenuJeton {
  sub: string;
  tid: string;
  sid: string;
}

const enCours = () =>
  and(isNull(sessions.revoqueeLe), gt(sessions.expireLe, new Date()));

@Injectable()
export class SessionsService {
  constructor(
    private readonly bdd: BddService,
    private readonly jwt: JwtService,
  ) {}

  async ouvrir(
    tx: Tx,
    compte: { id: string; tenantId: string },
    contexte: Contexte,
  ): Promise<Jetons> {
    const id = randomUUID();
    const secret = nouveauSecret();
    await tx.insert(sessions).values({
      id,
      tenantId: compte.tenantId,
      utilisateurId: compte.id,
      jetonHash: empreinte(secret),
      expireLe: new Date(Date.now() + DUREE_SESSION_MS),
      adresseIp: contexte.ip,
      appareil: contexte.appareil?.slice(0, 300) ?? null,
    });
    return this.emettre(compte.id, compte.tenantId, id, secret);
  }

  async renouveler(jeton: string): Promise<Jetons> {
    const lu = lireJeton(jeton);
    if (!lu) throw this.expiree();
    const { tenantId, id, secret } = lu;
    const resultat = await this.bdd.pourEntreprise(tenantId, async (tx) => {
      const [s] = await tx
        .select()
        .from(sessions)
        .where(and(eq(sessions.id, id), enCours()))
        .for('update');
      if (!s) return null;

      const presente = empreinte(secret);
      if (presente !== s.jetonHash) {
        const doublonRecent =
          presente === s.jetonPrecedentHash &&
          Date.now() - s.renouveleeLe.getTime() < TOLERANCE_REUTILISATION_MS;
        // Un ancien jeton réutilisé signale un vol : la session est coupée.
        if (!doublonRecent) await this.revoquer(tx, s.id);
        return null;
      }
      const nouveau = nouveauSecret();
      await tx
        .update(sessions)
        .set({
          jetonHash: empreinte(nouveau),
          jetonPrecedentHash: s.jetonHash,
          renouveleeLe: new Date(),
          expireLe: new Date(Date.now() + DUREE_SESSION_MS),
        })
        .where(eq(sessions.id, s.id));
      return this.emettre(s.utilisateurId, tenantId, s.id, nouveau);
    });
    // Levée hors transaction, sinon la révocation serait annulée.
    if (!resultat) throw this.expiree();
    return resultat;
  }

  /** Relit session, statut et rôle à chaque requête : tout retrait est immédiat. */
  async authentifier(jeton: string, ip: string | null): Promise<Acteur> {
    let contenu: ContenuJeton;
    try {
      contenu = await this.jwt.verifyAsync<ContenuJeton>(jeton);
    } catch {
      throw this.expiree();
    }
    const [ligne] = await this.bdd.pourEntreprise(contenu.tid, (tx) =>
      tx
        .select({
          nom: utilisateurs.nom,
          role: { id: roles.id, code: roles.code, nom: roles.nom },
          permissions: roles.permissions,
          totpActiveLe: utilisateurs.totpActiveLe,
          entreprise: {
            plan: entreprises.plan,
            essaiFinLe: entreprises.essaiFinLe,
            abonnementFinLe: entreprises.abonnementFinLe,
          },
        })
        .from(sessions)
        .innerJoin(utilisateurs, eq(utilisateurs.id, sessions.utilisateurId))
        .innerJoin(roles, eq(roles.id, utilisateurs.roleId))
        .innerJoin(entreprises, eq(entreprises.id, sessions.tenantId))
        .where(
          and(
            eq(sessions.id, contenu.sid),
            eq(sessions.utilisateurId, contenu.sub),
            enCours(),
            eq(utilisateurs.statut, 'actif'),
          ),
        ),
    );
    if (!ligne) throw this.expiree();
    const { totpActiveLe, entreprise, ...identite } = ligne;
    return {
      ...identite,
      deuxFacteurs: totpActiveLe !== null,
      abonnement: etatAbonnement(entreprise),
      id: contenu.sub,
      tenantId: contenu.tid,
      sessionId: contenu.sid,
      ip,
    };
  }

  lister(acteur: Acteur) {
    return this.bdd.pourEntreprise(acteur.tenantId, async (tx) => {
      const lignes = await tx
        .select({
          id: sessions.id,
          appareil: sessions.appareil,
          adresseIp: sessions.adresseIp,
          creeLe: sessions.creeLe,
          renouveleeLe: sessions.renouveleeLe,
        })
        .from(sessions)
        .where(and(eq(sessions.utilisateurId, acteur.id), enCours()))
        .orderBy(desc(sessions.renouveleeLe));
      return lignes.map((s) => ({ ...s, courante: s.id === acteur.sessionId }));
    });
  }

  async revoquer(tx: Tx, id: string, utilisateurId?: string) {
    const { rowCount } = await tx
      .update(sessions)
      .set({ revoqueeLe: new Date() })
      .where(
        and(
          eq(sessions.id, id),
          isNull(sessions.revoqueeLe),
          utilisateurId ? eq(sessions.utilisateurId, utilisateurId) : undefined,
        ),
      );
    return rowCount === 1;
  }

  async revoquerToutes(tx: Tx, utilisateurId: string, sauf?: string) {
    await tx
      .update(sessions)
      .set({ revoqueeLe: new Date() })
      .where(
        and(
          eq(sessions.utilisateurId, utilisateurId),
          isNull(sessions.revoqueeLe),
          sauf ? ne(sessions.id, sauf) : undefined,
        ),
      );
  }

  private async emettre(
    sub: string,
    tid: string,
    sid: string,
    secret: string,
  ): Promise<Jetons> {
    return {
      acces: await this.jwt.signAsync({ sub, tid, sid }),
      rafraichissement: composerJeton(tid, sid, secret),
    };
  }

  private expiree() {
    return new UnauthorizedException('Session expirée, reconnectez-vous');
  }
}
