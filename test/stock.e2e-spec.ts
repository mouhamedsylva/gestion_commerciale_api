import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as Pg } from 'pg';
import {
  Client,
  Corps,
  creerProduit,
  demarrer,
  depotPrincipal,
  employe,
  inscrire,
} from './outils';

describe('Stock', () => {
  let app: NestExpressApplication;
  let pg: Pg;
  const entreprises: string[] = [];

  beforeAll(async () => {
    app = await demarrer();
    pg = new Pg({ connectionString: process.env.DATABASE_ADMIN_URL });
    await pg.connect();
  });

  /** Après chaque scénario, le stock doit égaler la somme du journal. */
  afterEach(async () => {
    const { rows } = await pg.query(
      `WITH m AS (SELECT produit_id, depot_id, sum(quantite) q
                  FROM mouvements_stock GROUP BY 1, 2)
       SELECT p.id FROM produits p
       WHERE p.tenant_id = ANY($1) AND (
         p.stock_total <> coalesce((SELECT sum(q) FROM m WHERE produit_id = p.id), 0)
         OR p.stock_total <> coalesce((SELECT sum(quantite) FROM stocks WHERE produit_id = p.id), 0)
         OR EXISTS (SELECT 1 FROM stocks s JOIN m USING (produit_id, depot_id)
                    WHERE s.produit_id = p.id AND s.quantite <> m.q))`,
      [entreprises],
    );
    expect(rows).toEqual([]);
  });
  afterAll(async () => {
    await pg.end();
    await app.close();
  });

  async function boutique() {
    const p = await inscrire(app);
    entreprises.push(p.moi.entrepriseId as string);
    return { ...p, depotId: await depotPrincipal(p.api) };
  }
  const operation =
    (chemin: string) =>
    (
      api: Client,
      depotId: string,
      type: string,
      lignes: object[],
      motif?: string,
    ) =>
      api.post(`/stock/${chemin}`, { depotId, type, lignes, motif });
  const entrer = operation('entrees');
  const sortir = operation('sorties');
  const lire = async (api: Client, id: string) =>
    (await api.get(`/produits/${id}`).expect(200)).body as Corps;

  it('calcule le stock et le coût moyen pondéré', async () => {
    const { api, depotId } = await boutique();
    const p = await creerProduit(api, {
      prixAchat: 100,
      unites: [{ nom: 'carton', facteur: 12 }],
    });
    const ligne = (quantite: number, reste = {}) => [
      { produitId: p.id, quantite, ...reste },
    ];
    await entrer(
      api,
      depotId,
      'stock_initial',
      ligne(12, { coutUnitaire: 100 }),
    ).expect(201);
    // Un carton de 12 à 2 400 : 200 la pièce.
    await entrer(
      api,
      depotId,
      'ajustement_positif',
      ligne(1, { unite: 'carton', coutUnitaire: 2400 }),
      'Reçu',
    ).expect(201);
    expect(await lire(api, p.id)).toMatchObject({
      stockTotal: 24,
      coutMoyen: 150,
      prixAchat: 100,
    });
    // Une sortie ne change pas le coût moyen.
    await sortir(api, depotId, 'casse', ligne(4)).expect(201);
    expect(await lire(api, p.id)).toMatchObject({
      stockTotal: 20,
      coutMoyen: 150,
    });
    expect((await api.get('/stock/resume')).body.valeurStock).toBe(3000);
    await sortir(api, depotId, 'casse', ligne(1, { unite: 'sac' })).expect(400);
  });

  it('garde des décimales exactes', async () => {
    const { api, depotId } = await boutique();
    const p = await creerProduit(api, { unite: 'mètre' });
    const ligne = (quantite: number) => [{ produitId: p.id, quantite }];
    await entrer(api, depotId, 'stock_initial', ligne(0.3)).expect(201);
    for (let i = 0; i < 3; i++) {
      await sortir(api, depotId, 'usage_interne', ligne(0.1)).expect(201);
    }
    expect((await lire(api, p.id)).stockTotal).toBe(0);
    await entrer(api, depotId, 'ajustement_positif', ligne(0.0001), 'x').expect(
      400,
    );
  });

  it('ne descend jamais sous zéro, même en sorties simultanées', async () => {
    const { api, depotId } = await boutique();
    const p = await creerProduit(api);
    const ligne = (quantite: number) => [{ produitId: p.id, quantite }];
    await entrer(api, depotId, 'stock_initial', ligne(5)).expect(201);
    const reponses = await Promise.all(
      Array.from({ length: 9 }, () => sortir(api, depotId, 'perte', ligne(1))),
    );
    expect(reponses.filter((r) => r.status === 201)).toHaveLength(5);
    const refus = reponses.filter((r) => r.status === 409);
    expect(refus).toHaveLength(4);
    expect(refus[0].body).toMatchObject({
      code: 'STOCK_INSUFFISANT',
      disponible: 0,
    });

    await api
      .patch('/entreprise', { parametres: { stockNegatifAutorise: true } })
      .expect(200);
    await sortir(api, depotId, 'perte', ligne(2)).expect(201);
    expect((await lire(api, p.id)).stockTotal).toBe(-2);
  });

  it('applique toutes les lignes ou aucune', async () => {
    const { api, depotId } = await boutique();
    const a = await creerProduit(api);
    const b = await creerProduit(api);
    await entrer(api, depotId, 'stock_initial', [
      { produitId: a.id, quantite: 10 },
    ]).expect(201);
    await sortir(api, depotId, 'perte', [
      { produitId: a.id, quantite: 1 },
      { produitId: b.id, quantite: 1 },
    ]).expect(409);
    expect((await lire(api, a.id)).stockTotal).toBe(10);
  });

  it('supporte des opérations croisées sans blocage mutuel', async () => {
    const { api, depotId } = await boutique();
    const ids = [(await creerProduit(api)).id, (await creerProduit(api)).id];
    const lignes = ids.map((produitId) => ({ produitId, quantite: 100 }));
    await entrer(api, depotId, 'stock_initial', lignes).expect(201);
    const un = ids.map((produitId) => ({ produitId, quantite: 1 }));
    const reponses = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        sortir(api, depotId, 'perte', i % 2 ? un : [...un].reverse()),
      ),
    );
    expect(reponses.every((r) => r.status === 201)).toBe(true);
    expect((await lire(api, ids[0])).stockTotal).toBe(80);
  });

  it('réserve les ajustements et les coûts à ceux qui y ont droit', async () => {
    const { api, depotId, role } = await boutique();
    const { api: m } = await employe(app, api, role('magasinier'));
    const p = await creerProduit(api, { prixAchat: 700 });
    const lignes = [{ produitId: p.id, quantite: 5 }];
    await entrer(m, depotId, 'stock_initial', [
      { ...lignes[0], coutUnitaire: 1 },
    ]).expect(403);
    await entrer(m, depotId, 'stock_initial', lignes).expect(201);
    // « Stock initial » ne doit pas servir d'ajustement déguisé.
    await entrer(m, depotId, 'stock_initial', lignes).expect(409);
    await entrer(m, depotId, 'ajustement_positif', lignes, 'x').expect(403);
    await sortir(m, depotId, 'ajustement_negatif', lignes, 'x').expect(403);
    await sortir(m, depotId, 'casse', lignes).expect(201);
    await entrer(api, depotId, 'ajustement_positif', lignes).expect(400);

    for (const chemin of [
      '/stock/mouvements',
      '/stock/resume',
      '/produits',
      `/produits/${p.id}`,
    ]) {
      const texte = JSON.stringify((await m.get(chemin).expect(200)).body);
      expect(texte).not.toMatch(/prixAchat|cout|valeurStock/);
    }
  });

  it('tient un journal filtrable, dans l’ordre', async () => {
    const { api, depotId, moi } = await boutique();
    const p = await creerProduit(api);
    const autre = await creerProduit(api);
    const ligne = (produitId: string, quantite: number) => [
      { produitId, quantite },
    ];
    await entrer(api, depotId, 'stock_initial', ligne(p.id, 10)).expect(201);
    await entrer(api, depotId, 'stock_initial', ligne(autre.id, 1)).expect(201);
    await sortir(api, depotId, 'casse', ligne(p.id, 3), 'Tombé').expect(201);
    const { body } = await api
      .get(`/stock/mouvements?produitId=${p.id}`)
      .expect(200);
    expect(body.total).toBe(2);
    expect(body.lignes[0]).toMatchObject({
      type: 'casse',
      quantite: -3,
      stockApres: 7,
      motif: 'Tombé',
      utilisateur: { id: moi.id },
    });
    const casse = await api.get('/stock/mouvements?type=casse').expect(200);
    expect(casse.body.total).toBe(1);
    const futur = await api.get('/stock/mouvements?du=2100-01-01').expect(200);
    expect(futur.body.total).toBe(0);
    await api.get('/stock/mouvements?type=inconnu').expect(400);
  });

  it('le journal ne peut être ni modifié ni effacé par l’application', async () => {
    const appli = new Pg({ connectionString: process.env.DATABASE_URL });
    await appli.connect();
    for (const requete of [
      'UPDATE mouvements_stock SET quantite = 0',
      'DELETE FROM mouvements_stock',
    ]) {
      await expect(appli.query(requete)).rejects.toThrow(/permission denied/);
    }
    await appli.end();
  });

  describe('dépôts et transferts', () => {
    it('transfère avec un bon numéroté, sans changer la valeur', async () => {
      const { api, depotId } = await boutique();
      const b = (await api.post('/depots', { nom: 'Entrepôt' }).expect(201))
        .body as Corps;
      const p = await creerProduit(api, { prixAchat: 333 });
      await entrer(api, depotId, 'stock_initial', [
        { produitId: p.id, quantite: 10 },
      ]).expect(201);
      const transferer = (quantite: number, versId = b.id) =>
        api.post('/stock/transferts', {
          depotSourceId: depotId,
          depotDestinationId: versId,
          lignes: [{ produitId: p.id, quantite }],
        });
      const annee = new Date().getUTCFullYear();
      const bon = await transferer(4).expect(201);
      expect(bon.body.numero).toBe(`TRF-${annee}-00001`);
      // Un refus ne laisse pas de trou dans la numérotation.
      await transferer(50).expect(409);
      await transferer(1, depotId).expect(400);
      expect((await transferer(1).expect(201)).body.numero).toBe(
        `TRF-${annee}-00002`,
      );
      const fiche = await lire(api, p.id);
      expect(fiche).toMatchObject({ stockTotal: 10, coutMoyen: 333 });
      expect(
        Object.fromEntries(
          (fiche.stocks as Corps[]).map((s) => [s.depotId, s.quantite]),
        ),
      ).toEqual({ [depotId]: 5, [b.id]: 5 });
      const detail = await api.get(`/stock/transferts/${bon.body.id}`);
      expect(detail.body).toMatchObject({
        destination: { nom: 'Entrepôt' },
        lignes: [{ produitId: p.id, quantite: 4 }],
      });
      const liste = await api.get(`/produits?depotId=${b.id}`).expect(200);
      expect(liste.body.lignes[0].stockDepot).toBe(5);
      await api.patch(`/depots/${b.id}`, { archive: true }).expect(409);
    });

    it('archive un dépôt vide, garde le dernier et suit le plan', async () => {
      const { api, depotId, moi } = await boutique();
      await api.patch(`/depots/${depotId}`, { archive: true }).expect(409);
      const b = (await api.post('/depots', { nom: 'B' }).expect(201))
        .body as Corps;
      await api.patch(`/depots/${b.id}`, { archive: true }).expect(200);
      const p = await creerProduit(api);
      await entrer(api, b.id, 'stock_initial', [
        { produitId: p.id, quantite: 1 },
      ]).expect(409);
      await pg.query(`UPDATE entreprises SET plan = 'pro' WHERE id = $1`, [
        moi.entrepriseId,
      ]);
      await api.post('/depots', { nom: 'C' }).expect(409);
      await api.patch(`/depots/${b.id}`, { archive: false }).expect(409);
    });
  });

  describe('inventaire', () => {
    it('corrige les écarts, même si la boutique vend pendant le comptage', async () => {
      const { api, depotId, role } = await boutique();
      const a = await creerProduit(api, { nom: 'A', prixAchat: 100 });
      const b = await creerProduit(api, { nom: 'B' });
      const c = await creerProduit(api, { nom: 'C' });
      await entrer(
        api,
        depotId,
        'stock_initial',
        [a, b, c].map((p) => ({ produitId: p.id, quantite: 10 })),
      ).expect(201);
      const magasinier = await employe(app, api, role('magasinier'));
      const ouvert = await magasinier.api
        .post('/inventaires', { depotId })
        .expect(201);
      expect(ouvert.body.produits).toBe(3);
      await api.post('/inventaires', { depotId }).expect(409);
      const url = `/inventaires/${ouvert.body.id}`;

      const compte = await magasinier.api
        .put(`${url}/comptages`, {
          lignes: [
            { produitId: a.id, quantite: 8 },
            { produitId: b.id, quantite: 12 },
          ],
        })
        .expect(200);
      expect(
        (compte.body.lignes as Corps[]).map((l) => l.ecart as number),
      ).toEqual([-2, 2]);
      // Sortie après le comptage : elle ne doit pas être effacée.
      await sortir(api, depotId, 'usage_interne', [
        { produitId: a.id, quantite: 3 },
      ]).expect(201);

      expect((await api.get(url).expect(200)).body).toMatchObject({
        produits: 3,
        comptes: 2,
        ecarts: 2,
        statut: 'en_cours',
      });
      const vuMagasinier = await magasinier.api.get(url).expect(200);
      expect(vuMagasinier.body.valeurEcart).toBeUndefined();
      const reste = await api.get(`${url}/lignes?voir=a_compter`).expect(200);
      expect(
        (reste.body.lignes as Corps[]).map((l) => l.nom as string),
      ).toEqual(['C']);

      await magasinier.api.post(`${url}/valider`).expect(403);
      const valide = await api.post(`${url}/valider`).expect(200);
      expect(valide.body).toEqual({ ajustements: 2, nonComptes: 1 });
      await api.post(`${url}/valider`).expect(409);
      expect((await lire(api, a.id)).stockTotal).toBe(5);
      expect((await lire(api, b.id)).stockTotal).toBe(12);
      expect((await lire(api, c.id)).stockTotal).toBe(10);
      const journal = await api.get(
        '/stock/mouvements?type=ajustement_positif',
      );
      expect(journal.body.lignes[0].motif).toMatch(/^Inventaire INV-/);
    });

    it('une double validation simultanée ne corrige qu’une fois', async () => {
      const { api, depotId } = await boutique();
      const p = await creerProduit(api);
      const { body } = await api.post('/inventaires', { depotId }).expect(201);
      const url = `/inventaires/${body.id}`;
      await api
        .put(`${url}/comptages`, { lignes: [{ produitId: p.id, quantite: 7 }] })
        .expect(200);
      const reponses = await Promise.all([
        api.post(`${url}/valider`),
        api.post(`${url}/valider`),
      ]);
      expect(reponses.map((r) => r.status).sort()).toEqual([200, 409]);
      expect((await lire(api, p.id)).stockTotal).toBe(7);
    });

    it('se limite à une catégorie et peut être annulé', async () => {
      const { api, depotId } = await boutique();
      const parent = (await api.post('/categories', { nom: 'P' }).expect(201))
        .body as Corps;
      const enfant = (
        await api
          .post('/categories', { nom: 'E', parentId: parent.id })
          .expect(201)
      ).body as Corps;
      await creerProduit(api, { categorieId: enfant.id });
      await creerProduit(api);
      const { body } = await api
        .post('/inventaires', { depotId, categorieId: parent.id })
        .expect(201);
      expect(body.produits).toBe(1);
      await api.post(`/inventaires/${body.id}/annuler`).expect(204);
      await api.post('/inventaires', { depotId }).expect(201);
    });
  });
});
