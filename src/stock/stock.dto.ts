import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsIn,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { mouvementsStock } from '../bdd/schema';
import { PaginationDto } from '../commun/pagination';
import { Facultatif, Montant, Nettoye, Quantite } from '../commun/validation';
import type { TypeMouvement } from './mouvements.service';

export class LigneSortieDto {
  @IsUUID() produitId: string;
  @Quantite() quantite: number;
  /** Conditionnement (« carton ») ; absent pour l'unité de base. */
  @Facultatif() @IsString() @MaxLength(40) unite?: string;
}

export class LigneEntreeDto extends LigneSortieDto {
  /** Coût d'une unité saisie, en FCFA. Absent : coût moyen actuel. */
  @Facultatif() @Montant() coutUnitaire?: number;
}

class OperationDto {
  @IsOptional() @Nettoye() @IsString() @MaxLength(300) motif?: string | null;
}

export class EntreeDto extends OperationDto {
  @IsUUID() depotId: string;
  @IsIn(['stock_initial', 'ajustement_positif'])
  type: 'stock_initial' | 'ajustement_positif';
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => LigneEntreeDto)
  lignes: LigneEntreeDto[];
}

export class SortieDto extends OperationDto {
  @IsUUID() depotId: string;
  @IsIn(['casse', 'perte', 'usage_interne', 'ajustement_negatif'])
  type: 'casse' | 'perte' | 'usage_interne' | 'ajustement_negatif';
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => LigneSortieDto)
  lignes: LigneSortieDto[];
}

export class TransfertDto extends OperationDto {
  @IsUUID() depotSourceId: string;
  @IsUUID() depotDestinationId: string;
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => LigneSortieDto)
  lignes: LigneSortieDto[];
}

export class FiltreMouvementsDto extends PaginationDto {
  @Facultatif() @IsUUID() produitId?: string;
  @Facultatif() @IsUUID() depotId?: string;
  @Facultatif() @IsUUID() utilisateurId?: string;
  @Facultatif()
  @IsNotEmpty()
  @IsIn(mouvementsStock.type.enumValues)
  type?: TypeMouvement;
  /** Début inclus. */
  @Facultatif() @IsISO8601({ strict: true }) du?: string;
  /** Fin exclue. */
  @Facultatif() @IsISO8601({ strict: true }) au?: string;
}
