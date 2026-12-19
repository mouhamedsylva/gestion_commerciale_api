import { applyDecorators } from '@nestjs/common';
import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { Email, Facultatif, Nettoye, Telephone } from '../commun/validation';

/** En points de base (1000 = 10 %) ; `null` : sans plafond. */
const RemiseMax = () =>
  applyDecorators(IsOptional(), IsInt(), Min(0), Max(10000));

export class CreerUtilisateurDto {
  @Nettoye() @IsString() @IsNotEmpty() @MaxLength(120) nom: string;
  /** Téléphone ou e-mail : l'un des deux est obligatoire. */
  @Facultatif() @Telephone() telephone?: string;
  @Facultatif() @Email() email?: string;
  @IsUUID() roleId: string;
  @IsString() @MinLength(8) @MaxLength(128) motDePasse: string;
  @RemiseMax() remiseMax?: number | null;
}

export class ModifierUtilisateurDto {
  @Facultatif()
  @Nettoye()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  nom?: string;
  /** `null` efface la valeur. */
  @IsOptional() @Telephone() telephone?: string | null;
  /** `null` efface la valeur. */
  @IsOptional() @Email() email?: string | null;
  @Facultatif() @IsUUID() roleId?: string;
  @Facultatif() @IsIn(['actif', 'desactive']) statut?: 'actif' | 'desactive';
  @RemiseMax() remiseMax?: number | null;
}

export class ReinitialiserMotDePasseDto {
  @IsString() @MinLength(8) @MaxLength(128) motDePasse: string;
}
