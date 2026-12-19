import { Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Email, Facultatif, Nettoye, Telephone } from '../commun/validation';
import type { ModePaiement, Parametres } from './parametres';
import { MODES_PAIEMENT } from './parametres';

const Prefixe = () =>
  Matches(/^[A-Z0-9]{1,8}$/, {
    message: 'Préfixe : 1 à 8 lettres majuscules ou chiffres',
  });

export class ModifierParametresDto implements Partial<Parametres> {
  @Facultatif() @IsBoolean() tvaActive?: boolean;
  /** En points de base : 1800 = 18 %. */
  @Facultatif() @IsInt() @Min(0) @Max(10000) tvaTaux?: number;
  @Facultatif()
  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique()
  @IsIn(MODES_PAIEMENT, { each: true })
  modesPaiement?: ModePaiement[];
  @Facultatif() @IsInt() @Min(0) @Max(365) creditDelaiJours?: number;
  /** En FCFA ; `null` pour aucun plafond. */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  creditPlafondDefaut?: number | null;
  @Facultatif() @IsBoolean() stockNegatifAutorise?: boolean;
  @Facultatif() @IsInt() @Min(0) @Max(1_000_000) seuilAlerteDefaut?: number;
  @Facultatif() @Prefixe() prefixeFacture?: string;
  @Facultatif() @Prefixe() prefixeDevis?: string;
  @Facultatif() @Prefixe() prefixeRecu?: string;
  @Facultatif() @Prefixe() prefixeAvoir?: string;
  @Facultatif() @IsBoolean() numerotationAvecAnnee?: boolean;
  @IsOptional()
  @Nettoye()
  @IsString()
  @MaxLength(1000)
  piedDePage?: string | null;
  @IsOptional()
  @Nettoye()
  @IsString()
  @MaxLength(500)
  coordonneesPaiement?: string | null;
  @Facultatif() @IsIn([58, 80]) largeurTicket?: 58 | 80;
}

export class ModifierEntrepriseDto {
  @Facultatif()
  @Nettoye()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  nom?: string;
  @IsOptional() @Telephone() telephone?: string | null;
  @IsOptional() @Email() email?: string | null;
  @IsOptional() @Nettoye() @IsString() @MaxLength(300) adresse?: string | null;
  @IsOptional() @Nettoye() @IsString() @MaxLength(40) ninea?: string | null;
  @IsOptional() @Nettoye() @IsString() @MaxLength(60) rccm?: string | null;
  @Facultatif()
  @IsObject()
  @ValidateNested()
  @Type(() => ModifierParametresDto)
  parametres?: ModifierParametresDto;
}
