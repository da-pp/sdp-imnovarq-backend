import type { INestApplication, Type } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaPg } from '@prisma/adapter-pg';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../../../src/app.module.js';
import { configurarApp } from '../../../src/configurar-app.js';
import { PrismaClient } from '../../../src/generated/prisma/client.js';
import { crearDobles, type Dobles, PUERTOS } from './dobles.js';

export type Contexto = {
  app: INestApplication<App>;
  http: () => ReturnType<typeof request>;
  prisma: PrismaClient;
  dobles: Dobles;
  cerrar: () => Promise<void>;
};

/** Levanta la app completa con los puertos reemplazados por dobles. */
export async function crearAppDePrueba(
  opciones: { controladores?: Type[] } = {},
): Promise<Contexto> {
  const dobles = crearDobles();
  let constructor = Test.createTestingModule({
    imports: [AppModule],
    controllers: opciones.controladores ?? [],
  });
  for (const [clave, token] of Object.entries(PUERTOS)) {
    constructor = constructor
      .overrideProvider(token)
      .useValue(dobles[clave as keyof Dobles]);
  }
  const modulo = await constructor.compile();
  const app = configurarApp(
    modulo.createNestApplication<INestApplication<App>>({ logger: false }),
  );
  await app.init();

  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
  });

  return {
    app,
    http: () => request(app.getHttpServer()),
    prisma,
    dobles,
    cerrar: async () => {
      await prisma.$disconnect();
      await app.close();
    },
  };
}

/** Comprueba una respuesta RFC 9457 con su código de negocio. */
export function esProblema(
  res: request.Response,
  status: number,
  codigo: string,
): void {
  expect({ status: res.status, codigo: res.body?.codigo }).toEqual({
    status,
    codigo,
  });
  expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
}
