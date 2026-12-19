import {
  ArrayUnique,
  IsArray,
  IsIn,
  IsNotEmpty,
  IsString,
  MaxLength,
} from 'class-validator';
import { Facultatif, Nettoye } from '../commun/validation';
import type { Permission } from '../permissions/catalogue';
import { TOUTES_PERMISSIONS } from '../permissions/catalogue';

export class CreerRoleDto {
  @Nettoye() @IsString() @IsNotEmpty() @MaxLength(60) nom: string;
  @IsArray()
  @ArrayUnique()
  @IsIn(TOUTES_PERMISSIONS, { each: true })
  permissions: Permission[];
}

export class ModifierRoleDto {
  @Facultatif()
  @Nettoye()
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  nom?: string;
  @Facultatif()
  @IsArray()
  @ArrayUnique()
  @IsIn(TOUTES_PERMISSIONS, { each: true })
  permissions?: Permission[];
}
