import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Module,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Permissions } from '../commun/acces';
import type { Acteur } from '../commun/acteur';
import { ActeurCourant } from '../commun/acteur';
import { CATALOGUE } from '../permissions/catalogue';
import { CreerRoleDto, ModifierRoleDto } from './roles.dto';
import { RolesService } from './roles.service';

@ApiTags('Rôles')
@ApiBearerAuth()
@Controller('roles')
export class RolesController {
  constructor(private readonly roles: RolesService) {}

  @Get()
  @Permissions('roles:voir')
  lister(@ActeurCourant() acteur: Acteur) {
    return this.roles.lister(acteur);
  }

  /** Toutes les permissions attribuables, regroupées par module. */
  @Get('catalogue')
  @Permissions('roles:voir')
  catalogue() {
    return CATALOGUE;
  }

  @Post()
  @Permissions('roles:creer')
  creer(@ActeurCourant() acteur: Acteur, @Body() dto: CreerRoleDto) {
    return this.roles.creer(acteur, dto);
  }

  @Patch(':id')
  @Permissions('roles:modifier')
  modifier(
    @ActeurCourant() acteur: Acteur,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ModifierRoleDto,
  ) {
    return this.roles.modifier(acteur, id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @Permissions('roles:supprimer')
  async supprimer(
    @ActeurCourant() acteur: Acteur,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.roles.supprimer(acteur, id);
  }
}

@Module({ controllers: [RolesController], providers: [RolesService] })
export class RolesModule {}
