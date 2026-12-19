import { Controller, Get, Global, Module, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Permissions } from '../commun/acces';
import type { Acteur } from '../commun/acteur';
import { ActeurCourant } from '../commun/acteur';
import { FiltreAuditDto } from './audit.dto';
import { AuditService } from './audit.service';

@ApiTags('Audit')
@ApiBearerAuth()
@Controller('audit')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  @Permissions('audit:voir')
  lister(@ActeurCourant() acteur: Acteur, @Query() filtre: FiltreAuditDto) {
    return this.audit.lister(acteur, filtre);
  }
}

@Global()
@Module({
  controllers: [AuditController],
  providers: [AuditService],
  exports: [AuditService],
})
export class AuditModule {}
