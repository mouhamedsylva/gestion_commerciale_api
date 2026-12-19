import {
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';
import { Facultatif, Nettoye, QuantiteOuZero } from '../commun/validation';

/** « > » sépare les niveaux dans les fichiers d'import. */
const NomCategorie = () =>
  Matches(/^[^>]*$/, { message: 'Le nom ne peut pas contenir « > »' });

export class CreerCategorieDto {
  @Nettoye()
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  @NomCategorie()
  nom: string;
  @IsOptional() @IsUUID() parentId?: string | null;
  /** Seuil d'alerte par défaut des produits de la catégorie. */
  @IsOptional() @QuantiteOuZero() seuilAlerte?: number | null;
}

export class ModifierCategorieDto {
  @Facultatif()
  @Nettoye()
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  @NomCategorie()
  nom?: string;
  @IsOptional() @IsUUID() parentId?: string | null;
  @IsOptional() @QuantiteOuZero() seuilAlerte?: number | null;
}
