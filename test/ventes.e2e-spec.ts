import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomUUID } from 'node:crypto';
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

const JOUR = 86_400_000;
const jour = (ecart: number) =>
  new Date(Date.now() + ecart * JOUR).toISOString().slice(0, 10);

describe('Ventes', () => {
  let app: NestExpressApplication;
  let pg: Pg;
  const entreprises: string[] = [];

  beforeAll(async () => {
    app = await demarrer();
    pg = new Pg({ connectionString: process.env.DATABASE_ADMIN_URL });
    await pg.connect();
  });

  /** Après chaque scénario, les totaux tenus à jour doivent se recalculer. */
  afterEach(async () => {
    const anomalies = async (requete: string) =>
      (await pg.query<Corps>(requete, [entreprises])).rows;
    expect(
      await anomalies(`SELECT v.numero FROM ventes v WHERE v.tenant_id = ANY($1) AND (
        v.paye <> coalesce((SELECT sum(montant) FROM paiements p WHERE (p.tenant_id, p.vente_id) = (v.tenant_id, v.id)), 0)
        OR v.avoirs <> coalesce((SELECT sum(total) FROM avoirs a WHERE (a.tenant_id, a.vente_id) = (v.tenant_id, v.id)), 0)
        OR (v.total, v.tva, v.avoirs) <>
           (SELECT sum(total), sum(tva), sum(montant_retourne) FROM vente_lignes l WHERE (l.tenant_id, l.vente_id) = (v.tenant_id, v.id)))`),
    ).toEqual([]);
    expect(
      await anomalies(`SELECT c.nom FROM clients c WHERE c.tenant_id = ANY($1)
        AND c.solde <> coalesce((SELECT sum(reste_du) FROM ventes v WHERE v.client_id = c.id), 0)`),
    ).toEqual([]);
    expect(
      await anomalies(`SELECT p.nom FROM produits p WHERE p.tenant_id = ANY($1) AND p.stock_total <>
        coalesce((SELECT sum(quantite) FROM mouvements_stock m WHERE m.produit_id = p.id), 0)`),
    ).toEqual([]);
    // Numérotation sans trou : le dernier numéro égale le nombre de documents.
    expect(
      await anomalies(`SELECT tenant_id, serie, n, dernier FROM (
        SELECT tenant_id, regexp_replace(numero, '-[0-9]+$', '') serie, count(*) n,
               max(substring(numero from '[0-9]+$')::int) dernier
        FROM (SELECT tenant_id, numero FROM ventes UNION ALL SELECT tenant_id, numero FROM avoirs
              UNION ALL SELECT tenant_id, numero FROM devis UNION ALL SELECT tenant_id, numero FROM paiements
              UNION ALL SELECT tenant_id, numero FROM bons_livraison
              UNION ALL SELECT tenant_id, numero FROM clotures_caisse) d
        WHERE tenant_id = ANY($1) GROUP BY 1, 2) s WHERE n <> dernier`),
    ).toEqual([]);
  });
  afterAll(async () => {
    await pg.end();
    await app.close();
  });

  async function boutique(parametres?: object) {
    const p = await inscrire(app);
    entreprises.push(p.moi.entrepriseId as string);
    if (parametres) {
      await p.api.patch('/entreprise', { parametres }).expect(200);
    }
    return { ...p, depotId: await depotPrincipal(p.api) };
  }
  type Boutique = Awaited<ReturnType<typeof boutique>>;

  async function enStock(
    { api, depotId }: Pick<Boutique, 'api' | 'depotId'>,
    quantite: number,
    champs: object = {},
  ) {
    const produit = await creerProduit(api, champs);
    await api
      .post('/stock/entrees', {
        depotId,
        type: 'stock_initial',
        lignes: [{ produitId: produit.id, quantite, coutUnitaire: 600 }],
      })
      .expect(201);
    return produit.id;
  }
  const stock = async (api: Client, id: string) =>
    ((await api.get(`/produits/${id}`).expect(200)).body as Corps)
      .stockTotal as number;
  const client = async (api: Client, champs: object = {}) =>
    (await api.post('/clients', { nom: 'Awa Diop', ...champs }).expect(201))
      .body as Corps;
  const especes = (montant: number) => [{ mode: 'especes', montant }];
  const vendre = async (api: Client, corps: object) =>
    (await api.post('/ventes', corps).expect(201)).body as Corps;

  it('vend au comptant : stock, reçu, paiement mixte et monnaie', async () => {
    const b = await boutique({ tvaActive: true });
    const produitId = await enStock(b, 10, { prixVente: 1180 });
    const lignes = [{ produitId, quantite: 2 }];
    const apercu = await b.api.post('/ventes/calcul', { lignes }).expect(200);
    expect(apercu.body).toMatchObject({
      total: 2360,
      tva: 360,
      lignes: [{ prixUnitaire: 1180, disponible: 10 }],
    });
    const vente = await vendre(b.api, {
      lignes,
      clientNom: 'M. Fall',
      totalAttendu: 2360,
      paiements: [
        { mode: 'wave', montant: 1360, reference: 'T123' },
        { mode: 'especes', montant: 1000, recu: 2000 },
      ],
    });
    expect(vente).toMatchObject({
      type: 'recu',
      statut: 'payee',
      total: 2360,
      tva: 360,
      paye: 2360,
      resteDu: 0,
      client: { nom: 'M. Fall' },
      lignes: [{ coutUnitaire: 600, quantiteRetournee: 0 }],
    });
    expect(vente.numero).toMatch(/^REC-\d{4}-00001$/);
    expect(vente.paiements).toMatchObject([
      { mode: 'wave', monnaie: null },
      { mode: 'especes', monnaie: 1000 },
    ]);
    expect(await stock(b.api, produitId)).toBe(8);
  });

  it('refuse une vente incohérente sans rien enregistrer', async () => {
    const b = await boutique({ modesPaiement: ['especes', 'wave', 'credit'] });
    const produitId = await enStock(b, 3);
    const essai = (reste: object, quantite = 1) =>
      b.api.post('/ventes', {
        lignes: [{ produitId, quantite }],
        paiements: especes(1000 * quantite),
        ...reste,
      });
    await essai({ paiements: especes(900) }).expect(400);
    await essai({ paiements: especes(1100) }).expect(400);
    await essai({ paiements: [], credit: true }).expect(400);
    await essai({ paiements: [{ mode: 'cheque', montant: 1000 }] }).expect(400);
    await essai({ paiements: [{ mode: 'credit', montant: 1000 }] }).expect(400);
    await essai({
      paiements: [{ mode: 'especes', montant: 1000, recu: 500 }],
    }).expect(400);
    await essai({ remiseMontant: 1000, paiements: [] }).expect(400);
    await essai({ clientId: randomUUID() }).expect(404);
    await essai({ depotId: randomUUID() }).expect(400);
    const prix = await essai({ totalAttendu: 999 }).expect(409);
    expect(prix.body).toMatchObject({ code: 'TOTAL_DIFFERENT', total: 1000 });
    const rupture = await essai({}, 4).expect(409);
    expect(rupture.body).toMatchObject({
      code: 'STOCK_INSUFFISANT',
      disponible: 3,
    });
    expect((await b.api.get('/ventes').expect(200)).body.total).toBe(0);
    expect(await stock(b.api, produitId)).toBe(3);
  });

  it('ne répète pas une vente renvoyée, même en même temps', async () => {
    const b = await boutique();
    const produitId = await enStock(b, 10);
    const corps = {
      id: randomUUID(),
      lignes: [{ produitId, quantite: 1 }],
      paiements: especes(1000),
    };
    const reponses = await Promise.all(
      Array.from({ length: 6 }, () => b.api.post('/ventes', corps)),
    );
    expect(reponses.map((r) => r.status)).toEqual(Array(6).fill(201));
    expect(
      new Set(reponses.map((r) => (r.body as Corps).numero as string)).size,
    ).toBe(1);
    expect(await stock(b.api, produitId)).toBe(9);

    // Le même identifiant chez un autre commerçant est une autre vente.
    const autre = await boutique();
    const sien = await enStock(autre, 10);
    await vendre(autre.api, {
      ...corps,
      lignes: [{ produitId: sien, quantite: 1 }],
    });
    expect(await stock(autre.api, sien)).toBe(9);
  });

  it('ne survend pas et numérote sans trou en ventes simultanées', async () => {
    const b = await boutique();
    const p1 = await enStock(b, 8);
    const p2 = await enStock(b, 100);
    const c = await client(b.api);
    const reponses = await Promise.all(
      Array.from({ length: 14 }, (_, i) => {
        const lignes = [
          { produitId: p1, quantite: 1 },
          { produitId: p2, quantite: 1 },
        ];
        return b.api.post('/ventes', {
          lignes: i % 2 ? lignes : lignes.reverse(),
          clientId: i % 3 ? c.id : undefined,
          paiements: especes(2000),
        });
      }),
    );
    expect(reponses.filter((r) => r.status === 201)).toHaveLength(8);
    expect(reponses.filter((r) => r.status === 409)).toHaveLength(6);
    expect(await stock(b.api, p1)).toBe(0);
    expect(await stock(b.api, p2)).toBe(92);
  });

  it('applique le prix du client, les paliers et les conditionnements', async () => {
    const b = await boutique();
    const produitId = await enStock(b, 500, {
      unites: [{ nom: 'carton', facteur: 12, prixVente: 11000 }],
      tarifs: [
        { niveau: 'detail', quantiteMin: 20, prix: 950 },
        { niveau: 'gros', quantiteMin: 1, prix: 900 },
      ],
    });
    const grossiste = await client(b.api, { niveau: 'gros' });
    const prix = async (ligne: object, clientId?: string) =>
      (
        await b.api
          .post('/ventes/calcul', {
            clientId,
            lignes: [{ produitId, quantite: 1, ...ligne }],
          })
          .expect(200)
      ).body.lignes[0].prixUnitaire as number;
    expect(await prix({})).toBe(1000);
    expect(await prix({ quantite: 20 })).toBe(950);
    expect(await prix({}, grossiste.id)).toBe(900);
    expect(await prix({ unite: 'carton' })).toBe(11000);
    expect(await prix({ unite: 'carton' }, grossiste.id)).toBe(10800);
    await vendre(b.api, {
      lignes: [{ produitId, quantite: 2, unite: 'carton' }],
      // Deux cartons font 24 pièces : le palier à 950 ne bat pas 11 000.
      paiements: especes(22000),
    });
    expect(await stock(b.api, produitId)).toBe(476);
  });

  it('limite les remises au plafond de chaque utilisateur', async () => {
    const b = await boutique();
    const produitId = await enStock(b, 50);
    const vendeur = await employe(app, b.api, b.role('vendeur'));
    const gerant = await employe(app, b.api, b.role('gerant'));
    const vente = (remise: object) => ({
      lignes: [{ produitId, quantite: 2, ...remise }],
    });
    const calcul = (api: Client, corps: object) =>
      api.post('/ventes/calcul', corps);
    await calcul(vendeur.api, vente({ remiseTaux: 100 })).expect(403);
    await calcul(gerant.api, vente({ remiseTaux: 5000 })).expect(200);

    await b.api
      .patch(`/utilisateurs/${gerant.id}`, { remiseMax: 1000 })
      .expect(200);
    const refus = await calcul(gerant.api, vente({ remiseTaux: 2000 }));
    expect(refus.body).toMatchObject({
      statusCode: 403,
      code: 'REMISE_MAX_DEPASSEE',
    });
    // Le plafond porte sur le cumul des remises de ligne et globale.
    await calcul(gerant.api, {
      ...vente({ remiseTaux: 800 }),
      remiseTaux: 800,
    }).expect(403);
    const ok = await calcul(gerant.api, {
      ...vente({ remiseTaux: 500 }),
      remiseMontant: 100,
    }).expect(200);
    expect(ok.body).toMatchObject({ total: 1800, remise: 200 });
  });

  it('vend à crédit, encaisse en plusieurs fois et tient le solde', async () => {
    const b = await boutique({ creditDelaiJours: 15 });
    const produitId = await enStock(b, 50);
    const c = await client(b.api, { plafondCredit: 10000 });
    const credit = (quantite: number, reste = {}) => ({
      clientId: c.id,
      lignes: [{ produitId, quantite }],
      paiements: [],
      credit: true,
      ...reste,
    });
    const solde = async () =>
      ((await b.api.get(`/clients/${c.id}`)).body as Corps).solde as number;

    await b.api
      .post('/ventes', credit(1, { echeanceLe: jour(-1) }))
      .expect(400);
    const vente = await vendre(b.api, credit(6, { paiements: especes(1000) }));
    expect(vente).toMatchObject({
      type: 'facture',
      statut: 'partielle',
      resteDu: 5000,
      echeanceLe: jour(15),
    });
    expect(await solde()).toBe(5000);

    // Deux ventes de 4 000 ensemble dépasseraient le plafond.
    const simultanees = await Promise.all([
      b.api.post('/ventes', credit(4)),
      b.api.post('/ventes', credit(4)),
    ]);
    expect(simultanees.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(simultanees.find((r) => r.status === 409)!.body).toMatchObject({
      code: 'PLAFOND_CREDIT_DEPASSE',
      disponible: 1000,
    });

    const payer = (corps: object) =>
      b.api.post(`/ventes/${vente.id}/paiements`, { mode: 'wave', ...corps });
    const trop = await payer({ montant: 5001 }).expect(409);
    expect(trop.body.resteDu).toBe(5000);
    const id = randomUUID();
    await payer({ id, montant: 2000 }).expect(201);
    await payer({ id, montant: 2000 }).expect(201);
    expect(await solde()).toBe(7000);
    const ensemble = await Promise.all(
      [3000, 3000].map((montant) => payer({ montant })),
    );
    expect(ensemble.map((r) => r.status).sort()).toEqual([201, 409]);
    expect((await b.api.get(`/ventes/${vente.id}`)).body.statut).toBe('payee');
    expect(await solde()).toBe(4000);
    await b.api.patch(`/clients/${c.id}`, { archive: true }).expect(409);
  });

  it('retourne une partie puis annule le reste, au franc près', async () => {
    const b = await boutique();
    const p1 = await enStock(b, 10, { prixVente: 333 });
    const p2 = await enStock(b, 10, { prixVente: 1000 });
    const c = await client(b.api);
    const vente = await vendre(b.api, {
      clientId: c.id,
      lignes: [
        { produitId: p1, quantite: 3 },
        { produitId: p2, quantite: 1 },
      ],
      remiseMontant: 100,
      paiements: especes(1500),
      credit: true,
    });
    expect(vente).toMatchObject({ total: 1899, resteDu: 399 });
    const retour = (corps: object) =>
      b.api.post(`/ventes/${vente.id}/avoirs`, { motif: 'Retour', ...corps });

    await retour({ lignes: [{ position: 1, quantite: 4 }] }).expect(409);
    await retour({ lignes: [{ position: 9, quantite: 1 }] }).expect(400);
    // Le retour réduit d'abord la dette.
    const a1 = await retour({ lignes: [{ position: 1, quantite: 1 }] }).expect(
      201,
    );
    expect(a1.body).toMatchObject({ total: 316, rembourse: 0 });
    expect(await stock(b.api, p1)).toBe(8);

    const sansMode = await retour({}).expect(400);
    expect(sansMode.body).toMatchObject({
      code: 'MODE_REMBOURSEMENT_REQUIS',
      rembourse: 1500,
    });
    // Double clic : une seule annulation.
    const corps = { id: randomUUID(), modeRemboursement: 'especes' };
    const [r1, r2] = await Promise.all([retour(corps), retour(corps)]);
    expect([r1.status, r2.status]).toEqual([201, 201]);
    expect(r2.body.numero).toBe(r1.body.numero);
    expect(r1.body).toMatchObject({ total: 1583, rembourse: 1500 });
    expect((await b.api.get(`/ventes/${vente.id}`)).body).toMatchObject({
      statut: 'annulee',
      avoirs: 1899,
      paye: 0,
      resteDu: 0,
    });
    expect([await stock(b.api, p1), await stock(b.api, p2)]).toEqual([10, 10]);
    await retour({ modeRemboursement: 'especes' }).expect(409);
    await b.api.post(`/ventes/${vente.id}/bon-livraison`, {}).expect(409);
  });

  it('ne remet pas en stock une marchandise abîmée', async () => {
    const b = await boutique();
    const produitId = await enStock(b, 5);
    const vente = await vendre(b.api, {
      lignes: [{ produitId, quantite: 2 }],
      paiements: especes(2000),
    });
    await b.api
      .post(`/ventes/${vente.id}/avoirs`, {
        motif: 'Cassé',
        modeRemboursement: 'wave',
        lignes: [{ position: 1, quantite: 1, reintegrer: false }],
      })
      .expect(201);
    expect(await stock(b.api, produitId)).toBe(3);
  });

  it('transforme un devis en commande puis en vente aux prix promis', async () => {
    const b = await boutique();
    const produitId = await enStock(b, 5);
    const c = await client(b.api);
    const creer = async (corps: object = {}) =>
      (
        await b.api
          .post('/devis', {
            clientId: c.id,
            lignes: [{ produitId, quantite: 2 }],
            remiseTaux: 1000,
            ...corps,
          })
          .expect(201)
      ).body as Corps;
    const devis = await creer({ valideJusquau: jour(10) });
    expect(devis).toMatchObject({ statut: 'en_cours', total: 1800 });
    expect(devis.numero).toMatch(/^DEV-/);
    expect(await stock(b.api, produitId)).toBe(5);

    await b.api.patch(`/produits/${produitId}`, { prixVente: 5000 });
    const commande = (
      await b.api.post(`/devis/${devis.id}/commande`).expect(201)
    ).body as Corps;
    expect(commande.numero).toMatch(/^BC-/);
    await b.api.post(`/devis/${devis.id}/commande`).expect(409);
    const ventes = await Promise.all(
      [1, 2].map(() =>
        b.api.post(`/devis/${commande.id}/vente`, {
          paiements: especes(1800),
        }),
      ),
    );
    expect(ventes.map((r) => r.status).sort()).toEqual([201, 409]);
    const { body } = await b.api.get(`/devis/${commande.id}`).expect(200);
    expect(body.statut).toBe('converti');
    expect(body.vente.numero).toMatch(/^FAC-/);
    expect(await stock(b.api, produitId)).toBe(3);

    const expire = await creer({ valideJusquau: jour(-1) });
    const refus = await b.api
      .post(`/devis/${expire.id}/vente`, { paiements: [] })
      .expect(409);
    expect(refus.body.code).toBe('DEVIS_EXPIRE');
    await b.api.post(`/devis/${expire.id}/annulation`).expect(200);
    const enAttente = await creer();
    await b.api.patch(`/clients/${c.id}`, { archive: true }).expect(200);
    await b.api
      .post(`/devis/${enAttente.id}/vente`, { paiements: especes(9000) })
      .expect(409);

    const { body: liste } = await b.api.get('/devis?statut=annule&type=devis');
    expect(liste.total).toBe(1);
  });

  it('suspend un panier, repris une seule fois', async () => {
    const b = await boutique();
    const produitId = await enStock(b, 5);
    const { body } = await b.api
      .post('/paniers', {
        nom: 'Boubou bleu',
        lignes: [{ produitId, quantite: 1 }],
      })
      .expect(201);
    const reprises = await Promise.all(
      [1, 2].map(() => b.api.post(`/paniers/${body.id}/reprise`)),
    );
    expect(reprises.map((r) => r.status).sort()).toEqual([200, 404]);
    const repris = reprises.find((r) => r.status === 200)!.body as Corps;
    await b.api.post('/ventes/calcul', repris.contenu as object).expect(200);
    expect((await b.api.get('/paniers')).body).toEqual([]);
  });

  it('clôture la caisse avec l’écart entre attendu et compté', async () => {
    const b = await boutique();
    const produitId = await enStock(b, 50);
    const lignes = [{ produitId, quantite: 3 }];
    const vente = await vendre(b.api, { lignes, paiements: especes(3000) });
    await vendre(b.api, {
      lignes,
      paiements: [{ mode: 'wave', montant: 3000 }],
    });
    await b.api
      .post(`/ventes/${vente.id}/avoirs`, {
        motif: 'Retour',
        modeRemboursement: 'especes',
        lignes: [{ position: 1, quantite: 1 }],
      })
      .expect(201);
    const cloturer = (corps: object) => b.api.post('/caisse/clotures', corps);
    await cloturer({ comptes: [{ mode: 'wave', montant: 1 }] }).expect(400);
    const { body } = await cloturer({
      fondDeCaisse: 5000,
      comptes: [{ mode: 'especes', montant: 6900 }],
    }).expect(201);
    expect(body).toMatchObject({
      ecart: -100,
      detail: [
        { mode: 'especes', attendu: 7000, compte: 6900, ecart: -100 },
        { mode: 'wave', attendu: 3000, compte: null, ecart: null },
      ],
    });
    expect((await b.api.get('/caisse')).body.modes).toEqual([]);
    await cloturer({ comptes: [{ mode: 'especes', montant: 0 }] }).expect(409);

    // Ventes et clôtures mêlées : chaque paiement est clôturé une seule fois.
    await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        i % 4
          ? b.api.post('/ventes', {
              lignes: [{ produitId, quantite: 1 }],
              paiements: especes(1000),
            })
          : cloturer({ comptes: [{ mode: 'especes', montant: 0 }] }),
      ),
    );
    await cloturer({ comptes: [{ mode: 'especes', montant: 0 }] });
    const { body: liste } = await b.api.get('/caisse/clotures').expect(200);
    const attendus = (liste.lignes as Corps[])
      .flatMap((c) => c.detail as Corps[])
      .reduce((s, d) => s + (d.attendu as number), 0);
    expect(attendus).toBe(7000 + 3000 + 9000);
  });

  it('filtre le journal des ventes et en donne les totaux', async () => {
    const b = await boutique();
    const produitId = await enStock(b, 50);
    const c = await client(b.api, { nom: 'Moussa Ba' });
    const lignes = [{ produitId, quantite: 1 }];
    await vendre(b.api, { lignes, paiements: especes(1000) });
    await vendre(b.api, {
      lignes,
      clientId: c.id,
      credit: true,
      paiements: [{ mode: 'wave', montant: 400 }],
    });
    const journal = async (filtre: string) =>
      (await b.api.get(`/ventes?${filtre}`).expect(200)).body as Corps;
    expect(await journal('')).toMatchObject({
      total: 2,
      totaux: { montant: 2000, paye: 1400, resteDu: 600 },
    });
    for (const [filtre, total] of [
      [`clientId=${c.id}`, 1],
      ['mode=wave', 1],
      ['mode=cheque', 0],
      ['mode=credit', 1],
      ['statut=payee', 1],
      ['statut=partielle', 1],
      ['statut=annulee', 0],
      ['recherche=moussa', 1],
      ['recherche=REC-', 1],
      [`vendeurId=${b.moi.id}`, 2],
      [`depotId=${b.depotId}`, 2],
      [`du=${jour(1)}`, 0],
      [`du=${jour(0)}&au=${jour(1)}`, 2],
    ] as const) {
      expect([filtre, (await journal(filtre)).total]).toEqual([filtre, total]);
    }
    await b.api.get('/ventes?statut=inconnu').expect(400);
  });

  it('numérote selon les préfixes choisis, tous distincts', async () => {
    const b = await boutique();
    const regler = (parametres: object) =>
      b.api.patch('/entreprise', { parametres });
    await regler({ prefixeFacture: 'REC' }).expect(400);
    await regler({ prefixeAvoir: 'PAI' }).expect(400);
    await regler({ prefixeRecu: 'TIC', numerotationAvecAnnee: false }).expect(
      200,
    );
    const produitId = await enStock(b, 5);
    const vente = await vendre(b.api, {
      lignes: [{ produitId, quantite: 1 }],
      paiements: especes(1000),
    });
    expect(vente.numero).toBe('TIC-00001');
  });

  it('respecte les droits de chaque rôle', async () => {
    const b = await boutique();
    const produitId = await enStock(b, 20);
    const { api: vendeur } = await employe(app, b.api, b.role('vendeur'));
    const { api: magasinier } = await employe(app, b.api, b.role('magasinier'));
    const corps = {
      lignes: [{ produitId, quantite: 1 }],
      paiements: especes(1000),
    };
    const vente = await vendre(vendeur, corps);
    expect(JSON.stringify(vente)).not.toContain('coutUnitaire');
    const lue = await vendeur.get(`/ventes/${vente.id}`).expect(200);
    expect(JSON.stringify(lue.body)).not.toContain('coutUnitaire');
    await vendeur
      .post(`/ventes/${vente.id}/avoirs`, { motif: 'x' })
      .expect(403);
    await vendeur.get('/caisse').expect(403);
    await vendeur.post('/clients', { nom: 'X', niveau: 'gros' }).expect(403);
    await vendeur.post('/clients', { nom: 'X', plafondCredit: 1 }).expect(403);
    await magasinier.post('/ventes', corps).expect(403);
    await magasinier.get('/ventes').expect(403);

    // Vendre sans encaisser : il faut un autre rôle que « vendeur ».
    const { body: role } = await b.api
      .post('/roles', { nom: 'Commercial', permissions: ['ventes:creer'] })
      .expect(201);
    const { api: commercial } = await employe(app, b.api, (role as Corps).id);
    await commercial.post('/ventes', corps).expect(403);
  });

  it('isole les ventes et clients de chaque entreprise', async () => {
    const a = await boutique();
    const b = await boutique();
    const produitId = await enStock(a, 5);
    const sien = await enStock(b, 5);
    const c = await client(a.api);
    const vente = await vendre(a.api, {
      clientId: c.id,
      lignes: [{ produitId, quantite: 1 }],
      paiements: [],
      credit: true,
    });
    await b.api.get(`/ventes/${vente.id}`).expect(404);
    await b.api.get(`/clients/${c.id}`).expect(404);
    await b.api
      .post(`/ventes/${vente.id}/paiements`, { mode: 'wave', montant: 1 })
      .expect(404);
    await b.api.post(`/ventes/${vente.id}/avoirs`, { motif: 'x' }).expect(404);
    const corps = { paiements: especes(1000) };
    await b.api
      .post('/ventes', { ...corps, lignes: [{ produitId, quantite: 1 }] })
      .expect(400);
    await b.api
      .post('/ventes', {
        ...corps,
        clientId: c.id,
        lignes: [{ produitId: sien, quantite: 1 }],
      })
      .expect(404);
  });

  it('un document validé ne peut pas être modifié, même par l’application', async () => {
    const appli = new Pg({ connectionString: process.env.DATABASE_URL });
    await appli.connect();
    for (const requete of [
      'UPDATE ventes SET total = 0',
      'DELETE FROM ventes',
      'UPDATE vente_lignes SET prix_unitaire = 0',
      'UPDATE paiements SET montant = 1',
      'DELETE FROM paiements',
      'UPDATE avoirs SET total = 0',
      `UPDATE devis SET lignes = '[]'`,
      'UPDATE clotures_caisse SET ecart = 0',
    ]) {
      await expect(appli.query(requete)).rejects.toThrow(/permission denied/);
    }
    await appli.end();
  });
});
