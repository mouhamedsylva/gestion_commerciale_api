# API de gestion commerciale

API REST (NestJS, PostgreSQL) de la plateforme de gestion commerciale et de stock. Lot 1 : comptes, double authentification, entreprises, utilisateurs, rôles, paramètres, état de l'abonnement et audit. Lot 2 : produits, catégories, dépôts, stock, transferts, inventaires, alertes, import et export. Lot 3 : clients, ventes, paiements, crédit, retours, devis, caisse et documents PDF.

## Démarrer

Node 20.19 ou plus suffit : PostgreSQL est fourni par npm, sans Docker.

```bash
npm install
cp .env.example .env   # puis renseigner JWT_SECRET et CLE_CHIFFREMENT
npm run bdd            # démarre PostgreSQL (port 5433) et applique les migrations
npm run start:dev
```

Documentation interactive : http://localhost:3000/docs (désactivée en production).

| Commande                                          | Effet                                                                      |
| ------------------------------------------------- | -------------------------------------------------------------------------- |
| `npm run bdd:arreter`                             | Arrête PostgreSQL ; les données restent dans `.pgdata/`                    |
| `npm test`                                        | Tests unitaires                                                            |
| `npm run test:e2e`                                | Tests de l'API sur une base temporaire                                     |
| `npm run abonnement -- <téléphone> <plan> <mois>` | Enregistre un abonnement payé hors plateforme (provisoire, jusqu'au lot 6) |
| `npm run bdd:generer -- --name <nom>`             | Crée une migration depuis `src/bdd/schema.ts`                              |
| `npm run bdd:migrer`                              | Applique les migrations en production (variables d'environnement)          |

## Règles du projet

- **Isolation des entreprises.** Tout accès aux données passe par `BddService.pourEntreprise`. PostgreSQL filtre ensuite les lignes (Row-Level Security).
- **Nouvelle table.** Ajouter `tenant_id`, des clés étrangères qui incluent `tenant_id`, puis dans une migration SQL : `ENABLE ROW LEVEL SECURITY`, une politique `isolation` et les `GRANT` pour `gestion_app`. Un test e2e échoue si la protection manque.
- **Nouvelle route.** Déclarer `@Public()`, `@Connecte()` ou `@Permissions(...)`. Sans cela, l'accès est refusé.
- **Audit.** Appeler `AuditService.consigner` dans la même transaction que l'action.
- **Montants** en FCFA entiers, **taux** en points de base (1800 = 18 %).

## Stock

- **Un seul point d'écriture.** Toute variation passe par `MouvementsService.appliquer`, dans la transaction de l'opération (vente, réception…). Il met à jour le journal, le stock du dépôt, le total et le coût moyen. Ne jamais modifier `stocks`, `stock_total` ou `cout_moyen` ailleurs.
- **Unité de base.** Le stock est compté dans l'unité de base, avec 3 décimales. `MouvementsService.convertir` traduit les conditionnements (« carton »).
- **Coût moyen.** Seule une entrée avec `coutUnitaire` le fait changer.
- **Prix d'achat.** Toute réponse qui en contient passe par `masquerCouts`.
- **Numéros de documents.** Utiliser `numeroter` dans la transaction : ni trou, ni doublon.
- **Inventaire.** L'écart est calculé au moment du comptage ; les ventes faites avant la validation sont conservées.

Import de produits : `GET /produits/import/modele` donne le modèle, `POST /produits/import?simulation=true` vérifie sans enregistrer. À la moindre erreur, rien n'est importé.

## Ventes

- **Prix.** Ils sont TTC et toujours calculés par l'API (`TarificationService`) : niveau du client, palier de quantité, conditionnement. La TVA est extraite du total. Le front affiche `POST /ventes/calcul`, puis renvoie le total dans `totalAttendu`.
- **Remises.** Il faut `sensible:accorder_remise`. Le plafond `remiseMax` de l'utilisateur porte sur la remise totale du document.
- **Documents figés.** PostgreSQL refuse de modifier une vente, un devis, un avoir ou un paiement. Toute correction passe par `POST /ventes/:id/avoirs`. Les coordonnées de l'entreprise et du client sont celles du jour du document.
- **Égalité à conserver.** `reste_du = total - avoirs - paye` (vérifiée par la base), et `clients.solde` est la somme des `reste_du` du client.
- **Pas de doublon.** Le front choisit l'`id` (UUID) d'une vente, d'un paiement, d'un avoir, d'un devis ou d'une clôture. Renvoyer la même demande après une coupure rend le document déjà créé.
- **Ordre des verrous** : devis, vente, client, produits, numéros. Le respecter évite les blocages mutuels.
- **Caisse.** Il y en a une par dépôt. Une clôture prend tous les paiements qui n'ont pas encore été clôturés, remboursements compris.

## Documents PDF

`GET /documents/:genre/:id/pdf?format=a4|ticket`, où `genre` vaut `vente`, `devis` (devis et bons de commande), `avoir`, `paiement` ou `bon-livraison`. La largeur du ticket (58 ou 80 mm) est dans les paramètres.

- `POST /documents/:genre/:id/partage` donne un lien public et un lien WhatsApp. Toute personne qui a le lien voit le document pendant 30 jours ; un lien ne se révoque pas. Changer `JWT_SECRET` les annule tous.
- `POST /documents/:genre/:id/email` envoie le PDF en pièce jointe.

Pour regarder les PDF produits par les tests : `DOSSIER_PDF=/chemin npm run test:e2e -- documents.e2e`.

## Connexion côté front

`/auth/inscription` et `/auth/connexion` renvoient un jeton d'accès de 15 minutes, à envoyer dans `Authorization: Bearer`. Le jeton de session (30 jours) est dans un cookie `HttpOnly`, échangé par `POST /auth/rafraichir`. Le front et l'API doivent donc partager le même domaine principal.

Réponses à traiter dans le front :

| Réponse                                      | Signification                                                |
| -------------------------------------------- | ------------------------------------------------------------ |
| `401` avec `code: CODE_2FA_REQUIS`           | Redemander la connexion en ajoutant le champ `code`          |
| `409` avec `code: STOCK_INSUFFISANT`         | `produitId` et `disponible` indiquent la ligne à corriger    |
| `409` avec `code: TOTAL_DIFFERENT`           | Un prix a changé ; `total` donne le nouveau montant          |
| `409` avec `code: PLAFOND_CREDIT_DEPASSE`    | `disponible` donne le crédit encore possible                 |
| `409` avec `code: PAIEMENT_TROP_ELEVE`       | `resteDu` donne le montant maximal                           |
| `409` avec `code: DEVIS_EXPIRE`              | Faire un nouveau devis                                       |
| `403` avec `code: REMISE_MAX_DEPASSEE`       | `remiseMax` donne le plafond, en points de base              |
| `400` avec `code: MODE_REMBOURSEMENT_REQUIS` | `rembourse` donne le montant à rendre ; demander le mode     |
| `402` avec `code: ABONNEMENT_EXPIRE`         | Lecture seule ; `GET /auth/moi` donne le statut et les dates |

Le lien « mot de passe oublié » ouvre `FRONT_URL/reinitialiser#<jeton>`. La page envoie ce jeton à `POST /auth/mot-de-passe/reinitialiser`.

Le logo se lit avec le jeton d'accès (`GET /entreprise/logo`) : le front le charge par `fetch`, pas directement dans une balise `<img>`.

## Abonnement

Le statut se déduit des dates : essai ou période payée, puis 7 jours de grâce, puis lecture seule. Aucune donnée n'est supprimée.

## Production

`SMTP_URL`, `EMAIL_EXPEDITEUR`, `FRONT_URL`, `API_URL` (adresse publique de l'API, pour les liens de partage) et `CLE_CHIFFREMENT` sont obligatoires. Conserver une copie de `CLE_CHIFFREMENT` : sans elle, les doubles authentifications activées ne fonctionnent plus.
