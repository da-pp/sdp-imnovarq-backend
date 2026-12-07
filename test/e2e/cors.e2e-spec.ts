import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../../src/app.module.js';
import { configurarApp } from '../../src/configurar-app.js';

// WEB_URL no está en el entorno de los e2e: vale el valor por defecto.
const WEB = 'http://localhost:3000';

describe('CORS (e2e)', () => {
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

  it('permite a la web llamar con credenciales (cookie de refresh)', async () => {
    const res = await request(app.getHttpServer())
      .options('/api/v1/salud')
      .set('Origin', WEB)
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'authorization,content-type');
    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe(WEB);
    expect(res.headers['access-control-allow-credentials']).toBe('true');
  });

  it('no habilita otros orígenes', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/salud')
      .set('Origin', 'https://otro-sitio.com');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });
});
