import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { ecrireXlsx, lireTableau } from '../src/produits/tableur';
import {
  Client,
  client,
  Corps,
  creerProduit,
  demarrer,
  depotPrincipal,
  employe,
  inscrire,
  MOT_DE_PASSE,
  telecharger,
} from './outils';

describe('Produits et catégories', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await demarrer();
  });
  afterAll(() => app.close());

  const noms = async (api: Client, requete: string) => {
    const { body } = await api.get(`/produits?${requete}`).expect(200);
    return (body.lignes as Corps[]).map((p) => p.nom as string);
  };
  const categorie = async (api: Client, champs: object) =>
    (await api.post('/categories', champs).expect(201)).body as Corps;

  it('crée, génère les références et retrouve par code-barres', async () => {
    const { api } = await inscrire(app);
    await creerProduit(api, { reference: 'P00002' });
    expect((await creerProduit(api)).reference).toBe('P00001');
    // P00002 est déjà pris à la main.
    expect((await creerProduit(api)).reference).toBe('P00003');
    const p = await creerProduit(api, {
      nom: 'Eau 1,5 L',
      codeBarres: '061',
      unites: [{ nom: 'pack', facteur: 6, codeBarres: '066', prixVente: 2500 }],
      tarifs: [{ niveau: 'gros', quantiteMin: 60, prix: 380 }],
    });
    expect(p.tarifs).toEqual([{ niveau: 'gros', quantiteMin: 60, prix: 380 }]);
    const piece = await api.get('/produits/code/061').expect(200);
    expect(piece.body).toMatchObject({ unite: null, produit: { id: p.id } });
    const pack = await api.get('/produits/code/066').expect(200);
    expect(pack.body).toMatchObject({ unite: 'pack', produit: { id: p.id } });
    await api.get('/produits/code/999').expect(404);

    const refuser = (champs: object) =>
      api.post('/produits', { nom: 'X', prixVente: 1, ...champs }).expect(409);
    await refuser({ reference: 'P00001' });
    await refuser({ codeBarres: '061' });
    // Unique aussi entre produits et conditionnements.
    await refuser({ codeBarres: '066' });
    await refuser({ unites: [{ nom: 'lot', facteur: 2, codeBarres: '061' }] });
    await api.post('/produits', { nom: 'X', prixVente: 10.5 }).expect(400);
  });

  it('cherche sans accents, dans le désordre, et sans jokers', async () => {
    const { api } = await inscrire(app);
    await creerProduit(api, { nom: 'Écrou inox Ø8', reference: 'ECR-8' });
    await creerProduit(api, { nom: 'Vis 100% acier' });
    const q = (r: string) => noms(api, `recherche=${encodeURIComponent(r)}`);
    expect(await q('INOX ecrou')).toEqual(['Écrou inox Ø8']);
    expect(await q('ecr-8')).toEqual(['Écrou inox Ø8']);
    expect(await q('100%')).toEqual(['Vis 100% acier']);
    expect(await q('%')).toEqual(['Vis 100% acier']);
    expect(await q('absent')).toEqual([]);
  });

  it('range les catégories en arbre, sans boucle', async () => {
    const { api } = await inscrire(app);
    const a = await categorie(api, { nom: 'Quincaillerie' });
    const b = await categorie(api, { nom: 'Plomberie', parentId: a.id });
    const c = await categorie(api, { nom: 'Raccords', parentId: b.id });
    await api
      .post('/categories', { nom: 'Plomberie', parentId: a.id })
      .expect(409);
    await api.patch(`/categories/${a.id}`, { parentId: c.id }).expect(400);
    await api.patch(`/categories/${a.id}`, { parentId: a.id }).expect(400);
    await creerProduit(api, { nom: 'Coude', categorieId: c.id });
    expect(await noms(api, `categorieId=${a.id}`)).toEqual(['Coude']);
    await api.delete(`/categories/${c.id}`).expect(409);
    await api.delete(`/categories/${b.id}`).expect(409);
  });

  it('alerte selon le seuil du produit, de la catégorie, puis de l’entreprise', async () => {
    const { api } = await inscrire(app);
    const depotId = await depotPrincipal(api);
    const cat = await categorie(api, { nom: 'C', seuilAlerte: 20 });
    const stocker = async (nom: string, quantite: number, champs = {}) => {
      const { id } = await creerProduit(api, { nom, ...champs });
      await api
        .post('/stock/entrees', {
          depotId,
          type: 'stock_initial',
          lignes: [{ produitId: id, quantite }],
        })
        .expect(201);
    };
    // Seuil par défaut de l'entreprise : 5.
    await stocker('entreprise-bas', 5);
    await stocker('entreprise-ok', 6);
    await stocker('categorie-bas', 20, { categorieId: cat.id });
    await stocker('categorie-ok', 21, { categorieId: cat.id });
    await stocker('produit-ok', 2, { categorieId: cat.id, seuilAlerte: 1 });
    expect(await noms(api, 'sousSeuil=true')).toEqual([
      'categorie-bas',
      'entreprise-bas',
    ]);
    expect((await api.get('/stock/resume')).body).toMatchObject({
      produits: 5,
      sousSeuil: 2,
      ruptures: 0,
    });
  });

  it('protège les prix selon les droits', async () => {
    const { api, role } = await inscrire(app);
    const { body: r } = await api
      .post('/roles', {
        nom: 'Catalogue',
        permissions: ['produits:voir', 'produits:modifier', 'audit:voir'],
      })
      .expect(201);
    const agent = await employe(app, api, r.id);
    const p = await creerProduit(api, { prixAchat: 600 });
    const modifier = (champs: object) =>
      agent.api.patch(`/produits/${p.id}`, champs);
    const ok = await modifier({
      nom: 'Renommé',
      prixVente: 1000,
      tarifs: [],
    }).expect(200);
    expect(ok.body).not.toHaveProperty('prixAchat');
    await modifier({ prixVente: 900 }).expect(403);
    await modifier({ prixAchat: 600 }).expect(403);
    await modifier({
      tarifs: [{ niveau: 'detail', quantiteMin: 10, prix: 1 }],
    }).expect(403);
    await modifier({
      unites: [{ nom: 'lot', facteur: 2, prixVente: 1 }],
    }).expect(403);
    const audit = await agent.api.get('/audit?entite=produit').expect(200);
    expect(audit.body).toHaveLength(2);
    expect(JSON.stringify(audit.body)).not.toMatch(/prixAchat|coutMoyen/);

    const vendeur = await employe(app, api, role('vendeur'));
    await vendeur.api.get('/produits').expect(200);
    await vendeur.api.get('/produits/export').expect(403);
    await vendeur.api.post('/produits', { nom: 'X', prixVente: 1 }).expect(403);
  });

  it('fige l’unité une fois le stock compté, et archive un produit épuisé', async () => {
    const { api } = await inscrire(app);
    const depotId = await depotPrincipal(api);
    const p = await creerProduit(api, { codeBarres: '1' });
    const url = `/produits/${p.id}`;
    const lignes = [{ produitId: p.id, quantite: 1 }];
    const change = await api.patch(url, { unite: 'sac', prixAchat: 50 });
    expect(change.body).toMatchObject({ unite: 'sac', coutMoyen: 50 });
    await api
      .post('/stock/entrees', { depotId, type: 'stock_initial', lignes })
      .expect(201);
    await api.patch(url, { unite: 'pièce' }).expect(409);
    await api.patch(url, { archive: true }).expect(409);
    await api
      .post('/stock/sorties', { depotId, type: 'perte', lignes })
      .expect(201);
    await api.patch(url, { archive: true }).expect(200);
    expect(await noms(api, '')).toEqual([]);
    expect(await noms(api, 'archives=true')).toHaveLength(1);
    await api.get('/produits/code/1').expect(404);
    await api.patch(url, { archive: false }).expect(200);
    expect(await noms(api, '')).toHaveLength(1);
  });

  it('isole produits, dépôts et catégories entre entreprises', async () => {
    const a = await inscrire(app);
    const b = await inscrire(app);
    const p = await creerProduit(b.api, { codeBarres: '777' });
    const cat = await categorie(b.api, { nom: 'C' });
    const depotB = await depotPrincipal(b.api);
    await a.api.get(`/produits/${p.id}`).expect(404);
    await a.api.patch(`/produits/${p.id}`, { nom: 'X' }).expect(404);
    await a.api.get('/produits/code/777').expect(404);
    const propre = await creerProduit(a.api, { codeBarres: '777' });
    await a.api
      .post('/produits', { nom: 'X', prixVente: 1, categorieId: cat.id })
      .expect(400);
    const entrer = (depotId: string, produitId: string) =>
      a.api.post('/stock/entrees', {
        depotId,
        type: 'stock_initial',
        lignes: [{ produitId, quantite: 1 }],
      });
    await entrer(depotB, propre.id).expect(400);
    await entrer(await depotPrincipal(a.api), p.id).expect(400);
    await a.api.post('/inventaires', { depotId: depotB }).expect(400);
  });

  describe('fichiers', () => {
    const ENTETE =
      "Nom;Référence;Code-barres;Catégorie;Prix d'achat;Prix de vente;Quantité";

    async function boutique() {
      const p = await inscrire(app);
      const { body } = await client(app).post('/auth/connexion', {
        identifiant: p.numero,
        motDePasse: MOT_DE_PASSE,
      });
      const envoyer = (
        methode: 'post' | 'put',
        chemin: string,
        fichier: Buffer,
      ) =>
        request(app.getHttpServer())
          [methode](`/api/v1${chemin}`)
          .set('Authorization', `Bearer ${body.jetonAcces}`)
          .attach('fichier', fichier, 'f');
      const importer = (contenu: string[] | Buffer, requete = '') =>
        envoyer(
          'post',
          `/produits/import${requete}`,
          Buffer.isBuffer(contenu)
            ? contenu
            : Buffer.from([ENTETE, ...contenu].join('\n')),
        );
      return { ...p, envoyer, importer };
    }

    it('importe les produits, leurs catégories et leur stock', async () => {
      const { api, importer } = await boutique();
      const lignes = [
        'Ciment;CIM;0061;Matériaux > Ciment;3 500 FCFA;4000;10',
        'Fer 8;;;matériaux > Fer;2000;2500;2,5',
        ';;;;;;',
        'Clou;;;;;50;',
      ];
      const essai = await importer(lignes, '?simulation=true').expect(200);
      expect(essai.body).toMatchObject({ lignes: 3, importes: 0, erreurs: [] });
      expect(await noms(api, '')).toEqual([]);

      const res = await importer(lignes).expect(200);
      expect(res.body).toMatchObject({ importes: 3, totalErreurs: 0 });
      const { body } = await api.get('/produits').expect(200);
      expect(body.lignes).toMatchObject([
        { nom: 'Ciment', codeBarres: '0061', stockTotal: 10, coutMoyen: 3500 },
        { nom: 'Clou', stockTotal: 0, unite: 'pièce', prixAchat: 0 },
        { nom: 'Fer 8', stockTotal: 2.5, categorie: 'Fer' },
      ]);
      expect((await api.get('/categories')).body).toHaveLength(3);
      expect((await api.get('/stock/resume')).body.valeurStock).toBe(40000);
      expect((await api.get('/stock/mouvements')).body.total).toBe(2);
    });

    it('signale chaque erreur et n’enregistre rien', async () => {
      const { api, importer } = await boutique();
      await creerProduit(api, { reference: 'PRISE', codeBarres: '1' });
      const { body } = await importer([
        'Bon;;;;;100;',
        ';;;;abc;;',
        'A;PRISE;1;;;10;',
        'B;DBL;;;;10,5;-1',
        'C;DBL;;X > ;;10;',
      ]).expect(200);
      expect(body.importes).toBe(0);
      expect(
        (body.erreurs as Corps[]).map((e) => `${e.ligne} ${e.colonne}`).sort(),
      ).toEqual(
        [
          '3 Nom',
          '3 Prix de vente',
          '3 Prix d’achat',
          '4 Code-barres',
          '4 Référence',
          '5 Prix de vente',
          '5 Quantité',
          '6 Catégorie',
          '6 Référence',
        ].sort(),
      );
      expect(await noms(api, '')).toHaveLength(1);
      await importer(Buffer.from('a;b\n1;2')).expect(400);
      await importer(Buffer.from([0, 1, 2])).expect(400);
    });

    it('demande le dépôt s’il y en a plusieurs', async () => {
      const { api, importer } = await boutique();
      const b = (await api.post('/depots', { nom: 'B' }).expect(201))
        .body as Corps;
      const lignes = ['X;;;;;10;3'];
      await importer(lignes).expect(400);
      await importer(lignes, `?depotId=${b.id}`).expect(200);
      const liste = await api.get(`/produits?depotId=${b.id}`);
      expect(liste.body.lignes[0].stockDepot).toBe(3);
    });

    it.each(['xlsx', 'csv'])('réimporte ailleurs un export %s', async (f) => {
      const origine = await boutique();
      await origine.importer(['Écrou;E1;007;A > B;10;20;1,5']).expect(200);
      const cible = await boutique();
      await cible
        .importer(
          await telecharger(origine.api, `/produits/export?format=${f}`),
        )
        .expect(200);
      expect((await cible.api.get('/produits')).body.lignes[0]).toMatchObject({
        nom: 'Écrou',
        codeBarres: '007',
        categorie: 'B',
        prixAchat: 10,
        stockTotal: 1.5,
      });
    });

    it('fournit un modèle importable', async () => {
      const { api, importer } = await boutique();
      const [entete] = await lireTableau(
        await telecharger(api, '/produits/import/modele'),
      );
      const ligne = entete.map((t) =>
        t === 'Nom' ? 'Savon' : t === 'Prix de vente' ? 500 : null,
      );
      const rempli = await ecrireXlsx([{ nom: 'P', lignes: [entete, ligne] }]);
      expect((await importer(rempli).expect(200)).body.importes).toBe(1);
    });

    it('gère la photo du produit', async () => {
      const { api, envoyer } = await boutique();
      const { id } = await creerProduit(api);
      const png = Buffer.from('89504e470d0a1a0a00', 'hex');
      const url = `/produits/${id}/photo`;
      await envoyer('put', url, Buffer.from('<svg>')).expect(400);
      await envoyer('put', url, png).expect(200);
      expect((await api.get(url).expect(200)).body).toEqual(png);
      expect((await api.get(`/produits/${id}`)).body.photo).toBeTruthy();
      await api.delete(url).expect(204);
      await api.get(url).expect(404);
    });
  });
});
