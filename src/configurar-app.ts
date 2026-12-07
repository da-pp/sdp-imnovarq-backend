import {
  type INestApplication,
  StandardSchemaValidationPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FiltroProblema } from './common/errores/filtro-problema.js';
import { publicarOpenApi } from './common/openapi.js';
import type { ConfigTipada } from './config/configuracion.module.js';

/** Prefijo común de la API (docs/plan-tecnico/api.md). */
export const PREFIJO_API = 'api/v1';

/**
 * Configuración compartida por main.ts y los tests e2e, para que ambos
 * levanten la misma app.
 */
export function configurarApp<T extends INestApplication>(app: T): T {
  const config: ConfigTipada = app.get(ConfigService);

  app.setGlobalPrefix(PREFIJO_API);
  // Solo la web, con credenciales: el refresh token viaja en cookie httpOnly.
  app.enableCors({
    origin: [config.get('WEB_URL', { infer: true })],
    credentials: true,
  });
  app.useGlobalPipes(new StandardSchemaValidationPipe());
  app.useGlobalFilters(new FiltroProblema());
  app.enableShutdownHooks();
  publicarOpenApi(app, PREFIJO_API);
  return app;
}
