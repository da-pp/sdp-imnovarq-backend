import type { INestApplication, Type } from '@nestjs/common';
import { OutboxEvents } from '@nestjs/outbox';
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
  /** Mensajes del outbox ya entregados (la tabla los borra al entregarlos). */
  publicados: { topic: string; payload: unknown }[];
  cerrar: () => Promise<void>;
};

/**
 * Levanta la app completa con los puertos reemplazados por dobles. `reales`
 * deja la implementación real de los puertos indicados (por ejemplo, `clientes`
 * desde la spec 002, que lo implementa).
 */
export async function crearAppDePrueba(
  opciones: { controladores?: Type[]; reales?: (keyof Dobles)[] } = {},
): Promise<Contexto> {
  const dobles = crearDobles();
  let constructor = Test.createTestingModule({
    imports: [AppModule],
    controllers: opciones.controladores ?? [],
  });
  for (const [clave, token] of Object.entries(PUERTOS)) {
    if (opciones.reales?.includes(clave as keyof Dobles)) continue;
    constructor = constructor
      .overrideProvider(token)
      .useValue(dobles[clave as keyof Dobles]);
  }
  const modulo = await constructor.compile();
  const app = configurarApp(
    modulo.createNestApplication<INestApplication<App>>({
      logger: process.env.LOG_E2E ? ['error'] : false,
    }),
  );
  const publicados: Contexto['publicados'] = [];
  app.get(OutboxEvents, { strict: false }).events$.subscribe((e) => {
    if (e.type === 'published')
      publicados.push({ topic: e.message.topic, payload: e.message.payload });
  });
  await app.init();

  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
  });

  return {
    app,
    http: () => request(app.getHttpServer()),
    prisma,
    dobles,
    publicados,
    cerrar: async () => {
      await prisma.$disconnect();
      await app.close();
    },
  };
}

/** Reintenta hasta que la condición se cumpla (efectos asíncronos: outbox, colas). */
export async function esperarA<T>(
  condicion: () => Promise<T | undefined | null | false>,
  { timeoutMs = 5_000, cadaMs = 50 } = {},
): Promise<T> {
  const limite = Date.now() + timeoutMs;
  for (;;) {
    const r = await condicion();
    if (r) return r;
    if (Date.now() > limite)
      throw new Error('La condición no se cumplió a tiempo');
    await new Promise((ok) => setTimeout(ok, cadaMs));
  }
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
