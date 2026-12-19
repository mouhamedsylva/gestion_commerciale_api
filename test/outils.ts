import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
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

// Le PID évite les collisions entre fichiers de test exécutés en parallèle.
let compteur = (process.pid % 10_000) * 1000;
export const telephone = () =>
  `+22177${String(++compteur).padStart(7, '0').slice(-7)}`;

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
