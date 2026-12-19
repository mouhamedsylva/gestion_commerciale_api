import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsIn,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { PaginationDto } from '../commun/pagination';
import { Facultatif, QuantiteOuZero } from '../commun/validation';

export class OuvrirInventaireDto {
  @IsUUID() depotId: string;
  /** Limite le comptage à une catégorie et ses sous-catégories. */
  @Facultatif() @IsUUID() categorieId?: string;
}

export class ComptageDto {
  @IsUUID() produitId: string;
  @QuantiteOuZero() quantite: number;
  /** Conditionnement compté ; absent pour l'unité de base. */
  @Facultatif() @IsString() @MaxLength(40) unite?: string;
}

export class ComptagesDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(500)
  @ArrayUnique((c: ComptageDto) => c.produitId)
  @ValidateNested({ each: true })
  @Type(() => ComptageDto)
  lignes: ComptageDto[];
}

export class FiltreLignesDto extends PaginationDto {
  @Facultatif() @IsString() @MaxLength(100) recherche?: string;
  @Facultatif()
  @IsIn(['a_compter', 'comptees', 'ecarts'])
  voir?: 'a_compter' | 'comptees' | 'ecarts';
}
