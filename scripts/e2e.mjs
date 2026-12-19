// Lance les tests e2e sur un PostgreSQL temporaire, supprimé à la fin.
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrer } from './migrer.mjs';
import { creerPostgres } from './pg-embarque.mjs';

const portLibre = () =>
  new Promise((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

const racine = await mkdtemp(join(tmpdir(), 'gestion-e2e-'));
const port = await portLibre();
const bdd = creerPostgres({
  dossier: join(racine, 'db'),
  port,
  motDePasse: 'admin',
});

// En échec tant que jest n'a pas dit le contraire.
process.exitCode = 1;
try {
  bdd.initialiser();
  bdd.demarrer();
  await bdd.creerBase('gestion_test');
  const url = (compte) => `postgres://${compte}@localhost:${port}/gestion_test`;
  const env = {
    ...process.env,
    NODE_ENV: 'test',
    DATABASE_ADMIN_URL: url('postgres:admin'),
    DATABASE_URL: url('gestion_app:app'),
    JWT_SECRET: 'secret-de-test-uniquement-0123456789abcdef',
    CLE_CHIFFREMENT: Buffer.alloc(32, 7).toString('base64'),
    FRONT_URL: 'https://app.test',
    LIMITE_AUTH_PAR_MINUTE: '10000',
    LIMITE_PAR_MINUTE: '10000',
  };
  await migrer(env.DATABASE_ADMIN_URL, env.DATABASE_URL);
  const jest = fileURLToPath(
    new URL('../node_modules/jest/bin/jest.js', import.meta.url),
  );
  process.exitCode = await new Promise((resolve) => {
    spawn(
      process.execPath,
      [jest, '--config', './test/jest-e2e.json', ...process.argv.slice(2)],
      { env, stdio: 'inherit' },
    ).on('close', (code) => resolve(code ?? 1));
  });
} finally {
  if (bdd.estDemarre()) bdd.arreter();
  await rm(racine, {
    recursive: true,
    force: true,
    maxRetries: 10,
    retryDelay: 200,
  });
}
