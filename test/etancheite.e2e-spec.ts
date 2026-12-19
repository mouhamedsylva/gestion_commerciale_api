import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as Pg } from 'pg';
import { Corps, demarrer, employe, inscrire, telephone } from './outils';

describe('Étanchéité entre entreprises', () => {
  let app: NestExpressApplication;
  let a: Awaited<ReturnType<typeof inscrire>>;
  let b: Awaited<ReturnType<typeof inscrire>>;
  let employeB: Awaited<ReturnType<typeof employe>>;

  beforeAll(async () => {
    app = await demarrer();
    a = await inscrire(app, 'A');
    b = await inscrire(app, 'B');
    employeB = await employe(app, b.api, b.role('vendeur'));
  });
  afterAll(() => app.close());

  it('les listes ne contiennent que les données de l’entreprise', async () => {
    const utilisateurs = (await a.api.get('/utilisateurs')).body as Corps[];
    expect(utilisateurs.map((u) => u.id)).toEqual([a.moi.id]);
    const audit = (await a.api.get('/audit')).body as Corps[];
    expect(audit.length).toBeGreaterThan(0);
    expect(audit.every((e) => e.utilisateur.id === a.moi.id)).toBe(true);
    expect((await a.api.get('/entreprise')).body.nom).toBe('A');
  });

  it('les identifiants d’une autre entreprise sont introuvables', async () => {
    await a.api
      .patch(`/utilisateurs/${employeB.id}`, { nom: 'Pirate' })
      .expect(404);
    await a.api
      .put(`/utilisateurs/${employeB.id}/mot-de-passe`, {
        motDePasse: 'piratage1',
      })
      .expect(404);
    await a.api
      .patch(`/roles/${b.role('vendeur')}`, { nom: 'Pirate' })
      .expect(404);
    await a.api.delete(`/roles/${b.role('vendeur')}`).expect(404);
    await a.api
      .post('/auth/pin', { utilisateurId: employeB.id, pin: '1234' })
      .expect(401);
    const [session] = (await b.api.get('/auth/sessions')).body as Corps[];
    await a.api.delete(`/auth/sessions/${session.id}`).expect(404);
  });

  it('un rôle d’une autre entreprise ne peut pas être attribué', async () => {
    await a.api
      .post('/utilisateurs', {
        nom: 'X',
        telephone: telephone(),
        roleId: b.role('vendeur'),
        motDePasse: 'motdepasse1',
      })
      .expect(400);
  });

  describe('au niveau de PostgreSQL', () => {
    let pg: Pg;
    beforeAll(async () => {
      pg = new Pg({ connectionString: process.env.DATABASE_URL });
      await pg.connect();
    });
    afterAll(() => pg.end());

    it('toute table de l’application est protégée par la RLS', async () => {
      const { rows } = await pg.query<{ relname: string }>(
        `SELECT c.relname FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
           AND (NOT c.relrowsecurity OR NOT EXISTS
             (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid))`,
      );
      expect(rows).toEqual([]);
    });

    it('sans entreprise définie, aucune ligne n’est visible', async () => {
      for (const table of ['entreprises', 'utilisateurs', 'journal_audit']) {
        const { rowCount } = await pg.query(`SELECT 1 FROM ${table}`);
        expect(rowCount).toBe(0);
      }
    });

    it('écrire chez une autre entreprise est refusé', async () => {
      await pg.query('BEGIN');
      await pg.query(`SELECT set_config('app.tenant_id', $1, true)`, [
        a.moi.entrepriseId,
      ]);
      await expect(
        pg.query(`INSERT INTO roles (tenant_id, nom) VALUES ($1, 'Pirate')`, [
          b.moi.entrepriseId,
        ]),
      ).rejects.toThrow(/row-level security/);
      await pg.query('ROLLBACK');
    });

    it.each([
      'UPDATE journal_audit SET action = $$x$$',
      'DELETE FROM journal_audit',
    ])('le journal d’audit est inaltérable : %s', async (requete) => {
      await expect(pg.query(requete)).rejects.toThrow(/permission denied/);
    });
  });
});
