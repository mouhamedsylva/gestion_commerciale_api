import type { NestExpressApplication } from '@nestjs/platform-express';
import {
  client,
  Corps,
  demarrer,
  employe,
  inscrire,
  MOT_DE_PASSE,
  telephone,
} from './outils';

describe('Utilisateurs, rôles et droits', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await demarrer();
  });
  afterAll(() => app.close());

  const nouveau = (roleId: string) => ({
    nom: 'N',
    telephone: telephone(),
    roleId,
    motDePasse: MOT_DE_PASSE,
  });

  it('le vendeur n’accède pas à l’administration', async () => {
    const { api, role } = await inscrire(app);
    const vendeur = await employe(app, api, role('vendeur'));
    await vendeur.api.get('/utilisateurs').expect(403);
    await vendeur.api.get('/roles').expect(403);
    await vendeur.api.get('/audit').expect(403);
    await vendeur.api.patch('/entreprise', { nom: 'X' }).expect(403);
    await vendeur.api.get('/entreprise').expect(200);
  });

  it('on ne peut pas accorder ni toucher plus que ses propres droits', async () => {
    const { api, role, moi } = await inscrire(app);
    const { body: rh } = await api
      .post('/roles', {
        nom: 'RH',
        permissions: [
          'utilisateurs:voir',
          'utilisateurs:creer',
          'utilisateurs:modifier',
          'roles:creer',
          'roles:modifier',
        ],
      })
      .expect(201);
    const agent = await employe(app, api, rh.id);

    await agent.api
      .post('/utilisateurs', nouveau(role('proprietaire')))
      .expect(403);
    await agent.api
      .patch(`/utilisateurs/${agent.id}`, { roleId: role('gerant') })
      .expect(403);
    await agent.api
      .put(`/utilisateurs/${moi.id}/mot-de-passe`, { motDePasse: 'piratage1' })
      .expect(403);
    await agent.api
      .patch(`/roles/${rh.id}`, { permissions: ['sensible:voir_benefices'] })
      .expect(403);
    await agent.api
      .post('/roles', { nom: 'X', permissions: ['audit:voir'] })
      .expect(403);
    await agent.api.post('/utilisateurs', nouveau(rh.id)).expect(201);
  });

  it('un changement de droits s’applique immédiatement', async () => {
    const { api, role } = await inscrire(app);
    const { body: r } = await api
      .post('/roles', { nom: 'Contrôle', permissions: ['audit:voir'] })
      .expect(201);
    const agent = await employe(app, api, r.id);
    await agent.api.get('/audit').expect(200);
    await api.patch(`/roles/${r.id}`, { permissions: [] }).expect(200);
    await agent.api.get('/audit').expect(403);

    await api.delete(`/roles/${r.id}`).expect(409);
    await api
      .patch(`/utilisateurs/${agent.id}`, { roleId: role('vendeur') })
      .expect(200);
    await api.delete(`/roles/${r.id}`).expect(204);
  });

  it('protège les rôles prédéfinis et refuse les permissions inconnues', async () => {
    const { api, role } = await inscrire(app);
    await api
      .patch(`/roles/${role('proprietaire')}`, { permissions: [] })
      .expect(400);
    await api.delete(`/roles/${role('vendeur')}`).expect(400);
    await api.post('/roles', { nom: 'X', permissions: ['*'] }).expect(400);
    await api.post('/roles', { nom: 'Gérant', permissions: [] }).expect(409);
  });

  it('désactiver un employé coupe son accès sans l’effacer', async () => {
    const { api, role } = await inscrire(app);
    const vendeur = await employe(app, api, role('vendeur'));
    const statut = (s: string) =>
      api.patch(`/utilisateurs/${vendeur.id}`, { statut: s }).expect(200);
    const connexion = () =>
      client(app).post('/auth/connexion', {
        identifiant: vendeur.numero,
        motDePasse: MOT_DE_PASSE,
      });
    await statut('desactive');
    await vendeur.api.get('/auth/moi').expect(401);
    await connexion().expect(401);
    expect((await api.get('/utilisateurs')).body).toHaveLength(2);
    await statut('actif');
    await connexion().expect(200);
  });

  it('garde toujours un propriétaire actif, même en cas de retraits simultanés', async () => {
    const { api, role, moi } = await inscrire(app);
    await api
      .patch(`/utilisateurs/${moi.id}`, { statut: 'desactive' })
      .expect(409);
    const second = await employe(app, api, role('proprietaire'));
    const statuts = (
      await Promise.all([
        api.patch(`/utilisateurs/${moi.id}`, { roleId: role('gerant') }),
        second.api.patch(`/utilisateurs/${second.id}`, {
          roleId: role('gerant'),
        }),
      ])
    ).map((r) => r.status);
    expect(statuts.sort()).toEqual([200, 409]);
  });

  it('respecte la limite du plan, même en créations simultanées', async () => {
    const { api, role } = await inscrire(app);
    const statuts = (
      await Promise.all(
        Array.from({ length: 12 }, () =>
          api.post('/utilisateurs', nouveau(role('vendeur'))),
        ),
      )
    ).map((r) => r.status);
    // Plan business : 10 utilisateurs, propriétaire compris.
    expect(statuts.filter((s) => s === 201)).toHaveLength(9);
    expect(statuts.filter((s) => s === 409)).toHaveLength(3);
  });

  it('exige un téléphone ou un e-mail', async () => {
    const { api, role } = await inscrire(app);
    const vendeur = await employe(app, api, role('vendeur'));
    await api
      .patch(`/utilisateurs/${vendeur.id}`, { telephone: null })
      .expect(400);
    await api.patch(`/utilisateurs/${vendeur.id}`, { nom: null }).expect(400);
  });

  it('modifie les paramètres un par un et garde les autres', async () => {
    const { api } = await inscrire(app);
    const { body } = await api
      .patch('/entreprise', {
        ninea: '123',
        parametres: { tvaActive: true, creditPlafondDefaut: 50000 },
      })
      .expect(200);
    expect(body.ninea).toBe('123');
    expect(body.parametres).toMatchObject({
      tvaActive: true,
      creditPlafondDefaut: 50000,
      creditDelaiJours: 30,
      prefixeFacture: 'FAC',
    });
    await api
      .patch('/entreprise', { parametres: { creditPlafondDefaut: 10.5 } })
      .expect(400);
    await api.patch('/entreprise', { plan: 'pro' }).expect(400);
  });

  it('trace les actions, avant et après, sans aucun secret', async () => {
    const { api, role, moi } = await inscrire(app);
    const vendeur = await employe(app, api, role('vendeur'));
    await api.patch(`/utilisateurs/${vendeur.id}`, { nom: 'Awa' }).expect(200);
    const { body } = await api
      .get('/audit?entite=utilisateur&action=modification')
      .expect(200);
    expect(body).toHaveLength(1);
    expect((body as Corps[])[0]).toMatchObject({
      entiteId: vendeur.id,
      utilisateur: { id: moi.id },
      avant: { nom: 'Employé' },
      apres: { nom: 'Awa' },
    });
    const tout = JSON.stringify((await api.get('/audit')).body);
    expect(tout).not.toMatch(/argon2|motDePasse|pinHash/i);
  });
});
