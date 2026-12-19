import {
  Body,
  Controller,
  Get,
  HttpCode,
  Module,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiParam, ApiProduces, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsIn } from 'class-validator';
import type { Response } from 'express';
import { MemeEnLectureSeule, Permissions, Public } from '../commun/acces';
import type { Acteur } from '../commun/acteur';
import { ActeurCourant } from '../commun/acteur';
import { Email, Facultatif } from '../commun/validation';
import { VentesModule } from '../ventes/ventes.module';
import type { FormatDemande } from './documents.service';
import { DocumentsService } from './documents.service';
import type { Genre } from './partage';
import { GENRES } from './partage';

export class FormatDto {
  /** `ticket` : largeur choisie dans les paramètres de l'entreprise. */
  @Facultatif() @IsIn(['a4', 'ticket']) format?: FormatDemande;
}

export class EnvoyerDocumentDto {
  /** Absente : adresse du client. */
  @Facultatif() @Email() a?: string;
}

const GenreParam = () =>
  Param(
    'genre',
    new ParseEnumPipe(Object.fromEntries(GENRES.map((g) => [g, g]))),
  );

function envoyerPdf(res: Response, pdf: { nom: string; contenu: Buffer }) {
  res
    .set({
      'Content-Disposition': `inline; filename="${pdf.nom}"`,
      'Cache-Control': 'private, no-store',
      'X-Robots-Tag': 'noindex',
    })
    .type('pdf')
    .send(pdf.contenu);
}

@ApiTags('Documents')
@ApiBearerAuth()
@Controller('documents')
export class DocumentsController {
  constructor(private readonly documents: DocumentsService) {}

  /** Ouvert par le client avec le lien reçu, sans compte. */
  @Get('partages/:jeton')
  @Public()
  @ApiProduces('application/pdf')
  async partage(
    @Param('jeton') jeton: string,
    @Query() { format = 'a4' }: FormatDto,
    @Res() res: Response,
  ) {
    envoyerPdf(res, await this.documents.pdfPartage(jeton, format));
  }

  @Get(':genre/:id/pdf')
  @Permissions('ventes:voir')
  @ApiParam({ name: 'genre', enum: GENRES })
  @ApiProduces('application/pdf')
  async pdf(
    @ActeurCourant() { tenantId }: Acteur,
    @GenreParam() genre: Genre,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() { format = 'a4' }: FormatDto,
    @Res() res: Response,
  ) {
    const pdf = await this.documents.pdf({ tenantId, genre, id }, format);
    envoyerPdf(res, pdf);
  }

  /** Lien public de 30 jours et lien WhatsApp prêt à ouvrir. */
  @Post(':genre/:id/partage')
  @HttpCode(200)
  @MemeEnLectureSeule()
  @Permissions('ventes:voir')
  @ApiParam({ name: 'genre', enum: GENRES })
  partager(
    @ActeurCourant() acteur: Acteur,
    @GenreParam() genre: Genre,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.documents.partager(acteur, genre, id);
  }

  @Post(':genre/:id/email')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Permissions('ventes:voir')
  @ApiParam({ name: 'genre', enum: GENRES })
  envoyer(
    @ActeurCourant() acteur: Acteur,
    @GenreParam() genre: Genre,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() { a }: EnvoyerDocumentDto,
  ) {
    return this.documents.envoyer(acteur, genre, id, a);
  }
}

@Module({
  imports: [VentesModule],
  controllers: [DocumentsController],
  providers: [DocumentsService],
})
export class DocumentsModule {}
