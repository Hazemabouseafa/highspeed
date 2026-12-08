import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { configureApp, configureWebSockets } from './bootstrap';
import type { AppEnv } from './config/env';

async function bootstrap(): Promise<void> {
  const logger = new Logger('Bootstrap');
  const app = await NestFactory.create(AppModule, { rawBody: true });
  configureApp(app);
  await configureWebSockets(app);

  const configService = app.get(ConfigService<AppEnv>);
  const port = configService.get('port', { infer: true }) ?? 4000;
  await app.listen(port, '0.0.0.0');
  logger.log(`Smart Fleet API listening on 0.0.0.0:${port} (prefix /api/v1)`);
}

void bootstrap();
