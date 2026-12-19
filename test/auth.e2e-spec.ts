import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as Pg } from 'pg';
import {
  client,
  connecter,
  Corps,
  demarrer,
  employe,
  inscrire,
  MOT_DE_PASSE,
  telephone,
} from './outils';

describe('Authentification', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await demarrer();
  });
  afterAll(() => app.close());

  const tenter = (identifiant: string, motDePasse: string) =>
    client(app).post('/auth/connexion', { identifiant, motDePasse });
  const rafraichir = (cookie: string) =>
    client(app).post('/auth/rafraichir').set('Cookie', cookie.split(';')[0]);

  it('inscrit une entreprise en essai, avec ses rôles et réglages', async () => {
    const { api, moi } = await inscrire(app, 'Boutique');
    expect(moi.role.code).toBe('proprietaire');
    expect((await api.get('/roles')).body).toHaveLength(5);
    const { body } = await api.get('/entreprise').expect(200);
    expect(body).toMatchObject({
      devise: 'XOF',
      logo: null,
      abonnement: { statut: 'essai', plan: 'business' },
    });
    const jours = (Date.parse(body.abonnement.finLe) - Date.now()) / 86_400_000;
    expect(jours).toBeGreaterThan(13.9);
    expect(jours).toBeLessThanOrEqual(14);
  });

  it('accepte e-mail ou téléphone, quelle que soit l’écriture', async () => {
    const numero = telephone();
    const email = `u${numero.slice(1)}@exemple.sn`;
    await client(app)
      .post('/auth/inscription', {
        entreprise: 'E',
        nom: 'N',
        telephone: numero,
        email,
        motDePasse: MOT_DE_PASSE,
      })
      .expect(201);
    await tenter(email.toUpperCase(), MOT_DE_PASSE).expect(200);
    await tenter(numero.slice(4), MOT_DE_PASSE).expect(200);
  });

  it('refuse un numéro déjà utilisé sans laisser d’entreprise orpheline', async () => {
    const { numero } = await inscrire(app);
    const nom = `Doublon ${numero}`;
    const res = await client(app)
      .post('/auth/inscription', {
        entreprise: nom,
        nom: 'N',
        telephone: numero,
        motDePasse: MOT_DE_PASSE,
      })
      .expect(409);
    expect(res.body.message).toMatch(/déjà utilisé/);
    const pg = new Pg({ connectionString: process.env.DATABASE_ADMIN_URL });
    await pg.connect();
    const { rowCount } = await pg.query(
      'SELECT 1 FROM entreprises WHERE nom = $1',
      [nom],
    );
    await pg.end();
    expect(rowCount).toBe(0);
  });

  it('refuse les champs inconnus et les mots de passe courts', async () => {
    await client(app)
      .post('/auth/inscription', {
        entreprise: 'E',
        nom: 'N',
        telephone: telephone(),
        motDePasse: 'court',
        plan: 'business',
      })
      .expect(400);
  });

  it('exige un jeton valide', async () => {
    await client(app).get('/auth/moi').expect(401);
    await client(app, 'a.b.c').get('/auth/moi').expect(401);
  });

  it('verrouille après 5 échecs, même simultanés', async () => {
    const { numero } = await inscrire(app);
    const statuts = (
      await Promise.all(
        Array.from({ length: 8 }, () => tenter(numero, 'mauvais-mdp')),
      )
    ).map((r) => r.status);
    expect(statuts.filter((s) => s === 401)).toHaveLength(5);
    expect(statuts.filter((s) => s === 429)).toHaveLength(3);
    await tenter(numero, MOT_DE_PASSE).expect(429);
  });

  it('renouvelle la session et coupe celle dont le jeton est faux', async () => {
    const { cookie, api } = await inscrire(app);
    const res = await rafraichir(cookie).expect(200);
    const nouveau = res.get('Set-Cookie')![0];
    expect(nouveau).toMatch(/HttpOnly/);
    expect(nouveau).not.toBe(cookie);

    // Double envoi immédiat (deux onglets) : refusé, session conservée.
    await rafraichir(cookie).expect(401);
    await api.get('/auth/moi').expect(200);

    const faux = cookie.split(';')[0].replace(/[^.]+$/, 'faux');
    await rafraichir(faux).expect(401);
    await api.get('/auth/moi').expect(401);
    await rafraichir(nouveau).expect(401);
  });

  it('déconnecte aussitôt, sur place ou à distance', async () => {
    const { api, numero } = await inscrire(app);
    const autre = await connecter(app, numero);
    const sessions = (await api.get('/auth/sessions')).body as Corps[];
    expect(sessions).toHaveLength(2);
    const distante = sessions.find((s) => !s.courante)!;
    await api.delete(`/auth/sessions/${distante.id}`).expect(204);
    await autre.get('/auth/moi').expect(401);
    await api.post('/auth/deconnexion').expect(204);
    await api.get('/auth/moi').expect(401);
  });

  it('changer de mot de passe ferme les autres sessions', async () => {
    const { api, numero } = await inscrire(app);
    const autre = await connecter(app, numero);
    const nouveauMotDePasse = 'nouveau-mdp-1';
    await api
      .put('/auth/moi/mot-de-passe', {
        motDePasseActuel: 'faux',
        nouveauMotDePasse,
      })
      .expect(400);
    await api
      .put('/auth/moi/mot-de-passe', {
        motDePasseActuel: MOT_DE_PASSE,
        nouveauMotDePasse,
      })
      .expect(204);
    await api.get('/auth/moi').expect(200);
    await autre.get('/auth/moi').expect(401);
    await tenter(numero, MOT_DE_PASSE).expect(401);
    await tenter(numero, nouveauMotDePasse).expect(200);
  });

  it('change de caissier par code PIN', async () => {
    const { api, role } = await inscrire(app);
    const vendeur = await employe(app, api, role('vendeur'));
    const sansPin = await employe(app, api, role('vendeur'));
    await vendeur.api
      .put('/auth/moi/pin', { motDePasseActuel: MOT_DE_PASSE, pin: '4321' })
      .expect(204);
    expect(
      ((await api.get('/auth/profils-pin')).body as Corps[]).map((p) => p.id),
    ).toEqual([vendeur.id]);

    const pin = (utilisateurId: string, code: string) =>
      api.post('/auth/pin', { utilisateurId, pin: code });
    await pin(vendeur.id, '0000').expect(401);
    await pin(sansPin.id, '0000').expect(401);
    const res = await pin(vendeur.id, '4321').expect(200);
    const moi = await client(app, res.body.jetonAcces).get('/auth/moi');
    expect(moi.body.id).toBe(vendeur.id);
    // L'ancienne session de l'appareil est fermée.
    await api.get('/auth/moi').expect(401);
  });
});
