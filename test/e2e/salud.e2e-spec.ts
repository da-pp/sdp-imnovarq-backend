import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../../src/app.module.js';
import { configurarApp } from '../../src/configurar-app.js';

describe('Salud (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = configurarApp(modulo.createNestApplication());
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /api/v1/salud responde ok bajo el prefijo de la API', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/salud')
      .expect(200)
      .expect({ estado: 'ok' });
  });

  it('fuera del prefijo /api/v1 no hay rutas', async () => {
    await request(app.getHttpServer()).get('/salud').expect(404);
  });
});
