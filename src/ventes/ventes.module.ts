import {
  Body,
  Controller,
  Get,
  HttpCode,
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
import { StockModule } from '../stock/stock.module';
import { AvoirsService } from './avoirs.service';
import { CloturesService } from './clotures.service';
import { DevisService } from './devis.service';
import { LectureService } from './lecture.service';
import { PaiementsService } from './paiements.service';
import { PaniersService } from './paniers.service';
import { TarificationService } from './tarification.service';
import {
  AvoirDto,
  CaisseDto,
  CloturerDto,
  CreerDevisDto,
  EncaisserDto,
  FiltreCloturesDto,
  FiltreDevisDto,
  FiltreVentesDto,
  LivrerDto,
  PanierDto,
  SuspendrePanierDto,
  VendreDevisDto,
  VenteDto,
} from './ventes.dto';
import { VentesService } from './ventes.service';

@ApiTags('Ventes')
@ApiBearerAuth()
@Controller('ventes')
export class VentesController {
  constructor(
    private readonly ventes: VentesService,
    private readonly lecture: LectureService,
    private readonly paiements: PaiementsService,
    private readonly avoirs: AvoirsService,
  ) {}

  @Get()
  @Permissions('ventes:voir')
  lister(@ActeurCourant() acteur: Acteur, @Query() filtre: FiltreVentesDto) {
    return this.lecture.lister(acteur, filtre);
  }

  /** Chiffre un panier sans rien enregistrer. */
  @Post('calcul')
  @HttpCode(200)
  @Permissions('ventes:creer')
  calculer(@ActeurCourant() acteur: Acteur, @Body() dto: PanierDto) {
    return this.ventes.calculer(acteur, dto);
  }

  /** Encaisser exige aussi `ventes:encaisser`. */
  @Post()
  @Permissions('ventes:creer')
  vendre(@ActeurCourant() acteur: Acteur, @Body() dto: VenteDto) {
    return this.ventes.vendre(acteur, dto);
  }

  @Get(':id')
  @Permissions('ventes:voir')
  lire(
    @ActeurCourant() acteur: Acteur,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.lecture.lire(acteur, id);
  }

  @Post(':id/paiements')
  @Permissions('paiements:creer')
  encaisser(
    @ActeurCourant() acteur: Acteur,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: EncaisserDto,
  ) {
    return this.paiements.encaisser(acteur, id, dto);
  }

  /** Retour partiel, ou annulation complète si `lignes` est absent. */
  @Post(':id/avoirs')
  @Permissions('sensible:annuler_vente')
  rembourser(
    @ActeurCourant() acteur: Acteur,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AvoirDto,
  ) {
    return this.avoirs.creer(acteur, id, dto);
  }

  /** Renvoie le bon existant si la vente en a déjà un. */
  @Post(':id/bon-livraison')
  @Permissions('ventes:creer')
  livrer(
    @ActeurCourant() acteur: Acteur,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: LivrerDto,
  ) {
    return this.ventes.livrer(acteur, id, dto.adresse);
  }
}

@ApiTags('Ventes')
@ApiBearerAuth()
@Controller('avoirs')
export class AvoirsController {
  constructor(private readonly avoirs: AvoirsService) {}

  @Get(':id')
  @Permissions('ventes:voir')
  lire(
    @ActeurCourant() acteur: Acteur,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.avoirs.lire(acteur, id);
  }
}

@ApiTags('Devis et commandes')
@ApiBearerAuth()
@Controller('devis')
export class DevisController {
  constructor(private readonly devis: DevisService) {}

  @Get()
  @Permissions('ventes:voir')
  lister(@ActeurCourant() acteur: Acteur, @Query() filtre: FiltreDevisDto) {
    return this.devis.lister(acteur, filtre);
  }

  @Post()
  @Permissions('ventes:creer')
  creer(@ActeurCourant() acteur: Acteur, @Body() dto: CreerDevisDto) {
    return this.devis.creer(acteur, dto);
  }

  @Get(':id')
  @Permissions('ventes:voir')
  lire(
    @ActeurCourant() acteur: Acteur,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.devis.lire(acteur, id);
  }

  @Post(':id/annulation')
  @HttpCode(200)
  @Permissions('ventes:creer')
  annuler(
    @ActeurCourant() acteur: Acteur,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.devis.annuler(acteur, id);
  }

  /** Transforme le devis en bon de commande client. */
  @Post(':id/commande')
  @Permissions('ventes:creer')
  commander(
    @ActeurCourant() acteur: Acteur,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.devis.commander(acteur, id);
  }

  /** Transforme le devis ou la commande en vente, aux prix promis. */
  @Post(':id/vente')
  @Permissions('ventes:creer')
  vendre(
    @ActeurCourant() acteur: Acteur,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: VendreDevisDto,
  ) {
    return this.devis.vendre(acteur, id, dto);
  }
}

@ApiTags('Paniers en attente')
@ApiBearerAuth()
@Controller('paniers')
export class PaniersController {
  constructor(private readonly paniers: PaniersService) {}

  @Get()
  @Permissions('ventes:creer')
  lister(@ActeurCourant() acteur: Acteur) {
    return this.paniers.lister(acteur);
  }

  @Post()
  @Permissions('ventes:creer')
  suspendre(@ActeurCourant() acteur: Acteur, @Body() dto: SuspendrePanierDto) {
    return this.paniers.suspendre(acteur, dto);
  }

  /** Rend le contenu du panier et le retire de la liste. */
  @Post(':id/reprise')
  @HttpCode(200)
  @Permissions('ventes:creer')
  reprendre(
    @ActeurCourant() acteur: Acteur,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.paniers.reprendre(acteur, id);
  }
}

@ApiTags('Caisse')
@ApiBearerAuth()
@Controller('caisse')
export class CaisseController {
  constructor(private readonly clotures: CloturesService) {}

  /** Montants attendus depuis la dernière clôture. */
  @Get()
  @Permissions('ventes:cloturer')
  enCours(@ActeurCourant() acteur: Acteur, @Query() { depotId }: CaisseDto) {
    return this.clotures.enCours(acteur, depotId);
  }

  @Get('clotures')
  @Permissions('ventes:cloturer')
  lister(@ActeurCourant() acteur: Acteur, @Query() filtre: FiltreCloturesDto) {
    return this.clotures.lister(acteur, filtre);
  }

  @Post('clotures')
  @Permissions('ventes:cloturer')
  cloturer(@ActeurCourant() acteur: Acteur, @Body() dto: CloturerDto) {
    return this.clotures.cloturer(acteur, dto);
  }
}

@Module({
  imports: [StockModule],
  controllers: [
    VentesController,
    AvoirsController,
    DevisController,
    PaniersController,
    CaisseController,
  ],
  providers: [
    VentesService,
    LectureService,
    TarificationService,
    PaiementsService,
    AvoirsService,
    DevisService,
    PaniersService,
    CloturesService,
  ],
  exports: [LectureService],
})
export class VentesModule {}
