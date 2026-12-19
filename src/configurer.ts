import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import type { Environnement } from './config/environnement';

/** Réglages communs au serveur et aux tests e2e. */
export function configurer(app: NestExpressApplication) {
  const config = app.get<ConfigService<Environnement, true>>(ConfigService);
  app.set('trust proxy', config.get('PROXYS_DE_CONFIANCE', { infer: true }));
  app.setGlobalPrefix('api/v1');
  app.use(helmet());
  app.use(cookieParser());
  app.enableCors({
    origin: config.get('CORS_ORIGINES', { infer: true }),
    credentials: true,
  });
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  );
  app.enableShutdownHooks();
}
