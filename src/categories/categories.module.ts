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
import { CreerCategorieDto, ModifierCategorieDto } from './categories.dto';
import { CategoriesService } from './categories.service';

@ApiTags('Catégories')
@ApiBearerAuth()
@Controller('categories')
export class CategoriesController {
  constructor(private readonly categories: CategoriesService) {}

  @Get()
  @Permissions('produits:voir')
  lister(@ActeurCourant() acteur: Acteur) {
    return this.categories.lister(acteur);
  }

  @Post()
  @Permissions('produits:creer')
  creer(@ActeurCourant() acteur: Acteur, @Body() dto: CreerCategorieDto) {
    return this.categories.creer(acteur, dto);
  }

  @Patch(':id')
  @Permissions('produits:modifier')
  modifier(
    @ActeurCourant() acteur: Acteur,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ModifierCategorieDto,
  ) {
    return this.categories.modifier(acteur, id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @Permissions('produits:modifier')
  async supprimer(
    @ActeurCourant() acteur: Acteur,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.categories.supprimer(acteur, id);
  }
}

@Module({
  controllers: [CategoriesController],
  providers: [CategoriesService],
  exports: [CategoriesService],
})
export class CategoriesModule {}
