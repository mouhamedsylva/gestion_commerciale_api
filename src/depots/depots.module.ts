import {
  Body,
  ConflictException,
  Controller,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  IsBoolean,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { and, asc, eq, isNull, ne } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service';
import type { Tx } from '../bdd/bdd.service';
import { BddService } from '../bdd/bdd.service';
import { depots, entreprises, inventaires, stocks } from '../bdd/schema';
import { Connecte, Permissions } from '../commun/acces';
import type { Acteur } from '../commun/acteur';
import { ActeurCourant } from '../commun/acteur';
import { Facultatif, Nettoye } from '../commun/validation';
import { LIMITE_DEPOTS } from '../entreprise/plans';

export class CreerDepotDto {
  @Nettoye() @IsString() @IsNotEmpty() @MaxLength(80) nom: string;
  @IsOptional() @Nettoye() @IsString() @MaxLength(300) adresse?: string | null;
}

export class ModifierDepotDto {
  @Facultatif()
  @Nettoye()
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  nom?: string;
  @IsOptional() @Nettoye() @IsString() @MaxLength(300) adresse?: string | null;
  @Facultatif() @IsBoolean() archive?: boolean;
}

@Injectable()
export class DepotsService {
  constructor(
    private readonly bdd: BddService,
    private readonly audit: AuditService,
  ) {}

  lister(acteur: Acteur) {
    return this.bdd.pourEntreprise(acteur.tenantId, (tx) =>
      tx.select().from(depots).orderBy(asc(depots.nom)),
    );
  }

  creer(acteur: Acteur, dto: CreerDepotDto) {
    return this.bdd.pourEntreprise(acteur.tenantId, async (tx) => {
      await this.exigerPlaceDisponible(tx);
      const [depot] = await tx
        .insert(depots)
        .values({ ...dto, tenantId: acteur.tenantId })
        .returning();
      await this.audit.consigner(tx, acteur, {
        action: 'creation',
        entite: 'depot',
        entiteId: depot.id,
        apres: depot,
      });
      return depot;
    });
  }

  modifier(
    acteur: Acteur,
    id: string,
    { archive, ...champs }: ModifierDepotDto,
  ) {
    return this.bdd.pourEntreprise(acteur.tenantId, async (tx) => {
      await this.verrouillerPlan(tx);
      const [avant] = await tx
        .select()
        .from(depots)
        .where(eq(depots.id, id))
        .for('update');
      if (!avant) throw new NotFoundException('Dépôt introuvable');
      let { archiveLe } = avant;
      if (archive === true && !archiveLe) {
        await this.exigerArchivable(tx, id);
        archiveLe = new Date();
      } else if (archive === false && archiveLe) {
        await this.exigerPlaceDisponible(tx);
        archiveLe = null;
      }
      const [apres] = await tx
        .update(depots)
        .set({ ...champs, archiveLe })
        .where(eq(depots.id, id))
        .returning();
      await this.audit.consigner(tx, acteur, {
        action: 'modification',
        entite: 'depot',
        entiteId: id,
        avant,
        apres,
      });
      return apres;
    });
  }

  private async exigerArchivable(tx: Tx, id: string) {
    if (
      await tx.$count(
        stocks,
        and(eq(stocks.depotId, id), ne(stocks.quantite, 0)),
      )
    ) {
      throw new ConflictException(
        'Ce dépôt contient encore du stock : transférez-le d’abord',
      );
    }
    if (
      await tx.$count(
        inventaires,
        and(eq(inventaires.depotId, id), eq(inventaires.statut, 'en_cours')),
      )
    ) {
      throw new ConflictException('Un inventaire est en cours dans ce dépôt');
    }
    if ((await tx.$count(depots, isNull(depots.archiveLe))) <= 1) {
      throw new ConflictException('Gardez au moins un dépôt actif');
    }
  }

  /** Le verrou met en file les créations simultanées. */
  private async verrouillerPlan(tx: Tx) {
    const [{ plan }] = await tx
      .select({ plan: entreprises.plan })
      .from(entreprises)
      .for('update');
    return plan;
  }

  private async exigerPlaceDisponible(tx: Tx) {
    const limite = LIMITE_DEPOTS[await this.verrouillerPlan(tx)];
    if ((await tx.$count(depots, isNull(depots.archiveLe))) >= limite) {
      throw new ConflictException(
        `Votre abonnement est limité à ${limite} dépôt(s) actif(s)`,
      );
    }
  }
}

@ApiTags('Dépôts')
@ApiBearerAuth()
@Controller('depots')
export class DepotsController {
  constructor(private readonly depots: DepotsService) {}

  @Get()
  @Connecte()
  lister(@ActeurCourant() acteur: Acteur) {
    return this.depots.lister(acteur);
  }

  @Post()
  @Permissions('depots:creer')
  creer(@ActeurCourant() acteur: Acteur, @Body() dto: CreerDepotDto) {
    return this.depots.creer(acteur, dto);
  }

  /** Sert aussi à archiver un dépôt vide ou à le réactiver. */
  @Patch(':id')
  @Permissions('depots:modifier')
  modifier(
    @ActeurCourant() acteur: Acteur,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ModifierDepotDto,
  ) {
    return this.depots.modifier(acteur, id, dto);
  }
}

@Module({ controllers: [DepotsController], providers: [DepotsService] })
export class DepotsModule {}
