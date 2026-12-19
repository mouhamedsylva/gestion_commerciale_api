import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import type { Environnement } from '../config/environnement';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { DeuxFacteursService } from './deux-facteurs.service';
import { MotsDePasseService } from './mots-de-passe.service';
import { ReinitialisationService } from './reinitialisation.service';
import { DUREE_ACCES_S, SessionsService } from './sessions.service';

@Module({
  imports: [
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Environnement, true>) => ({
        secret: config.get('JWT_SECRET', { infer: true }),
        signOptions: { algorithm: 'HS256', expiresIn: DUREE_ACCES_S },
        verifyOptions: { algorithms: ['HS256'] },
      }),
    }),
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    SessionsService,
    MotsDePasseService,
    DeuxFacteursService,
    ReinitialisationService,
  ],
  exports: [SessionsService, MotsDePasseService],
})
export class AuthModule {}
