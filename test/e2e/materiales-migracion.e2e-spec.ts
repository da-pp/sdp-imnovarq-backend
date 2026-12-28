// Spec 009, T005 · CA-1.4: los pedidos que cargó la 007 pasan a ser pedidos de
// la 009. Esquema propio: aplica las migraciones hasta la 008, carga un pedido
// como lo dejaba la 007 (sin claves foráneas, para no armar toda la obra) y
// aplica la de la 009.
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';

const MIGRACIONES = join(import.meta.dirname, '../../prisma/migrations');
const DE_LA_009 = '20261228010000_materiales_entregas';

const sql = (carpeta: string) =>
  readFileSync(join(MIGRACIONES, carpeta, 'migration.sql'), 'utf8');

describe('Migración de la 009 sobre pedidos de la 007 (CA-1.4)', () => {
  const esquema = `migracion_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
  let db: pg.Client;

  const obra = '11111111-1111-4111-8111-111111111111';
  const tarea = '22222222-2222-4222-8222-222222222222';
  const asignacion = '33333333-3333-4333-8333-333333333333';
  const contratista = '44444444-4444-4444-8444-444444444444';
  const conUnidad = '55555555-5555-4555-8555-555555555555';
  const sinUnidad = '66666666-6666-4666-8666-666666666666';

  beforeAll(async () => {
    db = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    await db.query(`CREATE SCHEMA ${esquema}`);
    await db.query(`SET search_path TO ${esquema}, public`);
    const anteriores = readdirSync(MIGRACIONES)
      .filter((m) => /^\d+_/.test(m) && m < DE_LA_009)
      .sort();
    for (const m of anteriores) await db.query(sql(m));

    // Sin claves foráneas: solo interesa la forma de los pedidos.
    await db.query(`SET session_replication_role = replica`);
    await db.query(`
      INSERT INTO obras (id, nombre, cliente_id, presupuesto_id, meses_garantia, updated_at)
        VALUES ('${obra}', 'Casa', gen_random_uuid(), gen_random_uuid(), 12, now());
      INSERT INTO tareas (id, obra_id, titulo, etapa_id, orden, updated_at)
        VALUES ('${tarea}', '${obra}', 'Pintura', gen_random_uuid(), 1, now());
      INSERT INTO asignaciones_tarea (id, tarea_id, contratista_id, enviada_por, updated_at)
        VALUES ('${asignacion}', '${tarea}', '${contratista}', gen_random_uuid(), now());
      INSERT INTO pedidos_material_tarea (id, asignacion_id, tarea_id, material, cantidad, unidad, fecha_necesaria, updated_at) VALUES
        ('${conUnidad}', '${asignacion}', '${tarea}', 'Látex', 4, 'latas', '2027-01-04', now()),
        ('${sinUnidad}', '${asignacion}', '${tarea}', 'Rodillos', 2, NULL, '2027-01-04', now());
    `);
    await db.query(`SET session_replication_role = DEFAULT`);
    await db.query(sql(DE_LA_009));
  });

  afterAll(async () => {
    await db?.query(`DROP SCHEMA IF EXISTS ${esquema} CASCADE`);
    await db?.end();
  });

  it('quedan en Pedido, con la obra de la tarea y el contratista que los cargó', async () => {
    const { rows } = await db.query(
      `SELECT id, obra_id, cargado_por, estado, nota, unidad, version
         FROM pedidos_material_tarea ORDER BY material`,
    );
    expect(rows).toEqual([
      {
        id: conUnidad,
        obra_id: obra,
        cargado_por: contratista,
        estado: 'PEDIDO',
        nota: null,
        unidad: 'latas',
        version: 0,
      },
      {
        id: sinUnidad,
        obra_id: obra,
        cargado_por: contratista,
        estado: 'PEDIDO',
        nota: null,
        unidad: null,
        version: 0,
      },
    ]);
  });

  it('la marca migrado_a_009 ya no existe: hay un solo registro de pedidos (regla 4)', async () => {
    const { rows } = await db.query(
      `SELECT column_name FROM information_schema.columns
        WHERE table_schema = $1 AND table_name = 'pedidos_material_tarea'`,
      [esquema],
    );
    expect(rows.map((r) => r.column_name)).not.toContain('migrado_a_009');
  });

  it('ningún pedido queda sin obra', async () => {
    const { rows } = await db.query(
      `SELECT count(*)::int AS n FROM pedidos_material_tarea WHERE obra_id IS NULL`,
    );
    expect(rows[0].n).toBe(0);
  });
});
