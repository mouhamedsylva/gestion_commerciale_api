import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { readdirSync } from 'node:fs';
import { basename } from 'node:path';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configurer } from '../src/configurer';
import type { Message } from '../src/messagerie/messagerie.module';
import { MessagerieService } from '../src/messagerie/messagerie.module';

export const MOT_DE_PASSE = 'motdepasse1';

/** `messages` recueille les e-mails au lieu de les envoyer. */
export async function demarrer(messages: Message[] = []) {
  const module = await Test.createTestingModule({
    imports: [AppModule],
  })
    .overrideProvider(MessagerieService)
    .useValue({
      envoyer: (m: Message) => Promise.resolve(void messages.push(m)),
    })
    .compile();
  const app = module.createNestApplication<NestExpressApplication>();
  configurer(app);
  await app.init();
  return app;
}

/** Une plage de 1 000 numéros par fichier : aucune collision en parallèle. */
let compteur = 0;
export function telephone() {
  const fichiers = readdirSync(__dirname).sort();
  const rang = fichiers.indexOf(basename(expect.getState().testPath!));
  return `+22177${String(rang * 1000 + ++compteur).padStart(7, '0')}`;
}

export interface Corps {
  id: string;
  [cle: string]: any;
}

export function client(app: NestExpressApplication, jeton?: string) {
  const envoyer =
    (methode: 'get' | 'post' | 'patch' | 'put' | 'delete') =>
    (chemin: string, corps?: object) => {
      const r = request(app.getHttpServer())[methode](`/api/v1${chemin}`);
      if (jeton) void r.set('Authorization', `Bearer ${jeton}`);
      return corps ? r.send(corps) : r;
    };
  return {
    get: envoyer('get'),
    post: envoyer('post'),
    patch: envoyer('patch'),
    put: envoyer('put'),
    delete: envoyer('delete'),
  };
}
export type Client = ReturnType<typeof client>;

/** Inscrit une entreprise et renvoie un client connecté comme propriétaire. */
export async function inscrire(app: NestExpressApplication, entreprise = 'A') {
  const numero = telephone();
  const res = await client(app)
    .post('/auth/inscription', {
      entreprise,
      nom: `Propriétaire ${entreprise}`,
      telephone: numero,
      motDePasse: MOT_DE_PASSE,
    })
    .expect(201);
  const api = client(app, (res.body as { jetonAcces: string }).jetonAcces);
  const moi = (await api.get('/auth/moi').expect(200)).body as Corps;
  const roles = (await api.get('/roles').expect(200)).body as Corps[];
  const role = (code: string) => roles.find((r) => r.code === code)!.id;
  return { api, moi, numero, role, cookie: res.get('Set-Cookie')![0] };
}

export async function connecter(app: NestExpressApplication, numero: string) {
  const res = await client(app)
    .post('/auth/connexion', { identifiant: numero, motDePasse: MOT_DE_PASSE })
    .expect(200);
  return client(app, (res.body as { jetonAcces: string }).jetonAcces);
}

/** Crée un employé et renvoie un client connecté à son compte. */
export async function employe(
  app: NestExpressApplication,
  proprietaire: Client,
  roleId: string,
) {
  const numero = telephone();
  const { body } = await proprietaire
    .post('/utilisateurs', {
      nom: 'Employé',
      telephone: numero,
      roleId,
      motDePasse: MOT_DE_PASSE,
    })
    .expect(201);
  return {
    id: (body as Corps).id,
    numero,
    api: await connecter(app, numero),
  };
}

export const creerProduit = async (api: Client, champs: object = {}) =>
  (
    await api
      .post('/produits', { nom: 'Produit', prixVente: 1000, ...champs })
      .expect(201)
  ).body as Corps;

export const depotPrincipal = async (api: Client) =>
  ((await api.get('/depots').expect(200)).body as Corps[])[0].id;

/** Télécharge un fichier tel quel. */
export const telecharger = async (api: Client, chemin: string) =>
  (
    await api
      .get(chemin)
      .buffer()
      .parse((res, cb) => {
        const morceaux: Buffer[] = [];
        res.on('data', (d: Buffer) => morceaux.push(d));
        res.on('end', () => cb(null, Buffer.concat(morceaux)));
      })
      .expect(200)
  ).body as Buffer;
