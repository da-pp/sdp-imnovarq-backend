// Spec 013, T007 · N-060: la migración de la 013 habilita APROBAR de
// `catalogo-estudio-ventas` al cliente y al contacto (eligen terminaciones),
// solo en filas editables: lo que Sis editó no cambia. Esquema propio: aplica
// las migraciones hasta la 012, carga permisos como los dejaba la semilla (con
// una fila editada por Sis) y aplica la de la 013 (patrón de
// materiales-migracion).
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { MATRIZ_BASE } from '../../src/modules/permisos/matriz-base.js';

const MIGRACIONES = join(import.meta.dirname, '../../prisma/migrations');
const DE_LA_013 = '20261228070000_terminaciones_catalogo';
const RECURSO = 'catalogo-estudio-ventas';

const sql = (carpeta: string) =>
  readFileSync(join(MIGRACIONES, carpeta, 'migration.sql'), 'utf8');

describe('Migración de permisos de la 013 (N-060)', () => {
  const esquema = `migracion_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
  let db: pg.Client;

  /** [perfil, recurso, acción, permitido, editable] antes de la 013. */
  const ANTES: [string, string, string, boolean, boolean][] = [
    ['CLIENTE', RECURSO, 'APROBAR', false, true],
    // Sis la editó: queda como está.
    ['CONTACTO', RECURSO, 'APROBAR', false, false],
    ['CLIENTE', RECURSO, 'LEER', true, true],
    ['CLIENTE', RECURSO, 'EDITAR', false, true],
    ['CONTACTO', RECURSO, 'EDITAR', false, true],
    ['DISENADOR', RECURSO, 'APROBAR', false, true],
    ['ADMINISTRACION', RECURSO, 'APROBAR', false, true],
    ['CLIENTE', 'comprobantes-recibos', 'APROBAR', false, true],
  ];

  beforeAll(async () => {
    db = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    await db.query(`CREATE SCHEMA ${esquema}`);
    await db.query(`SET search_path TO ${esquema}, public`);
    const anteriores = readdirSync(MIGRACIONES)
      .filter((m) => /^\d+_/.test(m) && m < DE_LA_013)
      .sort();
    for (const m of anteriores) await db.query(sql(m));
    for (const [perfil, recurso, accion, permitido, editable] of ANTES)
      await db.query(
        `INSERT INTO permisos (id, perfil, recurso, accion, permitido, editable, updated_at)
           VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, now())`,
        [perfil, recurso, accion, permitido, editable],
      );
    await db.query(sql(DE_LA_013));
  });

  afterAll(async () => {
    await db?.query(`DROP SCHEMA IF EXISTS ${esquema} CASCADE`);
    await db?.end();
  });

  const fila = async (perfil: string, recurso: string, accion: string) =>
    (
      await db.query(
        `SELECT permitido, editable FROM permisos
          WHERE perfil = $1 AND recurso = $2 AND accion = $3`,
        [perfil, recurso, accion],
      )
    ).rows[0] as { permitido: boolean; editable: boolean };

  it('el cliente puede APROBAR en catalogo-estudio-ventas', async () => {
    expect(await fila('CLIENTE', RECURSO, 'APROBAR')).toEqual({
      permitido: true,
      editable: true,
    });
  });

  it('la fila que editó Sis (no editable) no cambia', async () => {
    expect(await fila('CONTACTO', RECURSO, 'APROBAR')).toEqual({
      permitido: false,
      editable: false,
    });
  });

  it('las demás filas no cambian', async () => {
    for (const [perfil, recurso, accion, permitido, editable] of ANTES.slice(2))
      expect(
        await fila(perfil, recurso, accion),
        `${perfil} ${recurso} ${accion}`,
      ).toEqual({ permitido, editable });
  });

  it('la matriz base declara el parcial del cliente, así la semilla coincide con la migración', () => {
    expect(MATRIZ_BASE[RECURSO].parcial).toEqual({ CLIENTE: ['APROBAR'] });
  });
});
