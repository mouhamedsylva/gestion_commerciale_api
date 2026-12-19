import {
  BadRequestException,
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
  Put,
  Query,
  Req,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { CategoriesModule } from '../categories/categories.module';
import { Permissions } from '../commun/acces';
import type { Acteur } from '../commun/acteur';
import { ActeurCourant } from '../commun/acteur';
import type { FichierRecu } from '../commun/images';
import { CORPS_FICHIER, envoyerImage, lireImage } from '../commun/images';
import { StockModule } from '../stock/stock.module';
import { EchangesService } from './echanges.service';
import {
  CreerProduitDto,
  ExportDto,
  FiltreProduitsDto,
  ImportDto,
  ModifierProduitDto,
} from './produits.dto';
import { ProduitsService } from './produits.service';

const XLSX =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const telechargement = (contenu: Buffer, nom: string) =>
  new StreamableFile(contenu, {
    type: nom.endsWith('.csv') ? 'text/csv; charset=utf-8' : XLSX,
    disposition: `attachment; filename="${nom}"`,
  });

const Fichier = (tailleMax: number) =>
  FileInterceptor('fichier', { limits: { fileSize: tailleMax, files: 1 } });

@ApiTags('Produits')
@ApiBearerAuth()
@Controller('produits')
export class ProduitsController {
  constructor(
    private readonly produits: ProduitsService,
    private readonly echanges: EchangesService,
  ) {}

  @Get()
  @Permissions('produits:voir')
  lister(@ActeurCourant() acteur: Acteur, @Query() filtre: FiltreProduitsDto) {
    return this.produits.lister(acteur, filtre);
  }

  /** Produit correspondant à un code-barres lu, et le conditionnement concerné. */
  @Get('code/:code')
  @Permissions('produits:voir')
  parCode(@ActeurCourant() acteur: Acteur, @Param('code') code: string) {
    return this.produits.parCode(acteur, code);
  }

  /** Produits actifs, au même format que l'import. */
  @Get('export')
  @Permissions('produits:exporter')
  @ApiProduces(XLSX, 'text/csv')
  async exporter(
    @ActeurCourant() acteur: Acteur,
    @Query() { format }: ExportDto,
  ) {
    return telechargement(
      await this.echanges.exporter(acteur, format),
      `produits.${format}`,
    );
  }

  @Get('import/modele')
  @Permissions('produits:importer')
  @ApiProduces(XLSX)
  async modele() {
    return telechargement(
      await this.echanges.modele(),
      'modele-import-produits.xlsx',
    );
  }

  /**
   * Excel ou CSV, 5 000 produits et 5 Mo au plus. Tout ou rien : s'il y a une
   * erreur, rien n'est enregistré et la réponse liste les lignes à corriger.
   */
  @Post('import')
  @HttpCode(200)
  @Permissions(
    'produits:importer',
    'produits:creer',
    'stock:entrer',
    'sensible:voir_prix_achat',
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody(CORPS_FICHIER)
  @UseInterceptors(Fichier(5 * 1024 * 1024))
  importer(
    @ActeurCourant() acteur: Acteur,
    @Query() options: ImportDto,
    @UploadedFile() fichier?: FichierRecu,
  ) {
    if (!fichier) throw new BadRequestException('Aucun fichier reçu');
    return this.echanges.importer(acteur, fichier.buffer, options);
  }

  @Get(':id')
  @Permissions('produits:voir')
  lire(
    @ActeurCourant() acteur: Acteur,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.produits.lire(acteur, id);
  }

  @Post()
  @Permissions('produits:creer')
  creer(@ActeurCourant() acteur: Acteur, @Body() dto: CreerProduitDto) {
    return this.produits.creer(acteur, dto);
  }

  /** Un changement de prix exige la permission `sensible:modifier_prix`. */
  @Patch(':id')
  @Permissions('produits:modifier')
  modifier(
    @ActeurCourant() acteur: Acteur,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ModifierProduitDto,
  ) {
    return this.produits.modifier(acteur, id, dto);
  }

  @Get(':id/photo')
  @Permissions('produits:voir')
  @ApiProduces('image/png', 'image/jpeg', 'image/webp')
  async lirePhoto(
    @ActeurCourant() acteur: Acteur,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    envoyerImage(req, res, await this.produits.lirePhoto(acteur, id));
  }

  /** PNG, JPEG ou WebP, 200 Ko au plus : à réduire côté front avant l'envoi. */
  @Put(':id/photo')
  @Permissions('produits:modifier')
  @ApiConsumes('multipart/form-data')
  @ApiBody(CORPS_FICHIER)
  @UseInterceptors(Fichier(200 * 1024))
  remplacerPhoto(
    @ActeurCourant() acteur: Acteur,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() fichier?: FichierRecu,
  ) {
    return this.produits.remplacerPhoto(acteur, id, lireImage(fichier));
  }

  @Delete(':id/photo')
  @HttpCode(204)
  @Permissions('produits:modifier')
  async supprimerPhoto(
    @ActeurCourant() acteur: Acteur,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.produits.supprimerPhoto(acteur, id);
  }
}

@Module({
  imports: [CategoriesModule, StockModule],
  controllers: [ProduitsController],
  providers: [ProduitsService, EchangesService],
})
export class ProduitsModule {}
