import {
  IsNotEmpty,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import {
  Email,
  Facultatif,
  Identifiant,
  Nettoye,
  Telephone,
} from '../commun/validation';

export class InscriptionDto {
  @Nettoye() @IsString() @IsNotEmpty() @MaxLength(120) entreprise: string;
  @Nettoye() @IsString() @IsNotEmpty() @MaxLength(120) nom: string;
  @Telephone() telephone: string;
  @Facultatif() @Email() email?: string;
  @IsString() @MinLength(8) @MaxLength(128) motDePasse: string;
}

export class ConnexionDto {
  /** Adresse e-mail ou numéro de téléphone. */
  @Identifiant() @IsString() @IsNotEmpty() @MaxLength(254) identifiant: string;
  @IsString() @IsNotEmpty() @MaxLength(128) motDePasse: string;
  /** Code de l'application ou code de secours, si la 2FA est active. */
  @Facultatif() @IsString() @MaxLength(32) code?: string;
}

export class ConnexionPinDto {
  @IsUUID() utilisateurId: string;
  @IsString() @MaxLength(6) pin: string;
  @Facultatif() @IsString() @MaxLength(32) code?: string;
}

export class ChangerMotDePasseDto {
  @IsString() @MaxLength(128) motDePasseActuel: string;
  @IsString() @MinLength(8) @MaxLength(128) nouveauMotDePasse: string;
}

export class DefinirPinDto {
  @IsString() @MaxLength(128) motDePasseActuel: string;
  @Matches(/^\d{4,6}$/, { message: 'Le code PIN doit avoir 4 à 6 chiffres' })
  pin: string;
}

export class MotDePasseOublieDto {
  /** Adresse e-mail ou numéro de téléphone. */
  @Identifiant() @IsString() @IsNotEmpty() @MaxLength(254) identifiant: string;
}

export class ReinitialiserDto {
  @IsString() @MaxLength(200) jeton: string;
  @IsString() @MinLength(8) @MaxLength(128) motDePasse: string;
}

export class Preparer2faDto {
  @IsString() @MaxLength(128) motDePasseActuel: string;
}

export class Activer2faDto {
  @IsString() @MaxLength(32) code: string;
}

export class Desactiver2faDto {
  @IsString() @MaxLength(128) motDePasseActuel: string;
  @IsString() @MaxLength(32) code: string;
}
