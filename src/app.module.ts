import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AuditModule } from './audit/audit.module';
import { AccesGuard } from './auth/acces.guard';
import { AuthModule } from './auth/auth.module';
import { BddModule } from './bdd/bdd.module';
import { ErreursBddFilter } from './commun/erreurs-bdd.filter';
import { validerEnvironnement } from './config/environnement';
import { EntrepriseModule } from './entreprise/entreprise.module';
import { MessagerieModule } from './messagerie/messagerie.module';
import { RolesModule } from './roles/roles.module';
import { UtilisateursModule } from './utilisateurs/utilisateurs.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      ignoreEnvFile: process.env.NODE_ENV === 'test',
      validate: validerEnvironnement,
    }),
    ThrottlerModule.forRoot([
      {
        ttl: 60_000,
        limit: () => Number(process.env.LIMITE_PAR_MINUTE ?? 300),
      },
    ]),
    BddModule,
    MessagerieModule,
    AuditModule,
    AuthModule,
    EntrepriseModule,
    UtilisateursModule,
    RolesModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: AccesGuard },
    { provide: APP_FILTER, useClass: ErreursBddFilter },
  ],
})
export class AppModule {}
