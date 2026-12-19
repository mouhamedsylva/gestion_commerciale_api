import {
  Body,
  Controller,
  Get,
  Module,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Permissions } from '../commun/acces';
import type { Acteur } from '../commun/acteur';
import { ActeurCourant } from '../commun/acteur';
import {
  CreerClientDto,
  FiltreClientsDto,
  ModifierClientDto,
} from './clients.dto';
import { ClientsService } from './clients.service';

@ApiTags('Clients')
@ApiBearerAuth()
@Controller('clients')
export class ClientsController {
  constructor(private readonly clients: ClientsService) {}

  @Get()
  @Permissions('clients:voir')
  lister(@ActeurCourant() acteur: Acteur, @Query() filtre: FiltreClientsDto) {
    return this.clients.lister(acteur, filtre);
  }

  @Get(':id')
  @Permissions('clients:voir')
  lire(
    @ActeurCourant() acteur: Acteur,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.clients.lire(acteur, id);
  }

  @Post()
  @Permissions('clients:creer')
  creer(@ActeurCourant() acteur: Acteur, @Body() dto: CreerClientDto) {
    return this.clients.creer(acteur, dto);
  }

  /** Sert aussi à archiver un client sans dette ou à le réactiver. */
  @Patch(':id')
  @Permissions('clients:modifier')
  modifier(
    @ActeurCourant() acteur: Acteur,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ModifierClientDto,
  ) {
    return this.clients.modifier(acteur, id, dto);
  }
}

@Module({ controllers: [ClientsController], providers: [ClientsService] })
export class ClientsModule {}
