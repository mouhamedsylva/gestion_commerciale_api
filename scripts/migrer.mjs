// Crée le rôle applicatif puis applique les migrations avec le compte administrateur.
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';

const ROLE = 'gestion_app';

export async function migrer(urlAdmin, urlApp) {
  if (!urlAdmin || !urlApp) {
    throw new Error('DATABASE_ADMIN_URL et DATABASE_URL sont obligatoires');
  }
  const app = new URL(urlApp);
  if (app.username !== ROLE) {
    throw new Error(`DATABASE_URL doit utiliser le rôle ${ROLE}`);
  }
  const client = new pg.Client({ connectionString: urlAdmin });
  await client.connect();
  try {
    const { rowCount } = await client.query(
      'SELECT 1 FROM pg_roles WHERE rolname = $1',
      [ROLE],
    );
    const motDePasse = client.escapeLiteral(decodeURIComponent(app.password));
    await client.query(
      `${rowCount ? 'ALTER' : 'CREATE'} ROLE ${ROLE} LOGIN PASSWORD ${motDePasse}`,
    );
    await migrate(drizzle(client), {
      migrationsFolder: fileURLToPath(new URL('../drizzle', import.meta.url)),
    });
  } finally {
    await client.end();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await migrer(process.env.DATABASE_ADMIN_URL, process.env.DATABASE_URL);
  console.log('Migrations appliquées.');
}
