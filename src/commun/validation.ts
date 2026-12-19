import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsInt,
  IsNumber,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

/** Champ absent accepté ; contrairement à IsOptional, `null` reste refusé. */
export const Facultatif = () =>
  ValidateIf((_, valeur: unknown) => valeur !== undefined);

const normalise = (fn: (v: string) => string) =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? fn(value) : value,
  );

/** Met un numéro au format international ; +221 par défaut. */
export function normaliserTelephone(brut: string): string {
  const compact = brut.replace(/[\s.\-()]/g, '').replace(/^00/, '+');
  if (/^[37]\d{8}$/.test(compact)) return `+221${compact}`;
  if (/^221[37]\d{8}$/.test(compact)) return `+${compact}`;
  return compact;
}

const normaliserEmail = (brut: string) => brut.trim().toLowerCase();

/** Retire les espaces autour d'un texte. */
export const Nettoye = () => normalise((v) => v.trim());

/** Téléphone ou e-mail saisi à la connexion. */
export const Identifiant = () =>
  normalise((v) =>
    v.includes('@') ? normaliserEmail(v) : normaliserTelephone(v),
  );

export const Telephone = () =>
  applyDecorators(
    normalise(normaliserTelephone),
    Matches(/^\+[1-9]\d{7,14}$/, { message: 'Numéro de téléphone invalide' }),
  );

export const Email = () =>
  applyDecorators(
    normalise(normaliserEmail),
    IsEmail({}, { message: 'Adresse e-mail invalide' }),
    MaxLength(254),
  );

export const QUANTITE_MAX = 1_000_000_000;
export const MONTANT_MAX = 1_000_000_000_000;

const nombre = (decimales: number) =>
  IsNumber({ maxDecimalPlaces: decimales, allowNaN: false });

/** Quantité strictement positive, 3 décimales au plus. */
export const Quantite = () =>
  applyDecorators(nombre(3), Min(0.001), Max(QUANTITE_MAX));

export const QuantiteOuZero = () =>
  applyDecorators(nombre(3), Min(0), Max(QUANTITE_MAX));

/** Montant en FCFA entiers. */
export const Montant = () => applyDecorators(IsInt(), Min(0), Max(MONTANT_MAX));

/** Booléen passé dans l'URL : `?archives=true`. */
export const BooleenUrl = () =>
  Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  );

/** Minuscules sans accents, pour chercher « ecrou » et trouver « Écrou ». */
export const sansAccents = (texte: string) =>
  texte.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
