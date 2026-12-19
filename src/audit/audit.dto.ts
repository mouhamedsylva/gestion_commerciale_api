import { Type } from 'class-transformer';
import {
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
} from 'class-validator';

export class FiltreAuditDto {
  @IsOptional() @IsUUID() utilisateurId?: string;
  @IsOptional() @IsString() action?: string;
  @IsOptional() @IsString() entite?: string;
  /** Début inclus. */
  @IsOptional() @IsISO8601({ strict: true }) du?: string;
  /** Fin exclue. */
  @IsOptional() @IsISO8601({ strict: true }) au?: string;
  @Type(() => Number) @IsInt() @Min(1) @Max(100000) page: number = 1;
  @Type(() => Number) @IsInt() @Min(1) @Max(200) limite: number = 50;
}
