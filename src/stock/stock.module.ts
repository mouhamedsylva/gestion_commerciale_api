import {
  Body,
  Controller,
  Get,
  Module,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Permissions } from '../commun/acces';
import type { Acteur } from '../commun/acteur';
import { ActeurCourant } from '../commun/acteur';
import { PaginationDto } from '../commun/pagination';
import { MouvementsService } from './mouvements.service';
import {
  EntreeDto,
  FiltreMouvementsDto,
  SortieDto,
  TransfertDto,
} from './stock.dto';
import { StockService } from './stock.service';

@ApiTags('Stock')
@ApiBearerAuth()
@Controller('stock')
export class StockController {
  constructor(private readonly stock: StockService) {}

  /** Nombre de produits sous le seuil, ruptures et valeur du stock. */
  @Get('resume')
  @Permissions('stock:voir')
  resume(@ActeurCourant() acteur: Acteur) {
    return this.stock.resume(acteur);
  }

  @Get('mouvements')
  @Permissions('stock:voir')
  journal(
    @ActeurCourant() acteur: Acteur,
    @Query() filtre: FiltreMouvementsDto,
  ) {
    return this.stock.journal(acteur, filtre);
  }

  /** Les ajustements exigent un motif et `sensible:ajuster_stock`. */
  @Post('entrees')
  @Permissions('stock:entrer')
  entrer(@ActeurCourant() acteur: Acteur, @Body() dto: EntreeDto) {
    return this.stock.entrer(acteur, dto);
  }

  /** Les ajustements exigent un motif et `sensible:ajuster_stock`. */
  @Post('sorties')
  @Permissions('stock:sortir')
  sortir(@ActeurCourant() acteur: Acteur, @Body() dto: SortieDto) {
    return this.stock.sortir(acteur, dto);
  }

  @Get('transferts')
  @Permissions('stock:voir')
  listerTransferts(
    @ActeurCourant() acteur: Acteur,
    @Query() page: PaginationDto,
  ) {
    return this.stock.listerTransferts(acteur, page);
  }

  @Get('transferts/:id')
  @Permissions('stock:voir')
  lireTransfert(
    @ActeurCourant() acteur: Acteur,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.stock.lireTransfert(acteur, id);
  }

  @Post('transferts')
  @Permissions('stock:sortir', 'stock:entrer')
  transferer(@ActeurCourant() acteur: Acteur, @Body() dto: TransfertDto) {
    return this.stock.transferer(acteur, dto);
  }
}

@Module({
  controllers: [StockController],
  providers: [StockService, MouvementsService],
  exports: [MouvementsService],
})
export class StockModule {}
