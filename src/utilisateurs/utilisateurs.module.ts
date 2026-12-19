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
  Put,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthModule } from '../auth/auth.module';
import { Permissions } from '../commun/acces';
import type { Acteur } from '../commun/acteur';
import { ActeurCourant } from '../commun/acteur';
import {
  CreerUtilisateurDto,
  ModifierUtilisateurDto,
  ReinitialiserMotDePasseDto,
} from './utilisateurs.dto';
import { UtilisateursService } from './utilisateurs.service';

@ApiTags('Utilisateurs')
@ApiBearerAuth()
@Controller('utilisateurs')
export class UtilisateursController {
  constructor(private readonly utilisateurs: UtilisateursService) {}

  @Get()
  @Permissions('utilisateurs:voir')
  lister(@ActeurCourant() acteur: Acteur) {
    return this.utilisateurs.lister(acteur);
  }

  @Post()
  @Permissions('utilisateurs:creer')
  creer(@ActeurCourant() acteur: Acteur, @Body() dto: CreerUtilisateurDto) {
    return this.utilisateurs.creer(acteur, dto);
  }

  /** Sert aussi à désactiver un compte : il n'est jamais supprimé. */
  @Patch(':id')
  @Permissions('utilisateurs:modifier')
  modifier(
    @ActeurCourant() acteur: Acteur,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ModifierUtilisateurDto,
  ) {
    return this.utilisateurs.modifier(acteur, id, dto);
  }

  @Put(':id/mot-de-passe')
  @HttpCode(204)
  @Permissions('utilisateurs:modifier')
  async reinitialiser(
    @ActeurCourant() acteur: Acteur,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReinitialiserMotDePasseDto,
  ) {
    await this.utilisateurs.reinitialiserMotDePasse(acteur, id, dto.motDePasse);
  }

  @Delete(':id/2fa')
  @HttpCode(204)
  @Permissions('utilisateurs:modifier')
  async retirer2fa(
    @ActeurCourant() acteur: Acteur,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.utilisateurs.retirer2fa(acteur, id);
  }
}

@Module({
  imports: [AuthModule],
  controllers: [UtilisateursController],
  providers: [UtilisateursService],
})
export class UtilisateursModule {}
