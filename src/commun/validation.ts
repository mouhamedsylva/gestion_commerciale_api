import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsEmail, Matches, MaxLength, ValidateIf } from 'class-validator';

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
