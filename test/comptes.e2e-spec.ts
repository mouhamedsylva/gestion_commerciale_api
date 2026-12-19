import type { NestExpressApplication } from '@nestjs/platform-express';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Client as Pg } from 'pg';
import request from 'supertest';
import { codeTotp, pasCourant } from '../src/auth/totp';
import type { Message } from '../src/messagerie/messagerie.module';
import {
  client,
  connecter,
  demarrer,
  employe,
  inscrire,
  MOT_DE_PASSE,
} from './outils';

const executer = promisify(execFile);

describe('Récupération, 2FA, logo et abonnement', () => {
  const messages: Message[] = [];
  let app: NestExpressApplication;
  let pg: Pg;

  beforeAll(async () => {
    app = await demarrer(messages);
    pg = new Pg({ connectionString: process.env.DATABASE_ADMIN_URL });
    await pg.connect();
  });
  afterAll(async () => {
    await pg.end();
    await app.close();
  });

  const tenter = (identifiant: string, motDePasse: string, code?: string) =>
    client(app).post('/auth/connexion', { identifiant, motDePasse, code });

  /** Attend une condition produite par un traitement en arrière-plan. */
  async function attendre<T>(
    lire: () => Promise<T> | T,
  ): Promise<NonNullable<T>> {
    const fin = Date.now() + 4000;
    while (Date.now() < fin) {
      const valeur = await lire();
      if (valeur) return valeur;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error('Délai dépassé');
  }

  describe('mot de passe oublié', () => {
    const oublie = (identifiant: string) =>
      client(app).post('/auth/mot-de-passe/oublie', { identifiant });
    const reinitialiser = (jeton: string, motDePasse = 'nouveau-mdp-1') =>
      client(app).post('/auth/mot-de-passe/reinitialiser', {
        jeton,
        motDePasse,
      });
    const recus = (email: string) => messages.filter((m) => m.a === email);
    const jetonDe = (m: Message) => /reinitialiser#(\S+)/.exec(m.texte)![1];

    async function proprietaireAvecEmail() {
      const p = await inscrire(app);
      const email = `p${p.numero.slice(1)}@exemple.sn`;
      await p.api.patch(`/utilisateurs/${p.moi.id}`, { email }).expect(200);
      return { ...p, email };
    }

    it('le lien fonctionne une fois et ferme les sessions', async () => {
      const p = await proprietaireAvecEmail();
      await oublie(p.numero).expect(202);
      const message = await attendre(() => recus(p.email)[0]);
      const jeton = jetonDe(message);
      await reinitialiser(`${jeton}x`).expect(400);
      await reinitialiser('n-importe-quoi').expect(400);
      await reinitialiser(jeton).expect(204);
      await p.api.get('/auth/moi').expect(401);
      await tenter(p.numero, MOT_DE_PASSE).expect(401);
      await tenter(p.numero, 'nouveau-mdp-1').expect(200);
      await reinitialiser(jeton).expect(400);
    });

    it('un lien expiré est refusé', async () => {
      const p = await proprietaireAvecEmail();
      await oublie(p.email).expect(202);
      const message = await attendre(() => recus(p.email)[0]);
      await pg.query(
        'UPDATE reinitialisations SET expire_le = now() WHERE tenant_id = $1',
        [p.moi.entrepriseId],
      );
      await reinitialiser(jetonDe(message)).expect(400);
    });

    it('répond pareil pour un compte inconnu ou sans e-mail', async () => {
      const p = await proprietaireAvecEmail();
      const connu = await oublie(p.numero).expect(202);
      const inconnu = await oublie('770000001').expect(202);
      const sansEmail = await oublie((await inscrire(app)).numero).expect(202);
      expect(inconnu.body).toEqual(connu.body);
      expect(sansEmail.body).toEqual(connu.body);
    });

    it('envoie au plus 3 liens par heure', async () => {
      const p = await proprietaireAvecEmail();
      const temoin = await proprietaireAvecEmail();
      for (let i = 1; i <= 3; i++) {
        await oublie(p.numero).expect(202);
        await attendre(() => recus(p.email).length === i);
      }
      await oublie(p.numero).expect(202);
      await oublie(temoin.numero).expect(202);
      await attendre(() => recus(temoin.email)[0]);
      expect(recus(p.email)).toHaveLength(3);
    });
  });

  describe('double authentification', () => {
    const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    const decoder = (b32: string) => {
      const bits = [...b32]
        .map((c) => ALPHABET.indexOf(c).toString(2).padStart(5, '0'))
        .join('');
      return Buffer.from(bits.match(/.{8}/g)!.map((o) => parseInt(o, 2)));
    };

    async function activer(compte: Awaited<ReturnType<typeof connecter>>) {
      const { body } = await compte
        .post('/auth/moi/2fa', { motDePasseActuel: MOT_DE_PASSE })
        .expect(200);
      expect(body.uri).toContain(`secret=${body.secret}`);
      const secret = decoder(body.secret);
      const pas = pasCourant();
      await compte
        .post('/auth/moi/2fa/activer', { code: 'abcdef' })
        .expect(400);
      const res = await compte
        .post('/auth/moi/2fa/activer', { code: codeTotp(secret, pas) })
        .expect(200);
      return { secret, pas, codes: res.body.codesSecours as string[] };
    }

    it('exige un code, utilisable une seule fois', async () => {
      const { api, numero } = await inscrire(app);
      // Préparée mais non activée : la connexion ne change pas.
      await api
        .post('/auth/moi/2fa', { motDePasseActuel: MOT_DE_PASSE })
        .expect(200);
      await tenter(numero, MOT_DE_PASSE).expect(200);

      const { secret, pas, codes } = await activer(api);
      expect(codes).toHaveLength(10);
      expect((await api.get('/auth/moi')).body.deuxFacteurs).toBe(true);
      await api
        .post('/auth/moi/2fa', { motDePasseActuel: MOT_DE_PASSE })
        .expect(409);

      const sansCode = await tenter(numero, MOT_DE_PASSE).expect(401);
      expect(sansCode.body.code).toBe('CODE_2FA_REQUIS');
      // Un mauvais mot de passe ne révèle pas que la 2FA est active.
      const faux = await tenter(numero, 'mauvais-mdp').expect(401);
      expect(faux.body.code).toBeUndefined();

      await tenter(numero, MOT_DE_PASSE, codeTotp(secret, pas)).expect(401);
      const suivant = codeTotp(secret, pas + 1);
      await tenter(numero, MOT_DE_PASSE, suivant).expect(200);
      await tenter(numero, MOT_DE_PASSE, suivant).expect(401);

      const secours = codes[0].toLowerCase().replace(/-/g, ' ');
      await tenter(numero, MOT_DE_PASSE, secours).expect(200);
      await tenter(numero, MOT_DE_PASSE, secours).expect(401);

      const { rows } = await pg.query<{ totp_secret: string }>(
        'SELECT totp_secret FROM utilisateurs WHERE telephone = $1',
        [numero],
      );
      expect(Buffer.from(rows[0].totp_secret, 'base64').includes(secret)).toBe(
        false,
      );
    });

    it('verrouille les essais de codes, même entrecoupés de demandes sans code', async () => {
      const { api, numero } = await inscrire(app);
      await activer(api);
      for (let i = 0; i < 5; i++) {
        await tenter(numero, MOT_DE_PASSE).expect(401);
        await tenter(numero, MOT_DE_PASSE, 'mauvais').expect(401);
      }
      await tenter(numero, MOT_DE_PASSE).expect(429);
    });

    it('s’applique aussi au code PIN', async () => {
      const { api, role } = await inscrire(app);
      const gerant = await employe(app, api, role('gerant'));
      await gerant.api
        .put('/auth/moi/pin', { motDePasseActuel: MOT_DE_PASSE, pin: '4321' })
        .expect(204);
      const { codes } = await activer(gerant.api);
      const pin = { utilisateurId: gerant.id, pin: '4321' };
      const res = await api.post('/auth/pin', pin).expect(401);
      expect(res.body.code).toBe('CODE_2FA_REQUIS');
      await api.post('/auth/pin', { ...pin, code: codes[0] }).expect(200);
    });

    it('se désactive soi-même avec un code, ou par le propriétaire', async () => {
      const { api, role, moi } = await inscrire(app);
      const vendeur = await employe(app, api, role('vendeur'));
      const { codes } = await activer(vendeur.api);
      const desactiver = (code: string) =>
        vendeur.api.post('/auth/moi/2fa/desactiver', {
          motDePasseActuel: MOT_DE_PASSE,
          code,
        });
      await desactiver('mauvais').expect(400);
      await desactiver(codes[0]).expect(204);
      await tenter(vendeur.numero, MOT_DE_PASSE).expect(200);

      await activer(vendeur.api);
      await tenter(vendeur.numero, MOT_DE_PASSE).expect(401);
      await api.delete(`/utilisateurs/${vendeur.id}/2fa`).expect(204);
      await tenter(vendeur.numero, MOT_DE_PASSE).expect(200);
      await api.delete(`/utilisateurs/${moi.id}/2fa`).expect(400);
    });
  });

  describe('logo', () => {
    const png = Buffer.concat([
      Buffer.from('89504e470d0a1a0a', 'hex'),
      Buffer.alloc(100, 1),
    ]);
    const envoyer = (jeton: string, fichier: Buffer) =>
      request(app.getHttpServer())
        .put('/api/v1/entreprise/logo')
        .set('Authorization', `Bearer ${jeton}`)
        .attach('fichier', fichier, 'logo.png');
    const jetonDe = async (numero: string) =>
      (await tenter(numero, MOT_DE_PASSE).expect(200)).body
        .jetonAcces as string;

    it('s’envoie, se relit, se met en cache et se supprime', async () => {
      const { api, numero } = await inscrire(app);
      await api.get('/entreprise/logo').expect(404);
      const { body } = await envoyer(await jetonDe(numero), png).expect(200);
      expect((await api.get('/entreprise')).body.logo).toBe(body.logo);
      const lu = await api
        .get('/entreprise/logo')
        .expect(200)
        .expect('Content-Type', 'image/png');
      expect(lu.body).toEqual(png);
      await api
        .get('/entreprise/logo')
        .set('If-None-Match', lu.get('ETag')!)
        .expect(304);
      const autre = await inscrire(app);
      await autre.api.get('/entreprise/logo').expect(404);
      await api.delete('/entreprise/logo').expect(204);
      await api.get('/entreprise/logo').expect(404);
    });

    it('refuse les fichiers déguisés, trop lourds ou sans droit', async () => {
      const { api, numero, role } = await inscrire(app);
      const jeton = await jetonDe(numero);
      await envoyer(jeton, Buffer.from('<svg onload="x">')).expect(400);
      await envoyer(
        jeton,
        Buffer.concat([png, Buffer.alloc(500 * 1024)]),
      ).expect(413);
      await api.put('/entreprise/logo').expect(400);
      const vendeur = await employe(app, api, role('vendeur'));
      await envoyer(await jetonDe(vendeur.numero), png).expect(403);
    });
  });

  describe('abonnement', () => {
    const finEssai = (tenantId: string, jours: number) =>
      pg.query(
        `UPDATE entreprises SET essai_fin_le = now() - make_interval(days => $2)
         WHERE id = $1`,
        [tenantId, jours],
      );

    it('passe en grâce, puis en lecture seule, puis se débloque', async () => {
      const { api, moi, numero } = await inscrire(app);
      const statut = async () =>
        (await api.get('/auth/moi').expect(200)).body.abonnement
          .statut as string;

      await finEssai(moi.entrepriseId, 1);
      expect(await statut()).toBe('grace');
      await api.patch('/entreprise', { nom: 'Grâce' }).expect(200);

      await finEssai(moi.entrepriseId, 8);
      expect(await statut()).toBe('lecture_seule');
      const refus = await api.patch('/entreprise', { nom: 'X' }).expect(402);
      expect(refus.body.code).toBe('ABONNEMENT_EXPIRE');
      // Les données et le compte personnel restent accessibles.
      expect((await api.get('/entreprise').expect(200)).body.nom).toBe('Grâce');
      const autre = await connecter(app, numero);
      await autre.post('/auth/deconnexion').expect(204);

      // Numéro local, sans +221, comme on le saisirait à la main.
      const local = numero.slice(4);
      const script = ['scripts/abonnement.mjs', local, 'pro', '2'];
      await executer(process.execPath, script);
      const { body } = await api.get('/auth/moi').expect(200);
      expect(body.abonnement).toMatchObject({ statut: 'actif', plan: 'pro' });
      const jours =
        (Date.parse(body.abonnement.finLe) - Date.now()) / 86_400_000;
      expect(jours).toBeGreaterThan(58);
      expect(jours).toBeLessThan(63);
      await api.patch('/entreprise', { nom: 'Payé' }).expect(200);

      const audit = await api.get('/audit?action=abonnement_prolonge');
      expect(audit.body).toHaveLength(1);
      expect(audit.body[0].utilisateur).toBeNull();
    });

    it('un vendeur sans droit reçoit 403 et non 402', async () => {
      const { api, moi, role } = await inscrire(app);
      const vendeur = await employe(app, api, role('vendeur'));
      await finEssai(moi.entrepriseId, 30);
      await vendeur.api.patch('/entreprise', { nom: 'X' }).expect(403);
    });
  });
});
