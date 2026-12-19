import {
  BadRequestException,
  Injectable,
  PayloadTooLargeException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { asc, inArray, isNull } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service';
import type { Tx } from '../bdd/bdd.service';
import { BddService } from '../bdd/bdd.service';
import { insererEnMasse } from '../bdd/masse';
import { categories, depots, produits } from '../bdd/schema';
import type { Acteur } from '../commun/acteur';
import { MONTANT_MAX, QUANTITE_MAX, sansAccents } from '../commun/validation';
import { voitCouts } from '../permissions/couts';
import { arrondirQuantite } from '../stock/calculs';
import { MouvementsService } from '../stock/mouvements.service';
import type { ImportDto } from './produits.dto';
import { ProduitsService, texteRecherche } from './produits.service';
import type { Cellule } from './tableur';
import {
  cleTitre,
  ecrireCsv,
  ecrireXlsx,
  lireNombre,
  lireTableau,
} from './tableur';

const LIGNES_MAX = 5000;
const ERREURS_MAX = 200;
/** Produire un fichier Excel occupe le serveur ; le CSV est bien plus léger. */
const EXPORT_XLSX_MAX = 10_000;
const SEPARATEUR = ' > ';

const COLONNES = {
  nom: 'Nom',
  reference: 'Référence',
  codeBarres: 'Code-barres',
  categorie: 'Catégorie',
  description: 'Description',
  unite: 'Unité',
  prixAchat: 'Prix d’achat',
  prixVente: 'Prix de vente',
  seuilAlerte: 'Seuil d’alerte',
  quantite: 'Quantité',
} as const;
type Colonne = keyof typeof COLONNES;

const LONGUEURS: Partial<Record<Colonne, number>> = {
  nom: 200,
  reference: 64,
  codeBarres: 64,
  description: 2000,
  unite: 40,
};

interface LigneImport {
  ligne: number;
  nom: string;
  reference: string | null;
  codeBarres: string | null;
  categorie: string[];
  description: string | null;
  unite: string;
  prixAchat: number;
  prixVente: number;
  seuilAlerte: number | null;
  quantite: number;
}

export interface ErreurImport {
  ligne: number;
  colonne: string;
  message: string;
}

@Injectable()
export class EchangesService {
  constructor(
    private readonly bdd: BddService,
    private readonly audit: AuditService,
    private readonly produitsService: ProduitsService,
    private readonly mouvements: MouvementsService,
  ) {}

  modele(): Promise<Buffer> {
    return ecrireXlsx([
      { nom: 'Produits', lignes: [Object.values(COLONNES)] },
      {
        nom: 'Aide',
        lignes: [
          ['Colonne', 'À savoir', 'Exemple'],
          ['Nom', 'Obligatoire', 'Ciment 50 kg'],
          ['Référence', 'Générée si vide ; unique', 'CIM-50'],
          ['Code-barres', 'Format texte, pour garder les zéros', '0612345678'],
          [
            'Catégorie',
            'Créée si besoin ; « > » pour un sous-niveau',
            'Matériaux > Ciment',
          ],
          ['Unité', '« pièce » si vide', 'sac'],
          ['Prix d’achat', 'En FCFA, sans décimales', 3500],
          ['Prix de vente', 'Obligatoire, en FCFA, sans décimales', 4000],
          ['Seuil d’alerte', 'Seuil de la catégorie si vide', 20],
          ['Quantité', 'Stock actuel ; 0 si vide', 150],
        ],
      },
    ]);
  }

  async exporter(acteur: Acteur, format: 'xlsx' | 'csv'): Promise<Buffer> {
    const { fiches, chemins } = await this.bdd.pourEntreprise(
      acteur.tenantId,
      async (tx) => ({
        fiches: await tx
          .select()
          .from(produits)
          .where(isNull(produits.archiveLe))
          .orderBy(asc(produits.nom), asc(produits.id)),
        chemins: await this.cheminsCategories(tx),
      }),
    );
    if (format === 'xlsx' && fiches.length > EXPORT_XLSX_MAX) {
      throw new BadRequestException(
        'Au-delà de 10 000 produits, choisissez le format CSV : il s’ouvre aussi dans Excel',
      );
    }
    const couts = voitCouts(acteur);
    const colonnes = Object.entries(COLONNES).filter(
      ([cle]) => couts || cle !== 'prixAchat',
    );
    const lignes: Cellule[][] = [
      [...colonnes.map(([, titre]) => titre), ...(couts ? ['Coût moyen'] : [])],
      ...fiches.map((p) => {
        const valeurs: Record<string, Cellule> = {
          ...p,
          archiveLe: null,
          creeLe: null,
          categorie: p.categorieId
            ? (chemins.get(p.categorieId) ?? null)
            : null,
          quantite: p.stockTotal,
        };
        return [
          ...colonnes.map(([cle]) => valeurs[cle]),
          ...(couts ? [p.coutMoyen] : []),
        ];
      }),
    ];
    return format === 'csv'
      ? ecrireCsv(lignes)
      : ecrireXlsx([{ nom: 'Produits', lignes }]);
  }

  /** Tout ou rien : à la moindre erreur, rien n'est enregistré. */
  async importer(acteur: Acteur, fichier: Buffer, options: ImportDto) {
    const { lignes, erreurs } = this.analyser(await lireTableau(fichier));
    return this.bdd.pourEntreprise(acteur.tenantId, async (tx) => {
      await this.produitsService.verrouillerCodes(tx, acteur.tenantId);
      await this.chercherDoublons(tx, lignes, erreurs);
      const depotId = await this.choisirDepot(tx, lignes, options.depotId);
      erreurs.sort((a, b) => a.ligne - b.ligne);
      const enregistrer = !erreurs.length && !options.simulation;
      if (enregistrer) await this.enregistrer(tx, acteur, lignes, depotId);
      return {
        lignes: lignes.length,
        importes: enregistrer ? lignes.length : 0,
        totalErreurs: erreurs.length,
        erreurs: erreurs.slice(0, ERREURS_MAX),
      };
    });
  }

  private analyser([entete = [], ...corps]: string[][]) {
    const titres = entete.map(cleTitre);
    const position = Object.fromEntries(
      Object.entries(COLONNES).map(([cle, titre]) => [
        cle,
        titres.indexOf(cleTitre(titre)),
      ]),
    ) as Record<Colonne, number>;
    for (const cle of ['nom', 'prixVente'] as const) {
      if (position[cle] < 0) {
        throw new BadRequestException(
          `Colonne « ${COLONNES[cle]} » absente : partez du modèle à télécharger`,
        );
      }
    }
    const remplies = corps
      .map((cellules, i) => ({ cellules, ligne: i + 2 }))
      .filter(({ cellules }) => cellules.some((c) => c !== ''));
    if (!remplies.length) throw new BadRequestException('Le fichier est vide');
    if (remplies.length > LIGNES_MAX) {
      throw new PayloadTooLargeException(
        `${LIGNES_MAX} produits au plus par fichier`,
      );
    }

    const erreurs: ErreurImport[] = [];
    const lignes = remplies.map(({ cellules, ligne }): LigneImport => {
      const signaler = (colonne: Colonne, message: string) =>
        erreurs.push({ ligne, colonne: COLONNES[colonne], message });
      const texte = (colonne: Colonne) => {
        const valeur = cellules[position[colonne]] ?? '';
        const max = LONGUEURS[colonne];
        if (max && valeur.length > max) {
          signaler(colonne, `${max} caractères au plus`);
        }
        return valeur;
      };
      const nombre = (colonne: Colonne, max: number, entier: boolean) => {
        const brut = texte(colonne);
        if (!brut) return null;
        const valeur = lireNombre(brut);
        if (valeur === null) {
          signaler(colonne, `« ${brut.slice(0, 40)} » n’est pas un nombre`);
        } else if (valeur < 0 || valeur > max) {
          signaler(colonne, 'Valeur hors limites');
        } else if (entier && !Number.isInteger(valeur)) {
          signaler(colonne, 'Montant en FCFA sans décimales');
        } else if (arrondirQuantite(valeur) !== valeur) {
          signaler(colonne, '3 décimales au plus');
        }
        return valeur;
      };

      const nom = texte('nom');
      if (!nom) signaler('nom', 'Obligatoire');
      const prixVente = nombre('prixVente', MONTANT_MAX, true);
      if (prixVente === null && !texte('prixVente')) {
        signaler('prixVente', 'Obligatoire');
      }
      const categorie = texte('categorie')
        .split('>')
        .map((n) => n.trim());
      if (categorie.length > 1 && categorie.includes('')) {
        signaler('categorie', 'Niveau vide');
      }
      if (categorie.some((n) => n.length > 80)) {
        signaler('categorie', '80 caractères au plus par niveau');
      }
      return {
        ligne,
        nom,
        reference: texte('reference') || null,
        codeBarres: texte('codeBarres') || null,
        categorie: categorie.filter(Boolean),
        description: texte('description') || null,
        unite: texte('unite') || 'pièce',
        prixAchat: nombre('prixAchat', MONTANT_MAX, true) ?? 0,
        prixVente: prixVente ?? 0,
        seuilAlerte: nombre('seuilAlerte', QUANTITE_MAX, false),
        quantite: nombre('quantite', QUANTITE_MAX, false) ?? 0,
      };
    });
    return { lignes, erreurs };
  }

  private async chercherDoublons(
    tx: Tx,
    lignes: LigneImport[],
    erreurs: ErreurImport[],
  ) {
    const references = lignes.flatMap((l) => l.reference ?? []);
    const prises = references.length
      ? await tx
          .select({ reference: produits.reference })
          .from(produits)
          .where(inArray(produits.reference, references))
      : [];
    const existants = {
      reference: new Set(prises.map((p) => p.reference)),
      codeBarres: await this.produitsService.codesPris(
        tx,
        lignes.flatMap((l) => l.codeBarres ?? []),
      ),
    };
    for (const colonne of ['reference', 'codeBarres'] as const) {
      const vus = new Map<string, number>();
      for (const l of lignes) {
        const valeur = l[colonne];
        if (!valeur) continue;
        const signaler = (message: string) =>
          erreurs.push({ ligne: l.ligne, colonne: COLONNES[colonne], message });
        if (existants[colonne].has(valeur)) {
          signaler(`« ${valeur} » est déjà utilisé par un produit`);
        } else if (vus.has(valeur)) {
          signaler(`« ${valeur} » figure déjà à la ligne ${vus.get(valeur)}`);
        } else vus.set(valeur, l.ligne);
      }
    }
  }

  private async choisirDepot(
    tx: Tx,
    lignes: LigneImport[],
    depotId: string | undefined,
  ) {
    if (depotId || !lignes.some((l) => l.quantite > 0)) return depotId;
    const actifs = await tx
      .select({ id: depots.id })
      .from(depots)
      .where(isNull(depots.archiveLe));
    if (actifs.length !== 1) {
      throw new BadRequestException('Choisissez le dépôt qui reçoit le stock');
    }
    return actifs[0].id;
  }

  private async enregistrer(
    tx: Tx,
    acteur: Acteur,
    lignes: LigneImport[],
    depotId: string | undefined,
  ) {
    const { tenantId } = acteur;
    const categorieDe = await this.creerCategories(tx, tenantId, lignes);
    const sansReference = lignes.filter((l) => !l.reference);
    const generees = await this.produitsService.genererReferences(
      tx,
      tenantId,
      sansReference.length,
      new Set(lignes.flatMap((l) => l.reference ?? [])),
    );
    const importId = randomUUID();
    const aInserer = lignes.map((l) => {
      const reference = l.reference ?? generees.pop()!;
      return {
        id: randomUUID(),
        tenantId,
        nom: l.nom,
        reference,
        codeBarres: l.codeBarres,
        categorieId: categorieDe(l.categorie),
        description: l.description,
        unite: l.unite,
        prixAchat: l.prixAchat,
        coutMoyen: l.prixAchat,
        prixVente: l.prixVente,
        seuilAlerte: l.seuilAlerte,
        recherche: texteRecherche({ ...l, reference }),
      };
    });
    await insererEnMasse(tx, produits, aInserer);
    await this.mouvements.appliquer(
      tx,
      acteur,
      lignes.flatMap((l, i) =>
        l.quantite > 0
          ? {
              produitId: aInserer[i].id,
              depotId: depotId!,
              type: 'stock_initial' as const,
              quantite: l.quantite,
              coutUnitaire: l.prixAchat,
              source: { type: 'import', id: importId },
            }
          : [],
      ),
    );
    await this.audit.consigner(tx, acteur, {
      action: 'import',
      entite: 'produit',
      entiteId: importId,
      apres: { produits: lignes.length },
    });
  }

  /** Crée les catégories manquantes et renvoie de quoi retrouver chacune. */
  private async creerCategories(
    tx: Tx,
    tenantId: string,
    lignes: LigneImport[],
  ) {
    // « Plomberie » et « plomberie » désignent la même catégorie.
    const cle = (chemin: string[]) => sansAccents(chemin.join(SEPARATEUR));
    const connues = new Map(
      [...(await this.cheminsCategories(tx))].map(([id, chemin]) => [
        sansAccents(chemin),
        id,
      ]),
    );
    for (const { categorie } of lignes) {
      let parentId: string | null = null;
      for (let n = 1; n <= categorie.length; n++) {
        const chemin = categorie.slice(0, n);
        const connue = connues.get(cle(chemin));
        if (connue) {
          parentId = connue;
        } else {
          const [creee]: { id: string }[] = await tx
            .insert(categories)
            .values({ tenantId, parentId, nom: chemin[n - 1] })
            .returning({ id: categories.id });
          parentId = creee.id;
          connues.set(cle(chemin), parentId);
        }
      }
    }
    return (chemin: string[]) =>
      chemin.length ? connues.get(cle(chemin))! : null;
  }

  private async cheminsCategories(tx: Tx) {
    const toutes = await tx.select().from(categories);
    const parId = new Map(toutes.map((c) => [c.id, c]));
    const chemin = (id: string): string => {
      const c = parId.get(id)!;
      return c.parentId ? chemin(c.parentId) + SEPARATEUR + c.nom : c.nom;
    };
    return new Map(toutes.map((c) => [c.id, chemin(c.id)]));
  }
}
