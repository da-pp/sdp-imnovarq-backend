import type { INestApplication } from '@nestjs/common';
import {
  DocumentBuilder,
  type OpenAPIObject,
  SwaggerModule,
} from '@nestjs/swagger';
import { Problema } from './errores/problema.js';
import { completarDocumento } from './openapi/completar.js';

export const RUTA_OPENAPI_JSON = 'api/openapi.json';
export const RUTA_DOCS = 'api/docs';

/**
 * Contrato OpenAPI de la API; de aquí genera la web su cliente tipado.
 * Las rutas son relativas al servidor `/api/v1` (docs/plan-tecnico/api.md):
 * `/salud`, `/auth/login`…
 */
export function crearDocumentoOpenApi(
  app: INestApplication,
  prefijo: string,
): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('API Innovarq')
    .setDescription(
      'API REST de Innovarq. Errores en formato RFC 9457 (`application/problem+json`) con `codigo` estable.',
    )
    .setVersion('1.0')
    .addServer(`/${prefijo}`)
    .addBearerAuth(
      { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
      'bearer',
    )
    .build();

  return completarDocumento(
    SwaggerModule.createDocument(app, config, {
      extraModels: [Problema],
      ignoreGlobalPrefix: true,
    }),
  );
}

export function publicarOpenApi(app: INestApplication, prefijo: string): void {
  SwaggerModule.setup(
    RUTA_DOCS,
    app,
    () => crearDocumentoOpenApi(app, prefijo),
    { jsonDocumentUrl: RUTA_OPENAPI_JSON },
  );
}
