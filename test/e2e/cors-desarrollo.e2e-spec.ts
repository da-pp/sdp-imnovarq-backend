import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';

// La configuración se valida al importar AppModule: la variable va antes del import.
const EXTRA = 'http://192.168.1.76:3000';
process.env.CORS_ORIGENES_EXTRA = `http://127.0.0.1:3000,${EXTRA}`;
const { AppModule } = await import('../../src/app.module.js');
const { configurarApp } = await import('../../src/configurar-app.js');

const WEB = 'http://localhost:3000';

describe('CORS con orígenes extra de desarrollo (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = configurarApp(modulo.createNestApplication({ logger: false }));
    await app.init();
  });

  afterAll(async () => {
    delete process.env.CORS_ORIGENES_EXTRA;
    await app.close();
  });

  it.each([WEB, 'http://127.0.0.1:3000', EXTRA])(
    'permite %s con credenciales',
    async (origen) => {
      const res = await request(app.getHttpServer())
        .options('/api/v1/auth/login')
        .set('Origin', origen)
        .set('Access-Control-Request-Method', 'POST')
        .set('Access-Control-Request-Headers', 'content-type');
      expect(res.status).toBe(204);
      expect(res.headers['access-control-allow-origin']).toBe(origen);
      expect(res.headers['access-control-allow-credentials']).toBe('true');
    },
  );

  it('sigue rechazando otros orígenes', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/salud')
      .set('Origin', 'https://otro-sitio.com');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });
});
