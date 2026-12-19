// Prolonge un abonnement payé hors plateforme, en attendant le back-office (lot 6).
// Usage : npm run abonnement -- <téléphone ou e-mail> <essentiel|pro|business> <mois>
import pg from 'pg';

const [saisi = '', plan, brut] = process.argv.slice(2);
// Mêmes écritures qu'à la connexion : voir src/commun/validation.ts.
const identifiant = saisi.includes('@')
  ? saisi.trim().toLowerCase()
  : saisi
      .replace(/[\s.\-()]/g, '')
      .replace(/^00/, '+')
      .replace(/^(?:221)?([37]\d{8})$/, '+221$1');
const mois = Number(brut);
if (
  !identifiant ||
  !['essentiel', 'pro', 'business'].includes(plan) ||
  !Number.isInteger(mois) ||
  mois < 1 ||
  mois > 36
) {
  console.error(
    'Usage : npm run abonnement -- <téléphone ou e-mail> <essentiel|pro|business> <mois (1 à 36)>',
  );
  process.exit(1);
}

const client = new pg.Client({
  connectionString: process.env.DATABASE_ADMIN_URL,
});
await client.connect();
try {
  await client.query('BEGIN');
  // Un paiement en avance s'ajoute à la période en cours, essai compris.
  const { rows } = await client.query(
    `UPDATE entreprises SET plan = $2, abonnement_fin_le =
       greatest(now(), coalesce(abonnement_fin_le, essai_fin_le)) + make_interval(months => $3)
     WHERE id = (SELECT tenant_id FROM trouver_compte($1))
     RETURNING id, nom, abonnement_fin_le`,
    [identifiant, plan, mois],
  );
  if (!rows.length) throw new Error(`Aucun compte pour ${identifiant}`);
  const [e] = rows;
  await client.query(
    `INSERT INTO journal_audit (tenant_id, action, entite, entite_id, apres)
     VALUES ($1, 'abonnement_prolonge', 'entreprise', $1, $2)`,
    [e.id, { plan, mois, finLe: e.abonnement_fin_le }],
  );
  await client.query('COMMIT');
  console.log(
    `${e.nom} : plan ${plan} jusqu’au ${e.abonnement_fin_le.toLocaleDateString('fr-FR')}`,
  );
} finally {
  await client.end();
}
