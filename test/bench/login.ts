// T049 · RNF "login < 1 s en p95" (D-021): `npm run bench:login`.
// Levanta PostgreSQL y Redis con Testcontainers, arranca la API compilada
// (`node dist/main.js`, como en producción) en otro proceso y hace logins
// concurrentes con autocannon. Falla (código 1) si el p95 supera el umbral.
//
// Variables: BENCH_SEGUNDOS (15), BENCH_CONEXIONES (10), BENCH_UMBRAL_MS (1000).
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer } from '@testcontainers/redis';
import autocannon from 'autocannon';

const SEGUNDOS = Number(process.env.BENCH_SEGUNDOS ?? 15);
const CONEXIONES = Number(process.env.BENCH_CONEXIONES ?? 10);
const UMBRAL_MS = Number(process.env.BENCH_UMBRAL_MS ?? 1000);
const USUARIOS = 20;
const PUERTO = Number(process.env.BENCH_PUERTO ?? 3901);
const CLAVE = 'clave-de-benchmark-123';

const raiz = join(import.meta.dirname, '..', '..');
const desdeDist = (ruta: string) =>
  import(pathToFileURL(join(raiz, 'dist', ruta)).href);

/** Percentil con el método del rango más cercano. */
export function percentil(valores: number[], p: number): number {
  if (valores.length === 0) return Number.NaN;
  const ordenados = [...valores].sort((a, b) => a - b);
  const indice = Math.ceil((p / 100) * ordenados.length) - 1;
  return ordenados[Math.min(Math.max(indice, 0), ordenados.length - 1)];
}

/** Espera a que la API responda /salud. */
async function esperarApi(base: string, proceso: ChildProcess): Promise<void> {
  for (let i = 0; i < 120; i++) {
    if (proceso.exitCode !== null)
      throw new Error(`la API terminó con código ${proceso.exitCode}`);
    try {
      if ((await fetch(`${base}/salud`)).ok) return;
    } catch {
      // todavía no escucha
    }
    await new Promise((ok) => setTimeout(ok, 500));
  }
  throw new Error('la API no respondió en 60 s');
}

async function main(): Promise<number> {
  console.log('Levantando PostgreSQL y Redis…');
  const [postgres, redis] = await Promise.all([
    new PostgreSqlContainer('postgres:17-alpine').start(),
    new RedisContainer('redis:8-alpine').start(),
  ]);
  try {
    const databaseUrl = postgres.getConnectionUri();
    execFileSync(
      process.execPath,
      [
        join(raiz, 'node_modules', 'prisma', 'build', 'index.js'),
        'migrate',
        'deploy',
      ],
      {
        cwd: raiz,
        env: { ...process.env, DATABASE_URL: databaseUrl },
        stdio: 'pipe',
      },
    );

    const { PrismaClient } = await desdeDist('generated/prisma/client.js');
    const { PrismaPg } = await import('@prisma/adapter-pg');
    const { hashContrasena } = await desdeDist('modules/auth/contrasenas.js');

    // Usuarios sin 2FA obligatorio: se mide el login con contraseña (CA-3.1).
    const prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: databaseUrl }),
    });
    const hash = await hashContrasena(CLAVE);
    const emails = Array.from(
      { length: USUARIOS },
      (_, i) => `bench-${i}@benchmark.innovarq`,
    );
    await prisma.usuario.createMany({
      data: emails.map((email) => ({
        email,
        nombre: 'Bench',
        apellido: 'Login',
        perfil: 'DISENADOR',
        estado: 'ACTIVA',
        passwordHash: hash,
      })),
    });
    await prisma.$disconnect();

    const api = spawn(process.execPath, [join(raiz, 'dist', 'main.js')], {
      cwd: raiz,
      stdio: ['ignore', 'ignore', 'inherit'],
      env: {
        ...process.env,
        NODE_ENV: 'test',
        PORT: String(PUERTO),
        DATABASE_URL: databaseUrl,
        REDIS_URL: redis.getConnectionUrl(),
        JWT_ACCESS_SECRET: 'secreto-de-benchmark-con-al-menos-32-caracteres',
        // Todo llega desde la misma IP: el límite por IP no es lo que se mide.
        THROTTLE_LIMITE_GENERAL: '100000000',
        THROTTLE_LIMITE_AUTH: '100000000',
        THROTTLE_LIMITE_LINK: '100000000',
      },
    });
    const base = `http://127.0.0.1:${PUERTO}/api/v1`;
    const url = `${base}/auth/login`;

    try {
      await esperarApi(base, api);
      console.log(
        `Login: ${CONEXIONES} conexiones durante ${SEGUNDOS} s contra ${url}`,
      );
      const tiempos: number[] = [];
      let siguiente = 0;
      const resultado = await new Promise<autocannon.Result>((ok, mal) => {
        const instancia = autocannon(
          {
            url,
            connections: CONEXIONES,
            duration: SEGUNDOS,
            requests: [
              {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                setupRequest: (req) => ({
                  ...req,
                  body: JSON.stringify({
                    email: emails[siguiente++ % emails.length],
                    password: CLAVE,
                  }),
                }),
              },
            ],
          },
          (error, r) => (error ? mal(error) : ok(r)),
        );
        instancia.on('response', (_cliente, _status, _bytes, ms) => {
          tiempos.push(ms);
        });
      });

      const p50 = percentil(tiempos, 50);
      const p95 = percentil(tiempos, 95);
      const p99 = percentil(tiempos, 99);
      console.log(
        [
          `Pedidos: ${tiempos.length} · ${resultado.requests.average.toFixed(1)} por segundo`,
          `Respuestas que no son 2xx: ${resultado.non2xx} · errores: ${resultado.errors} · timeouts: ${resultado.timeouts}`,
          `Latencia: p50 ${p50.toFixed(0)} ms · p95 ${p95.toFixed(0)} ms · p99 ${p99.toFixed(0)} ms`,
        ].join('\n'),
      );

      const fallas: string[] = [];
      if (tiempos.length === 0) fallas.push('no hubo respuestas');
      if (resultado.non2xx > 0 || resultado.errors > 0)
        fallas.push('hubo respuestas con error');
      if (p95 > UMBRAL_MS)
        fallas.push(`p95 de ${p95.toFixed(0)} ms supera ${UMBRAL_MS} ms`);
      if (fallas.length > 0) {
        console.error(`FALLA: ${fallas.join('; ')}`);
        return 1;
      }
      console.log(`OK: p95 por debajo de ${UMBRAL_MS} ms`);
      return 0;
    } finally {
      if (api.exitCode === null) {
        api.kill();
        await once(api, 'exit');
      }
    }
  } finally {
    await Promise.all([postgres.stop(), redis.stop()]);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exitCode = await main();
}
