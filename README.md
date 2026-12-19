# API de gestion commerciale

API REST (NestJS, PostgreSQL) de la plateforme de gestion commerciale et de stock. Lot 1 : comptes, double authentification, entreprises, utilisateurs, rôles, paramètres, état de l'abonnement et audit.

## Démarrer

Node 20 ou plus suffit : PostgreSQL est fourni par npm, sans Docker.

```bash
npm install
cp .env.example .env   # puis renseigner JWT_SECRET et CLE_CHIFFREMENT
npm run bdd            # démarre PostgreSQL (port 5433) et applique les migrations
npm run start:dev
```

Documentation interactive : http://localhost:3000/docs (désactivée en production).

| Commande | Effet |
| --- | --- |
| `npm run bdd:arreter` | Arrête PostgreSQL ; les données restent dans `.pgdata/` |
| `npm test` | Tests unitaires |
| `npm run test:e2e` | Tests de l'API sur une base temporaire |
| `npm run abonnement -- <téléphone> <plan> <mois>` | Enregistre un abonnement payé hors plateforme (provisoire, jusqu'au lot 6) |
| `npm run bdd:generer -- --name <nom>` | Crée une migration depuis `src/bdd/schema.ts` |
| `npm run bdd:migrer` | Applique les migrations en production (variables d'environnement) |

## Règles du projet

- **Isolation des entreprises.** Tout accès aux données passe par `BddService.pourEntreprise`. PostgreSQL filtre ensuite les lignes (Row-Level Security).
- **Nouvelle table.** Ajouter `tenant_id`, des clés étrangères qui incluent `tenant_id`, puis dans une migration SQL : `ENABLE ROW LEVEL SECURITY`, une politique `isolation` et les `GRANT` pour `gestion_app`. Un test e2e échoue si la protection manque.
- **Nouvelle route.** Déclarer `@Public()`, `@Connecte()` ou `@Permissions(...)`. Sans cela, l'accès est refusé.
- **Audit.** Appeler `AuditService.consigner` dans la même transaction que l'action.
- **Montants** en FCFA entiers, **taux** en points de base (1800 = 18 %).

## Connexion côté front

`/auth/inscription` et `/auth/connexion` renvoient un jeton d'accès de 15 minutes, à envoyer dans `Authorization: Bearer`. Le jeton de session (30 jours) est dans un cookie `HttpOnly`, échangé par `POST /auth/rafraichir`. Le front et l'API doivent donc partager le même domaine principal.

Réponses à traiter dans le front :

| Réponse | Signification |
| --- | --- |
| `401` avec `code: CODE_2FA_REQUIS` | Redemander la connexion en ajoutant le champ `code` |
| `402` avec `code: ABONNEMENT_EXPIRE` | Lecture seule ; `GET /auth/moi` donne le statut et les dates |

Le lien « mot de passe oublié » ouvre `FRONT_URL/reinitialiser#<jeton>`. La page envoie ce jeton à `POST /auth/mot-de-passe/reinitialiser`.

Le logo se lit avec le jeton d'accès (`GET /entreprise/logo`) : le front le charge par `fetch`, pas directement dans une balise `<img>`.

## Abonnement

Le statut se déduit des dates : essai ou période payée, puis 7 jours de grâce, puis lecture seule. Aucune donnée n'est supprimée.

## Production

`SMTP_URL`, `EMAIL_EXPEDITEUR`, `FRONT_URL` et `CLE_CHIFFREMENT` sont obligatoires. Conserver une copie de `CLE_CHIFFREMENT` : sans elle, les doubles authentifications activées ne fonctionnent plus.
