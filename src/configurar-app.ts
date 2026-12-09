import {
  type INestApplication,
  StandardSchemaValidationPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Express, NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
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

  // IP real detrás del proxy inverso: límite de requests y auditoría (T037).
  const express = app.getHttpAdapter().getInstance() as Express;
  express.set('trust proxy', config.get('TRUST_PROXY', { infer: true }));
  express.disable('x-powered-by');
  app.use(cabecerasDeSeguridad());

  app.setGlobalPrefix(PREFIJO_API);
  // Solo la web (y en desarrollo sus otros orígenes), con credenciales: el refresh token viaja en cookie httpOnly.
  app.enableCors({
    origin: config.get('ORIGENES_WEB', { infer: true }),
    credentials: true,
  });
  app.useGlobalPipes(new StandardSchemaValidationPipe());
  app.useGlobalFilters(new FiltroProblema());
  app.enableShutdownHooks();
  publicarOpenApi(app, PREFIJO_API);
  return app;
}

/**
 * Cabeceras de helmet. La API solo devuelve JSON: CSP que no permite cargar ni
 * enmarcar nada. La documentación (Swagger UI) usa la CSP por defecto de helmet.
 */
function cabecerasDeSeguridad() {
  const api = helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
    },
  });
  const docs = helmet();
  return (req: Request, res: Response, next: NextFunction) =>
    (req.path.startsWith('/api/docs') ? docs : api)(req, res, next);
}
