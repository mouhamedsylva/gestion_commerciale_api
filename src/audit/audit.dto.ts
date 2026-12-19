import { IsISO8601, IsOptional, IsString, IsUUID } from 'class-validator';
import { PaginationDto } from '../commun/pagination';

export class FiltreAuditDto extends PaginationDto {
  @IsOptional() @IsUUID() utilisateurId?: string;
  @IsOptional() @IsString() action?: string;
  @IsOptional() @IsString() entite?: string;
  /** Début inclus. */
  @IsOptional() @IsISO8601({ strict: true }) du?: string;
  /** Fin exclue. */
  @IsOptional() @IsISO8601({ strict: true }) au?: string;
}
