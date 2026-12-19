// PostgreSQL de développement, sans Docker. Données conservées dans .pgdata/.
// Usage : npm run bdd (démarre et migre), npm run bdd:arreter
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { migrer } from './migrer.mjs';
import { creerPostgres } from './pg-embarque.mjs';

const { DATABASE_ADMIN_URL, DATABASE_URL } = process.env;
if (!DATABASE_ADMIN_URL) throw new Error('DATABASE_ADMIN_URL manque dans .env');
const admin = new URL(DATABASE_ADMIN_URL);
const racine = fileURLToPath(new URL('../.pgdata', import.meta.url));
mkdirSync(racine, { recursive: true });
const bdd = creerPostgres({
  dossier: `${racine}/db`,
  port: Number(admin.port),
  motDePasse: decodeURIComponent(admin.password),
});

if (process.argv[2] === 'arreter') {
  if (bdd.estDemarre()) bdd.arreter();
  console.log('PostgreSQL arrêté.');
} else {
  bdd.initialiser();
  if (!bdd.estDemarre()) bdd.demarrer();
  await bdd.creerBase(admin.pathname.slice(1));
  await migrer(DATABASE_ADMIN_URL, DATABASE_URL);
  console.log(`PostgreSQL prêt et à jour sur le port ${admin.port}.`);
}
