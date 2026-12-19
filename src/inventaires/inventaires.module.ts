import {
  Body,
  Controller,
  Get,
  HttpCode,
  Module,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Permissions } from '../commun/acces';
import type { Acteur } from '../commun/acteur';
import { ActeurCourant } from '../commun/acteur';
import { PaginationDto } from '../commun/pagination';
import { StockModule } from '../stock/stock.module';
import {
  ComptagesDto,
  FiltreLignesDto,
  OuvrirInventaireDto,
} from './inventaires.dto';
import { InventairesService } from './inventaires.service';

@ApiTags('Inventaires')
@ApiBearerAuth()
@Controller('inventaires')
export class InventairesController {
  constructor(private readonly inventaires: InventairesService) {}

  @Get()
  @Permissions('stock:voir')
  lister(@ActeurCourant() acteur: Acteur, @Query() page: PaginationDto) {
    return this.inventaires.lister(acteur, page);
  }

  @Post()
  @Permissions('stock:inventorier')
  ouvrir(@ActeurCourant() acteur: Acteur, @Body() dto: OuvrirInventaireDto) {
    return this.inventaires.ouvrir(acteur, dto);
  }

  /** Avancement et valeur des écarts. */
  @Get(':id')
  @Permissions('stock:voir')
  lire(
    @ActeurCourant() acteur: Acteur,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.inventaires.lire(acteur, id);
  }

  @Get(':id/lignes')
  @Permissions('stock:voir')
  lignes(
    @ActeurCourant() acteur: Acteur,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() filtre: FiltreLignesDto,
  ) {
    return this.inventaires.lignes(acteur, id, filtre);
  }

  /** Enregistre ou remplace des quantités comptées. */
  @Put(':id/comptages')
  @Permissions('stock:inventorier')
  compter(
    @ActeurCourant() acteur: Acteur,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ComptagesDto,
  ) {
    return this.inventaires.compter(acteur, id, dto);
  }

  /** Génère les ajustements de stock à partir des écarts. */
  @Post(':id/valider')
  @HttpCode(200)
  @Permissions('stock:valider')
  valider(
    @ActeurCourant() acteur: Acteur,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.inventaires.valider(acteur, id);
  }

  @Post(':id/annuler')
  @HttpCode(204)
  @Permissions('stock:valider')
  async annuler(
    @ActeurCourant() acteur: Acteur,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.inventaires.annuler(acteur, id);
  }
}

@Module({
  imports: [StockModule],
  controllers: [InventairesController],
  providers: [InventairesService],
})
export class InventairesModule {}
