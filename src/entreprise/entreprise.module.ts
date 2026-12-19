import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Module,
  Patch,
  Put,
  Req,
  Res,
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
import { Connecte, Permissions } from '../commun/acces';
import type { Acteur } from '../commun/acteur';
import { ActeurCourant } from '../commun/acteur';
import { ModifierEntrepriseDto } from './entreprise.dto';
import { EntrepriseService } from './entreprise.service';
import { LogoService, TAILLE_MAX_LOGO } from './logo.service';

@ApiTags('Entreprise')
@ApiBearerAuth()
@Controller('entreprise')
export class EntrepriseController {
  constructor(
    private readonly entreprise: EntrepriseService,
    private readonly logo: LogoService,
  ) {}

  @Get()
  @Connecte()
  lire(@ActeurCourant() acteur: Acteur) {
    return this.entreprise.lire(acteur);
  }

  @Patch()
  @Permissions('entreprise:modifier')
  modifier(
    @ActeurCourant() acteur: Acteur,
    @Body() dto: ModifierEntrepriseDto,
  ) {
    return this.entreprise.modifier(acteur, dto);
  }

  @Get('logo')
  @Connecte()
  @ApiProduces('image/png', 'image/jpeg', 'image/webp')
  async lireLogo(
    @ActeurCourant() acteur: Acteur,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const logo = await this.logo.lire(acteur);
    res.set({ ETag: `"${logo.empreinte}"`, 'Cache-Control': 'private' });
    if (req.fresh) return res.status(304).end();
    res.type(logo.type).send(logo.contenu);
  }

  /** PNG, JPEG ou WebP, 500 Ko au plus. */
  @Put('logo')
  @Permissions('entreprise:modifier')
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['fichier'],
      properties: { fichier: { type: 'string', format: 'binary' } },
    },
  })
  @UseInterceptors(
    FileInterceptor('fichier', {
      limits: { fileSize: TAILLE_MAX_LOGO, files: 1 },
    }),
  )
  remplacerLogo(
    @ActeurCourant() acteur: Acteur,
    @UploadedFile() fichier?: { buffer: Buffer },
  ) {
    return this.logo.remplacer(acteur, fichier?.buffer);
  }

  @Delete('logo')
  @HttpCode(204)
  @Permissions('entreprise:modifier')
  async supprimerLogo(@ActeurCourant() acteur: Acteur) {
    await this.logo.supprimer(acteur);
  }
}

@Module({
  controllers: [EntrepriseController],
  providers: [EntrepriseService, LogoService],
})
export class EntrepriseModule {}
