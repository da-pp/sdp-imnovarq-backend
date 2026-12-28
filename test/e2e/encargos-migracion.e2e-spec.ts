// Spec 014, T007 · N-070: la migración de la 014 habilita EDITAR de
// `encargos-terceros` a Administración (registra pagos al proveedor y opera
// la entrega), solo en filas editables: lo que Sis editó no cambia. Esquemas
// propios: aplica las migraciones hasta la 013, carga permisos como los
// dejaba la semilla (editable o editada por Sis) y aplica la de la 014
// (patrón de materiales-migracion y terminaciones-migracion). Después, en la
// app, la fila manda: con EDITAR permitido Administración registra pagos y sin
// él recibe 403; la fila se crea si falta (semilla.e2e-spec borra los
// permisos) y se deja como estaba.
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { MATRIZ_BASE } from '../../src/modules/permisos/matriz-base.js';
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { apiEncargos } from './apoyo/encargos.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

const MIGRACIONES = join(import.meta.dirname, '../../prisma/migrations');
const DE_LA_014 = '20261228080000_encargos_terceros';
const RECURSO = 'encargos-terceros';

const sql = (carpeta: string) =>
  readFileSync(join(MIGRACIONES, carpeta, 'migration.sql'), 'utf8');

type Fila = [string, string, string, boolean, boolean];

/** Esquema nuevo con las migraciones hasta la 013, los permisos dados y la 014. */
async function esquemaCon(filas: Fila[]) {
  const esquema = `migracion_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  await db.query(`CREATE SCHEMA ${esquema}`);
  await db.query(`SET search_path TO ${esquema}, public`);
  const anteriores = readdirSync(MIGRACIONES)
    .filter((m) => /^\d+_/.test(m) && m < DE_LA_014)
    .sort();
  for (const m of anteriores) await db.query(sql(m));
  for (const [perfil, recurso, accion, permitido, editable] of filas)
    await db.query(
      `INSERT INTO permisos (id, perfil, recurso, accion, permitido, editable, updated_at)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, now())`,
      [perfil, recurso, accion, permitido, editable],
    );
  await db.query(sql(DE_LA_014));
  const fila = async (perfil: string, recurso: string, accion: string) =>
    (
      await db.query(
        `SELECT permitido, editable FROM permisos
          WHERE perfil = $1 AND recurso = $2 AND accion = $3`,
        [perfil, recurso, accion],
      )
    ).rows[0] as { permitido: boolean; editable: boolean };
  const cerrar = async () => {
    await db.query(`DROP SCHEMA IF EXISTS ${esquema} CASCADE`);
    await db.end();
  };
  return { fila, cerrar };
}

describe('Migración de permisos de la 014 (N-070)', () => {
  /** Como la dejaba la semilla antes de la 014. */
  const EDITABLE: Fila[] = [
    ['ADMINISTRACION', RECURSO, 'EDITAR', false, true],
    ['ADMINISTRACION', RECURSO, 'LEER', true, true],
    ['ADMINISTRACION', RECURSO, 'APROBAR', false, true],
    ['DISENADOR', RECURSO, 'EDITAR', false, true],
    ['CONTRATISTA', RECURSO, 'EDITAR', false, true],
    ['CLIENTE', RECURSO, 'EDITAR', false, true],
    ['ADMINISTRACION', 'proveedores', 'EDITAR', true, true],
  ];
  /** Sis la editó (no editable): queda como está. */
  const EDITADA_POR_SIS: Fila[] = [
    ['ADMINISTRACION', RECURSO, 'EDITAR', false, false],
  ];

  let editable: Awaited<ReturnType<typeof esquemaCon>>;
  let deSis: Awaited<ReturnType<typeof esquemaCon>>;

  beforeAll(async () => {
    editable = await esquemaCon(EDITABLE);
    deSis = await esquemaCon(EDITADA_POR_SIS);
  });
  afterAll(async () => {
    await editable?.cerrar();
    await deSis?.cerrar();
  });

  it('Administración puede EDITAR en encargos-terceros', async () => {
    expect(await editable.fila('ADMINISTRACION', RECURSO, 'EDITAR')).toEqual({
      permitido: true,
      editable: true,
    });
  });

  it('la fila que editó Sis (no editable) no cambia', async () => {
    expect(await deSis.fila('ADMINISTRACION', RECURSO, 'EDITAR')).toEqual({
      permitido: false,
      editable: false,
    });
  });

  it('las demás filas no cambian', async () => {
    for (const [perfil, recurso, accion, permitido, ed] of EDITABLE.slice(1))
      expect(
        await editable.fila(perfil, recurso, accion),
        `${perfil} ${recurso} ${accion}`,
      ).toEqual({ permitido, editable: ed });
  });

  it('la matriz base declara el parcial de Administración, así la semilla coincide con la migración', () => {
    expect(MATRIZ_BASE[RECURSO].parcial).toEqual({
      ADMINISTRACION: ['EDITAR'],
    });
  });
});

describe('EDITAR de Administración en la app (N-070)', () => {
  let ctx: Contexto;
  let adm: Sesion;
  let api: ReturnType<typeof apiEncargos>;
  const fila = {
    perfil: 'ADMINISTRACION',
    recurso: RECURSO,
    accion: 'EDITAR',
  } as const;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    const arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiEncargos(ctx, arq, adm);
  });
  afterAll(() => ctx?.cerrar());

  /** Fija la fila (upsert) mientras corre `fn` y la deja como estaba (o la borra si no existía). */
  async function conPermiso(permitido: boolean, fn: () => Promise<void>) {
    const antes = await ctx.prisma.permiso.findUnique({
      where: { perfil_recurso_accion: fila },
    });
    await ctx.prisma.permiso.upsert({
      where: { perfil_recurso_accion: fila },
      create: { ...fila, permitido, editable: true },
      update: { permitido },
    });
    try {
      await fn();
    } finally {
      if (antes)
        await ctx.prisma.permiso.update({
          where: { perfil_recurso_accion: fila },
          data: { permitido: antes.permitido, editable: antes.editable },
        });
      else
        await ctx.prisma.permiso.delete({
          where: { perfil_recurso_accion: fila },
        });
    }
  }

  it('con EDITAR permitido, Administración registra un pago al proveedor y reprograma la entrega', async () => {
    const e = await api.encargoPrincipal();
    await conPermiso(true, async () => {
      const r = await api.registrarPago(e.encargo.id);
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      const p = await api.reprogramar(
        e.encargo.id,
        { fecha: '2027-06-01', motivo: 'Pedido del taller' },
        adm,
      );
      expect(p.status, JSON.stringify(p.body)).toBe(200);
    });
  });

  it('si Sis le quita EDITAR, Administración recibe 403 y sigue leyendo; al restaurar la fila vuelve a poder', async () => {
    const e = await api.encargoPrincipal();
    const comprobanteId = await api.comprobantePagoId(e.encargo.id);
    await conPermiso(false, async () => {
      esProblema(
        await api.registrarPago(e.encargo.id, { comprobanteId }),
        403,
        'SIN_PERMISO',
      );
      esProblema(
        await api.reprogramar(
          e.encargo.id,
          { fecha: '2027-06-01', motivo: 'x' },
          adm,
        ),
        403,
        'SIN_PERMISO',
      );
      expect((await api.detalle(e.encargo.id, adm)).status).toBe(200);
    });
    const r = await api.registrarPago(e.encargo.id, { comprobanteId });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
  });
});
