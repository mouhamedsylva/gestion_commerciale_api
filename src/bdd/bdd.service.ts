import {
  Injectable,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { sql } from 'drizzle-orm';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import type { Environnement } from '../config/environnement';
import * as schema from './schema';

type Db = NodePgDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

@Injectable()
export class BddService implements OnModuleInit, OnApplicationShutdown {
  private readonly pool: Pool;
  private readonly db: Db;

  constructor(config: ConfigService<Environnement, true>) {
    this.pool = new Pool({
      connectionString: config.get('DATABASE_URL', { infer: true }),
    });
    // Une connexion inactive coupée ne doit pas arrêter le processus.
    this.pool.on('error', () => undefined);
    this.db = drizzle(this.pool, { schema });
  }

  /** Refuse de démarrer avec un compte qui contournerait l'isolation RLS. */
  async onModuleInit() {
    const { rows } = await this.pool.query<{ dangereux: boolean }>(
      `SELECT rolsuper OR rolbypassrls AS dangereux
       FROM pg_roles WHERE rolname = current_user`,
    );
    if (rows[0].dangereux) {
      throw new Error(
        'DATABASE_URL utilise un compte qui contourne l’isolation des entreprises',
      );
    }
  }

  async onApplicationShutdown() {
    await this.pool.end();
  }

  /**
   * Seul accès aux données métier : une transaction limitée à une entreprise.
   * `set_config(..., true)` expire avec la transaction, donc rien ne fuit
   * vers la requête suivante qui réutilise la connexion.
   */
  pourEntreprise<T>(tenantId: string, action: (tx: Tx) => Promise<T>) {
    return this.db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`,
      );
      return action(tx);
    });
  }

  /** Recherche inter-entreprises, réservée à la connexion. */
  async trouverCompte(identifiant: string) {
    const { rows } = await this.pool.query<{ id: string; tenant_id: string }>(
      'SELECT id, tenant_id FROM trouver_compte($1)',
      [identifiant],
    );
    return rows.length
      ? { id: rows[0].id, tenantId: rows[0].tenant_id }
      : undefined;
  }
}
