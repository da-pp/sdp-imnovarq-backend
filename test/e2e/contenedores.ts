// Setup global de los e2e: levanta PostgreSQL y Redis con Testcontainers,
// aplica las migraciones de Prisma y comparte las URLs con los workers.
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from '@testcontainers/postgresql';
import {
  RedisContainer,
  type StartedRedisContainer,
} from '@testcontainers/redis';
import type { TestProject } from 'vitest/node';

// Mismas versiones que docker-compose.yml.
const IMAGEN_POSTGRES = 'postgres:17-alpine';
const IMAGEN_REDIS = 'redis:8-alpine';

declare module 'vitest' {
  export interface ProvidedContext {
    DATABASE_URL: string;
    REDIS_URL: string;
  }
}

let postgres: StartedPostgreSqlContainer | undefined;
let redis: StartedRedisContainer | undefined;

export async function setup(proyecto: TestProject): Promise<void> {
  [postgres, redis] = await Promise.all([
    new PostgreSqlContainer(IMAGEN_POSTGRES).start(),
    new RedisContainer(IMAGEN_REDIS).start(),
  ]);

  const databaseUrl = postgres.getConnectionUri();
  const raiz = join(import.meta.dirname, '..', '..');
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

  proyecto.provide('DATABASE_URL', databaseUrl);
  proyecto.provide('REDIS_URL', redis.getConnectionUrl());
}

export async function teardown(): Promise<void> {
  await Promise.all([postgres?.stop(), redis?.stop()]);
}
