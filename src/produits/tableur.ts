import { BadRequestException } from '@nestjs/common';
import { parse } from 'csv-parse/sync';
import readXlsx from 'read-excel-file/node';
import writeXlsx from 'write-excel-file/universal';
import { sansAccents } from '../commun/validation';

export type Cellule = string | number | null;

const ZIP = Buffer.from('504b0304', 'hex');

/** Première feuille d'un fichier Excel, ou contenu d'un CSV. */
export async function lireTableau(fichier: Buffer): Promise<string[][]> {
  if (fichier.subarray(0, 4).equals(ZIP)) {
    try {
      const [feuille] = await readXlsx(fichier);
      return feuille.data.map((ligne) => ligne.map(enTexte));
    } catch {
      throw new BadRequestException('Fichier Excel illisible');
    }
  }
  const texte = decoder(fichier);
  if (texte.includes('\0')) {
    throw new BadRequestException('Envoyez un fichier Excel (.xlsx) ou CSV');
  }
  const entete = texte.split(/\r?\n/, 1)[0];
  const separateur = [';', '\t', ','].reduce((a, b) =>
    entete.split(b).length > entete.split(a).length ? b : a,
  );
  try {
    return parse(texte, {
      delimiter: separateur,
      relax_column_count: true,
      trim: true,
    });
  } catch {
    throw new BadRequestException('Fichier CSV illisible');
  }
}

/** Excel en français enregistre souvent les CSV en Windows-1252. */
function decoder(fichier: Buffer) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(fichier);
  } catch {
    return new TextDecoder('windows-1252').decode(fichier);
  }
}

function enTexte(valeur: unknown): string {
  if (typeof valeur === 'string') return valeur.trim();
  if (typeof valeur === 'number' || typeof valeur === 'boolean') {
    return String(valeur);
  }
  return valeur instanceof Date ? valeur.toISOString().slice(0, 10) : '';
}

/** Compare les titres de colonnes sans accents, casse ni ponctuation. */
export const cleTitre = (titre: string) =>
  sansAccents(titre).replace(/[^a-z0-9]/g, '');

/** « 1 500,5 FCFA » devient 1500.5 ; `null` si ce n'est pas un nombre. */
export function lireNombre(texte: string): number | null {
  const compact = texte
    .replace(/[\s\u00a0\u202f]/g, '')
    .replace(/(?:f?cfa|xof|f)$/i, '')
    .replace(',', '.');
  return /^-?\d+(\.\d+)?$/.test(compact) ? Number(compact) : null;
}

export async function ecrireXlsx(
  feuilles: { nom: string; lignes: Cellule[][] }[],
): Promise<Buffer> {
  const classeur = await writeXlsx(
    feuilles.map(({ nom, lignes: [entete = [], ...corps] }) => ({
      sheet: nom,
      data: [
        entete.map((titre) => ({
          value: String(titre ?? ''),
          fontWeight: 'bold' as const,
        })),
        ...corps,
      ],
      columns: entete.map(() => ({ width: 22 })),
    })),
  ).toArrayBuffer();
  return Buffer.from(classeur);
}

/** CSV lisible par Excel en français : point-virgule, virgule décimale, BOM. */
export function ecrireCsv(lignes: Cellule[][]): Buffer {
  const champ = (v: Cellule) => {
    if (v === null) return '';
    if (typeof v === 'number') return String(v).replace('.', ',');
    // Un texte commençant ainsi serait exécuté comme une formule.
    const sur = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
    return /[";\r\n]/.test(sur) ? `"${sur.replace(/"/g, '""')}"` : sur;
  };
  return Buffer.from(
    '\ufeff' + lignes.map((l) => l.map(champ).join(';')).join('\r\n') + '\r\n',
  );
}
