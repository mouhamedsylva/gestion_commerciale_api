// PostgreSQL fourni par npm, piloté par pg_ctl : sous Windows, lui seul sait
// démarrer le serveur depuis un terminal administrateur.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import pg from 'pg';

const systeme = process.platform === 'win32' ? 'windows' : process.platform;
const { initdb, pg_ctl } = await import(
  `@embedded-postgres/${systeme}-${process.arch}`
);

export function creerPostgres({ dossier, port, motDePasse }) {
  const journal = `${dossier}.log`;
  const url = (base) =>
    `postgres://postgres:${encodeURIComponent(motDePasse)}@localhost:${port}/${base}`;

  return {
    initialiser() {
      if (existsSync(`${dossier}/PG_VERSION`)) return;
      const secret = `${dossier}.pw`;
      writeFileSync(secret, motDePasse, { mode: 0o600 });
      try {
        const r = spawnSync(
          initdb,
          [
            `--pgdata=${dossier}`,
            '--username=postgres',
            `--pwfile=${secret}`,
            '--auth=scram-sha-256',
            // Sans ceci, Windows initialise la base en WIN1252.
            '--encoding=UTF8',
            '--locale=C',
          ],
          { encoding: 'utf8' },
        );
        if (r.status !== 0) throw new Error(`initdb a échoué\n${r.stderr}`);
      } finally {
        rmSync(secret, { force: true });
      }
    },
    estDemarre() {
      return spawnSync(pg_ctl, ['status', '-D', dossier]).status === 0;
    },
    demarrer() {
      // `ignore` : le serveur garderait sinon les flux ouverts après pg_ctl.
      const r = spawnSync(
        pg_ctl,
        ['start', '-w', '-D', dossier, '-l', journal, '-o', `-p ${port}`],
        { stdio: 'ignore' },
      );
      if (r.status !== 0) {
        const detail = existsSync(journal) ? readFileSync(journal, 'utf8') : '';
        throw new Error(`PostgreSQL n’a pas démarré\n${detail.slice(-3000)}`);
      }
    },
    arreter() {
      const r = spawnSync(pg_ctl, ['stop', '-w', '-m', 'fast', '-D', dossier], {
        stdio: 'ignore',
      });
      if (r.status !== 0) throw new Error('PostgreSQL ne s’est pas arrêté');
    },
    async creerBase(nom) {
      const client = new pg.Client({ connectionString: url('postgres') });
      await client.connect();
      try {
        const { rowCount } = await client.query(
          'SELECT 1 FROM pg_database WHERE datname = $1',
          [nom],
        );
        if (!rowCount) {
          await client.query(`CREATE DATABASE ${client.escapeIdentifier(nom)}`);
        }
      } finally {
        await client.end();
      }
    },
  };
}
