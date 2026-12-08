// T006 · CA-1.6 y RF-3: la migración de la 002 sobre una base con datos de la 001.
// Corre en un esquema propio: aplica las migraciones de la 001, carga datos como
// los dejaba la 001 (contactos con cliente_id = id del usuario cliente) y aplica
// la de la 002. La parte de datos se vuelve a correr para probar que es idempotente.
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';

const MIGRACIONES = join(import.meta.dirname, '../../prisma/migrations');
const DE_LA_002 = '20261207120000_clientes_agenda_relevamiento';

const sql = (carpeta: string) =>
  readFileSync(join(MIGRACIONES, carpeta, 'migration.sql'), 'utf8');

describe('Migración de la 002 sobre datos de la 001 (CA-1.6)', () => {
  const esquema = `migracion_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
  let db: pg.Client;

  const cliente = '11111111-1111-4111-8111-111111111111';
  const sinTelefono = '33333333-3333-4333-8333-333333333333';
  const contacto = '22222222-2222-4222-8222-222222222222';
  // Dos cuentas de la 001 con el mismo teléfono (H16).
  const dani = '44444444-4444-4444-8444-444444444444';
  const eli = '55555555-5555-4555-8555-555555555555';

  beforeAll(async () => {
    db = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    await db.query(`CREATE SCHEMA ${esquema}`);
    // citext vive en public (lo creó la migración de la base compartida).
    await db.query(`SET search_path TO ${esquema}, public`);

    const anteriores = readdirSync(MIGRACIONES)
      .filter((m) => /^\d+_/.test(m) && m < DE_LA_002)
      .sort();
    for (const m of anteriores) await db.query(sql(m));

    await db.query(`
      INSERT INTO usuarios (id, email, nombre, apellido, telefono, perfil, estado, updated_at) VALUES
        ('${cliente}', 'ana@prueba.com', 'Ana', 'Cliente', '+5491122334455', 'CLIENTE', 'ACTIVA', now()),
        ('${sinTelefono}', 'caro@prueba.com', 'Caro', 'Sin E164', '11 2233', 'CLIENTE', 'BLOQUEADA', now()),
        ('${contacto}', 'beto@prueba.com', 'Beto', 'Contacto', NULL, 'CONTACTO', 'ACTIVA', now()),
        ('${dani}', 'dani@prueba.com', 'Dani', 'Compartido', '+5491166667777', 'CLIENTE', 'ACTIVA', now()),
        ('${eli}', 'eli@prueba.com', 'Eli', 'Compartido', '+5491166667777', 'CLIENTE', 'ACTIVA', now());
      INSERT INTO contactos_adicionales (id, usuario_id, cliente_id, permiso, updated_at) VALUES
        (gen_random_uuid(), '${contacto}', '${cliente}', 'SOLO_LECTURA', now());
    `);

    await db.query(sql(DE_LA_002));
  });

  afterAll(async () => {
    await db?.query(`DROP SCHEMA IF EXISTS ${esquema} CASCADE`);
    await db?.end();
  });

  const fichas = async () =>
    (
      await db.query<{
        id: string;
        usuario_id: string;
        nombre: string;
        email: string;
        telefono_e164: string | null;
        estado: string;
      }>(
        'SELECT id, usuario_id, nombre, email, telefono_e164, estado FROM clientes ORDER BY nombre',
      )
    ).rows;

  it('cada cuenta de cliente tiene su ficha Activo con los datos que ya cargó', async () => {
    expect(await fichas()).toEqual([
      expect.objectContaining({
        usuario_id: cliente,
        nombre: 'Ana',
        email: 'ana@prueba.com',
        telefono_e164: '+5491122334455',
        estado: 'ACTIVO',
      }),
      // El teléfono que no está en E.164 no se inventa.
      expect.objectContaining({
        usuario_id: sinTelefono,
        nombre: 'Caro',
        telefono_e164: null,
        estado: 'ACTIVO',
      }),
      // Un teléfono compartido no se copia a ninguna (H16): no se elige al azar.
      expect.objectContaining({
        usuario_id: dani,
        nombre: 'Dani',
        telefono_e164: null,
        estado: 'ACTIVO',
      }),
      expect.objectContaining({
        usuario_id: eli,
        nombre: 'Eli',
        telefono_e164: null,
        estado: 'ACTIVO',
      }),
    ]);
  });

  it('el contacto adicional apunta a la ficha, con la clave foránea vigente', async () => {
    const ana = (await fichas()).find((f) => f.usuario_id === cliente)!;
    const { rows } = await db.query<{ cliente_id: string }>(
      'SELECT cliente_id FROM contactos_adicionales',
    );
    expect(rows).toEqual([{ cliente_id: ana.id }]);
    await expect(
      db.query(
        `INSERT INTO contactos_adicionales (id, usuario_id, cliente_id, permiso, updated_at)
         VALUES (gen_random_uuid(), '${contacto}', '${randomUUID()}', 'COMPLETO', now())`,
      ),
    ).rejects.toThrow(/contactos_adicionales_cliente_id_fkey/);
  });

  it('volver a correr la migración de datos no cambia nada', async () => {
    const antes = await fichas();
    const bloque = sql(DE_LA_002)
      .split('-- BEGIN migracion-fichas-001')[1]
      .split('-- END migracion-fichas-001')[0];
    await db.query(bloque);
    expect(await fichas()).toEqual(antes);
    const { rows } = await db.query<{ n: string }>(
      'SELECT count(*) AS n FROM contactos_adicionales ca JOIN clientes c ON c.id = ca.cliente_id',
    );
    expect(rows[0].n).toBe('1');
  });
});
