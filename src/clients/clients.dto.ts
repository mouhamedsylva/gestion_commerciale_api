import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { PaginationDto } from '../commun/pagination';
import {
  BooleenUrl,
  Email,
  Facultatif,
  MONTANT_MAX,
  Nettoye,
  Telephone,
} from '../commun/validation';

const NIVEAUX = ['detail', 'demi_gros', 'gros'] as const;
type Niveau = (typeof NIVEAUX)[number];

class CoordonneesDto {
  @IsOptional() @Telephone() telephone?: string | null;
  @IsOptional() @Email() email?: string | null;
  @IsOptional() @Nettoye() @IsString() @MaxLength(300) adresse?: string | null;
  @IsOptional() @Nettoye() @IsString() @MaxLength(40) ninea?: string | null;
  @IsOptional() @Nettoye() @IsString() @MaxLength(60) rccm?: string | null;
  @IsOptional() @Nettoye() @IsString() @MaxLength(1000) notes?: string | null;
  /** Grille de prix. Autre que `detail` : exige `clients:modifier`. */
  @Facultatif() @IsIn(NIVEAUX) niveau?: Niveau;
  /** En FCFA ; `null` : plafond de l'entreprise. Exige `clients:modifier`. */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MONTANT_MAX)
  plafondCredit?: number | null;
}

export class CreerClientDto extends CoordonneesDto {
  @Nettoye() @IsString() @IsNotEmpty() @MaxLength(120) nom: string;
}

export class ModifierClientDto extends CoordonneesDto {
  @Facultatif()
  @Nettoye()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  nom?: string;
  @Facultatif() @IsBoolean() archive?: boolean;
}

export class FiltreClientsDto extends PaginationDto {
  /** Nom, téléphone ou e-mail. */
  @Facultatif() @IsString() @MaxLength(100) recherche?: string;
  @Facultatif() @BooleenUrl() @IsBoolean() archives?: boolean;
  /** Seulement ceux qui doivent de l'argent, du plus gros solde au plus petit. */
  @Facultatif() @BooleenUrl() @IsBoolean() debiteurs?: boolean;
}
