import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { AppModule } from './app.module.js';
import type { ConfigTipada } from './config/configuracion.module.js';
import { configurarApp } from './configurar-app.js';

const app = configurarApp(await NestFactory.create(AppModule));
const config: ConfigTipada = app.get(ConfigService);
await app.listen(config.get('PORT', { infer: true }));
