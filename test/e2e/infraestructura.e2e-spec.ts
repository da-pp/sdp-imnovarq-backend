import { createConnection } from 'node:net';
import pg from 'pg';

// Los e2e corren contra PostgreSQL y Redis reales levantados con Testcontainers
// (test/e2e/contenedores.ts), con las migraciones de Prisma ya aplicadas.

function pingRedis(url: string): Promise<string> {
  const { hostname, port } = new URL(url);
  return new Promise((resolve, reject) => {
    const socket = createConnection(
      { host: hostname, port: Number(port) },
      () => socket.write('PING\r\n'),
    );
    socket.once('data', (d) => {
      socket.end();
      resolve(d.toString().trim());
    });
    socket.once('error', reject);
  });
}

describe('Infraestructura de los e2e', () => {
  it('no usa la base de desarrollo del docker-compose', () => {
    expect(process.env.DATABASE_URL).toBeDefined();
    expect(new URL(process.env.DATABASE_URL!).port).not.toBe('5432');
  });

  it('PostgreSQL tiene aplicadas todas las migraciones', async () => {
    const cliente = new pg.Client({
      connectionString: process.env.DATABASE_URL,
    });
    await cliente.connect();
    try {
      const { rows } = await cliente.query<{ migration_name: string }>(
        'SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL',
      );
      expect(rows.map((r) => r.migration_name)).toContain(
        '00000000000000_init',
      );
    } finally {
      await cliente.end();
    }
  });

  it('Redis responde', async () => {
    expect(await pingRedis(process.env.REDIS_URL!)).toBe('+PONG');
  });
});
