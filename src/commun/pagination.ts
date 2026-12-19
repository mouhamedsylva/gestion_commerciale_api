import { Type } from 'class-transformer';
import { IsInt, Max, Min } from 'class-validator';

export class PaginationDto {
  @Type(() => Number) @IsInt() @Min(1) @Max(100_000) page: number = 1;
  @Type(() => Number) @IsInt() @Min(1) @Max(200) limite: number = 50;
}

export const decalage = (p: PaginationDto) => (p.page - 1) * p.limite;
