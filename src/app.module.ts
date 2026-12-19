import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AuditModule } from './audit/audit.module';
import { AccesGuard } from './auth/acces.guard';
import { AuthModule } from './auth/auth.module';
import { BddModule } from './bdd/bdd.module';
import { CategoriesModule } from './categories/categories.module';
import { ClientsModule } from './clients/clients.module';
import { ErreursBddFilter } from './commun/erreurs-bdd.filter';
import { validerEnvironnement } from './config/environnement';
import { DepotsModule } from './depots/depots.module';
import { DocumentsModule } from './documents/documents.module';
import { EntrepriseModule } from './entreprise/entreprise.module';
import { InventairesModule } from './inventaires/inventaires.module';
import { MessagerieModule } from './messagerie/messagerie.module';
import { ProduitsModule } from './produits/produits.module';
import { RolesModule } from './roles/roles.module';
import { StockModule } from './stock/stock.module';
import { UtilisateursModule } from './utilisateurs/utilisateurs.module';
import { VentesModule } from './ventes/ventes.module';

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
    DepotsModule,
    CategoriesModule,
    ProduitsModule,
    StockModule,
    InventairesModule,
    ClientsModule,
    VentesModule,
    DocumentsModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: AccesGuard },
    { provide: APP_FILTER, useClass: ErreursBddFilter },
  ],
})
export class AppModule {}
