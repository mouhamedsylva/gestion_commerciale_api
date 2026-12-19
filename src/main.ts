import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import type { Environnement } from './config/environnement';
import { configurer } from './configurer';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  configurer(app);
  const config = app.get<ConfigService<Environnement, true>>(ConfigService);
  if (config.get('NODE_ENV', { infer: true }) !== 'production') {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .setTitle('Gestion commerciale')
        .setVersion('1')
        .addBearerAuth()
        .build(),
    );
    SwaggerModule.setup('docs', app, document);
  }
  await app.listen(config.get('PORT', { infer: true }));
}
void bootstrap();
