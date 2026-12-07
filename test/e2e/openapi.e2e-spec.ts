import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../../src/app.module.js';
import { configurarApp } from '../../src/configurar-app.js';

describe('OpenAPI (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = configurarApp(modulo.createNestApplication({ logger: false }));
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('publica el contrato en /api/openapi.json con las rutas de la API', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/openapi.json')
      .expect(200);
    expect(res.body.openapi).toMatch(/^3\./);
    expect(res.body.info.title).toBe('API Innovarq');
    // Rutas relativas al servidor /api/v1, como en docs/plan-tecnico/api.md;
    // el cliente de la web usa /api/v1 como base.
    expect(res.body.servers).toEqual([{ url: '/api/v1' }]);
    expect(Object.keys(res.body.paths)).toEqual(
      expect.arrayContaining([
        '/salud',
        '/auth/login',
        '/usuarios',
        '/yo',
        '/permisos',
        '/auditoria',
        '/soporte/solicitudes',
      ]),
    );
    expect(res.body.components.securitySchemes.bearer).toMatchObject({
      type: 'http',
      scheme: 'bearer',
    });
  });

  it('documenta el formato de error Problema con el catálogo de códigos', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/openapi.json')
      .expect(200);
    const problema = res.body.components.schemas.Problema;
    expect(problema.required).toEqual(
      expect.arrayContaining(['type', 'title', 'status', 'codigo']),
    );
    // Enum con nombre: la web lo recibe como tipo CodigoError.
    expect(JSON.stringify(problema.properties.codigo)).toContain(
      '#/components/schemas/CodigoError',
    );
    expect(res.body.components.schemas.CodigoError.enum).toEqual(
      expect.arrayContaining(['VALIDACION', 'NO_AUTENTICADO', 'ERROR_INTERNO']),
    );
  });
});
