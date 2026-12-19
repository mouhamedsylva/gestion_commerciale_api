import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import type { Message } from '../src/messagerie/messagerie.module';
import {
  client as connecteA,
  Corps,
  creerProduit,
  demarrer,
  depotPrincipal,
  employe,
  inscrire,
  telecharger,
} from './outils';

const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

/** Largeur et hauteur de page, en points. */
function page(pdf: Buffer) {
  expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  const [, l, h] = /MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/.exec(
    pdf.toString('latin1'),
  )!;
  return [Number(l), Number(h)];
}

describe('Documents', () => {
  let app: NestExpressApplication;
  const messages: Message[] = [];
  let b: Awaited<ReturnType<typeof inscrire>>;
  let documents: { genre: string; id: string; numero: string }[];
  let vente: Corps;

  beforeAll(async () => {
    app = await demarrer(messages);
    b = await inscrire(app, 'Boutique Teranga');
    const { api } = b;
    await api
      .patch('/entreprise', {
        adresse: 'Marché Sandaga, Dakar',
        ninea: '005 123 456 2G3',
        rccm: 'SN DKR 2024 A 1234',
        parametres: {
          tvaActive: true,
          piedDePage:
            'Les marchandises vendues ne sont ni reprises ni échangées.',
          coordonneesPaiement: 'Wave et Orange Money : 77 123 45 67',
        },
      })
      .expect(200);
    const depotId = await depotPrincipal(api);
    const noms = [
      'Riz parfumé 25 kg',
      'Huile végétale 20 L',
      'Sucre « cristal »',
    ];
    const produits: string[] = [];
    for (const [i, nom] of noms.entries()) {
      const p = await creerProduit(api, {
        nom,
        prixVente: 12500 + i * 7250,
        unites: [{ nom: 'carton', facteur: 12 }],
      });
      produits.push(p.id);
      await api
        .post('/stock/entrees', {
          depotId,
          type: 'stock_initial',
          lignes: [{ produitId: p.id, quantite: 1000 }],
        })
        .expect(201);
    }
    const client = (
      await api
        .post('/clients', {
          nom: 'Établissements Ndiaye',
          telephone: '77 555 44 33',
          email: 'ndiaye@exemple.sn',
          adresse: 'Rue 10, Thiès',
        })
        .expect(201)
    ).body as Corps;
    const panier = {
      clientId: client.id,
      lignes: [
        { produitId: produits[0], quantite: 2, unite: 'carton' },
        { produitId: produits[1], quantite: 1.5, remiseTaux: 500 },
        { produitId: produits[2], quantite: 3 },
      ],
      remiseMontant: 5000,
      note: 'Livraison avant midi.',
    };
    const devis = (await api.post('/devis', panier).expect(201)).body as Corps;
    vente = (
      await api
        .post('/ventes', {
          ...panier,
          credit: true,
          paiements: [
            { mode: 'wave', montant: 100000, reference: 'T1' },
            { mode: 'especes', montant: 15000, recu: 20000 },
          ],
        })
        .expect(201)
    ).body as Corps;
    const recu = (
      await api
        .post('/ventes', {
          lignes: [{ produitId: produits[0], quantite: 1 }],
          paiements: [{ mode: 'especes', montant: 12500, recu: 15000 }],
        })
        .expect(201)
    ).body as Corps;
    const avoir = (
      await api
        .post(`/ventes/${vente.id}/avoirs`, {
          motif: 'Sac déchiré',
          lignes: [{ position: 3, quantite: 1 }],
        })
        .expect(201)
    ).body as Corps;
    const bon = (
      await api.post(`/ventes/${vente.id}/bon-livraison`, {}).expect(201)
    ).body as Corps;
    const encore = await api.post(`/ventes/${vente.id}/bon-livraison`, {});
    expect(encore.body).toEqual(bon);
    const annulation = (
      await api
        .post(`/ventes/${recu.id}/avoirs`, {
          motif: 'Erreur',
          modeRemboursement: 'especes',
        })
        .expect(201)
    ).body as Corps;
    documents = [
      { genre: 'vente', ...vente },
      { genre: 'vente', ...recu },
      { genre: 'devis', ...devis },
      { genre: 'avoir', ...avoir },
      { genre: 'avoir', ...annulation },
      { genre: 'paiement', ...(vente.paiements as Corps[])[1] },
      { genre: 'bon-livraison', ...bon },
    ] as typeof documents;
  });
  afterAll(() => app.close());

  /** Avec `DOSSIER_PDF`, garde les fichiers pour les regarder. */
  function garder(nom: string, pdf: Buffer) {
    const dossier = process.env.DOSSIER_PDF;
    if (!dossier) return;
    mkdirSync(dossier, { recursive: true });
    writeFileSync(join(dossier, nom), pdf);
  }

  it('imprime chaque document en A4 et en ticket', async () => {
    for (const largeur of [80, 58]) {
      await b.api
        .patch('/entreprise', { parametres: { largeurTicket: largeur } })
        .expect(200);
      for (const { genre, id, numero } of documents) {
        const chemin = `/documents/${genre}/${id}/pdf`;
        const a4 = await telecharger(b.api, chemin);
        expect(page(a4)).toEqual([595.28, 841.89]);
        garder(`${numero}-a4.pdf`, a4);
        const ticket = await telecharger(b.api, `${chemin}?format=ticket`);
        const [l, h] = page(ticket);
        expect(l).toBeCloseTo((largeur * 72) / 25.4, 0);
        expect(h).toBeGreaterThan(100);
        garder(`${numero}-${largeur}mm.pdf`, ticket);
      }
    }
  }, 60_000);

  it('accepte un logo, même illisible, mais pas le WebP', async () => {
    const chemin = `/documents/vente/${vente.id}/pdf`;
    const envoyer = (contenu: Buffer) =>
      b.api.put('/entreprise/logo').attach('fichier', contenu, 'logo.png');
    const sans = (await telecharger(b.api, chemin)).length;
    await envoyer(PIXEL).expect(200);
    expect((await telecharger(b.api, chemin)).length).toBeGreaterThan(sans);
    await envoyer(Buffer.concat([PIXEL.subarray(0, 12), PIXEL])).expect(200);
    page(await telecharger(b.api, chemin));
    await envoyer(Buffer.from('RIFF0000WEBPVP8 ')).expect(400);
    await b.api.delete('/entreprise/logo').expect(204);
  });

  it('partage un document par un lien public', async () => {
    const { body } = await b.api
      .post(`/documents/vente/${vente.id}/partage`)
      .expect(200);
    const { url, whatsapp } = body as { url: string; whatsapp: string };
    expect(whatsapp).toMatch(/^https:\/\/wa\.me\/221775554433\?text=/);
    expect(decodeURIComponent(whatsapp)).toContain(url);
    const lien = new URL(url).pathname;
    const serveur = app.getHttpServer();
    const public_ = await request(serveur).get(lien).expect(200);
    expect(public_.headers['content-type']).toBe('application/pdf');
    expect(public_.headers['cache-control']).toContain('no-store');
    await request(serveur)
      .get(`${lien.slice(0, -2)}AA`)
      .expect(404);
    await request(serveur)
      .get(`/api/v1/documents/vente/${vente.id}/pdf`)
      .expect(401);
    // Le lien n'ouvre rien d'autre.
    await connecteA(app, lien.split('/').pop()).get('/ventes').expect(401);
  });

  it('envoie le document en pièce jointe', async () => {
    const chemin = `/documents/vente/${vente.id}/email`;
    await b.api.post(chemin, {}).expect(200);
    const [message] = messages.splice(0);
    expect(message.a).toBe('ndiaye@exemple.sn');
    expect(message.sujet).toContain(vente.numero);
    expect(message.piecesJointes![0].nom).toBe(`${vente.numero}.pdf`);
    page(message.piecesJointes![0].contenu);
    await b.api.post(chemin, { a: 'autre@exemple.sn' }).expect(200);
    expect(messages.splice(0)[0].a).toBe('autre@exemple.sn');
    await b.api.post(chemin, { a: 'invalide' }).expect(400);
    // Vente à un client de passage : aucune adresse connue.
    await b.api
      .post(`/documents/vente/${documents[1].id}/email`, {})
      .expect(400);
  });

  it('refuse un document inconnu, d’autrui ou sans droit', async () => {
    const autre = await inscrire(app, 'Autre');
    for (const { genre, id } of documents) {
      await autre.api.get(`/documents/${genre}/${id}/pdf`).expect(404);
      await autre.api.post(`/documents/${genre}/${id}/partage`).expect(404);
    }
    await b.api.get(`/documents/inconnu/${vente.id}/pdf`).expect(400);
    await b.api.get(`/documents/vente/${randomUUID()}/pdf`).expect(404);
    const { api } = await employe(app, b.api, b.role('magasinier'));
    await api.get(`/documents/vente/${vente.id}/pdf`).expect(403);
  });

  it('garde les coordonnées du jour de la vente', async () => {
    const avant = await b.api.get(`/ventes/${vente.id}`);
    await b.api
      .patch(`/clients/${vente.clientId as string}`, { nom: 'Nouveau nom' })
      .expect(200);
    const apres = await b.api.get(`/ventes/${vente.id}`).expect(200);
    expect(apres.body.client).toEqual(avant.body.client);
  });
});
