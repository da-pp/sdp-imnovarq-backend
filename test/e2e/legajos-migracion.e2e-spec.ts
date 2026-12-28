// Spec 010, T008 · CA-1.5, regla 4: las cuentas de contratistas y diseñadores
// que ya existían reciben un legajo vacío. Esquema propio: aplica las
// migraciones anteriores, carga cuentas como las dejaba la 009 y aplica la de
// la 010. Al final, el puerto LEGAJOS real (alta y baja de la 001, T019).
import { randomBytes, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { type Contexto, crearAppDePrueba } from './apoyo/app-de-prueba.js';
import { crearUsuario, emailUnico } from './apoyo/datos.js';
import { ayudante } from './apoyo/legajos.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

const MIGRACIONES = join(import.meta.dirname, '../../prisma/migrations');
const DE_LA_010 = '20261228040000_legajos_credencial_pagos';

const sql = (carpeta: string) =>
  readFileSync(join(MIGRACIONES, carpeta, 'migration.sql'), 'utf8');

describe('Migración de la 010: legajos para las cuentas que ya existían (CA-1.5, regla 4)', () => {
  const esquema = `migracion_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
  let db: pg.Client;

  const contratista = '11111111-1111-4111-8111-111111111111';
  const deBaja = '22222222-2222-4222-8222-222222222222';
  const disenador = '33333333-3333-4333-8333-333333333333';
  const cliente = '44444444-4444-4444-8444-444444444444';
  const administracion = '55555555-5555-4555-8555-555555555555';

  beforeAll(async () => {
    db = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    await db.query(`CREATE SCHEMA ${esquema}`);
    await db.query(`SET search_path TO ${esquema}, public`);
    const anteriores = readdirSync(MIGRACIONES)
      .filter((m) => /^\d+_/.test(m) && m < DE_LA_010)
      .sort();
    for (const m of anteriores) await db.query(sql(m));

    await db.query(`
      INSERT INTO usuarios (id, email, nombre, apellido, perfil, estado, updated_at) VALUES
        ('${contratista}', 'cont@prueba.com', 'Carlos', 'Contratista', 'CONTRATISTA', 'ACTIVA', now()),
        ('${deBaja}', 'baja@prueba.com', 'Beto', 'De baja', 'CONTRATISTA', 'BAJA', now()),
        ('${disenador}', 'dis@prueba.com', 'Dana', 'Diseñadora', 'DISENADOR', 'ACTIVA', now()),
        ('${cliente}', 'cli@prueba.com', 'Ceci', 'Cliente', 'CLIENTE', 'ACTIVA', now()),
        ('${administracion}', 'adm@prueba.com', 'Ada', 'Administración', 'ADMINISTRACION', 'ACTIVA', now());
    `);
    await db.query(sql(DE_LA_010));
  });

  afterAll(async () => {
    await db?.query(`DROP SCHEMA IF EXISTS ${esquema} CASCADE`);
    await db?.end();
  });

  it('contratistas (también los dados de baja) y diseñadores tienen un legajo vacío; los demás no', async () => {
    const { rows } = await db.query(
      `SELECT usuario_id, dni, cuit, cbu, alias_cbu, foto_archivo_id, version
         FROM legajos ORDER BY usuario_id`,
    );
    expect(rows).toEqual(
      [contratista, deBaja, disenador].map((usuario_id) => ({
        usuario_id,
        dni: null,
        cuit: null,
        cbu: null,
        alias_cbu: null,
        foto_archivo_id: null,
        version: 0,
      })),
    );
  });

  it('no emite credenciales ni documentos (H13)', async () => {
    const credenciales = await db.query(
      'SELECT count(*)::int AS n FROM credenciales',
    );
    const documentos = await db.query(
      'SELECT count(*)::int AS n FROM documentos_legajo',
    );
    expect([credenciales.rows[0].n, documentos.rows[0].n]).toEqual([0, 0]);
  });

  it('volver a correr el INSERT no duplica legajos', async () => {
    await db.query(`
      INSERT INTO legajos (id, usuario_id, updated_at)
        SELECT gen_random_uuid(), id, CURRENT_TIMESTAMP FROM usuarios
         WHERE perfil IN ('CONTRATISTA', 'DISENADOR')
        ON CONFLICT DO NOTHING`);
    const { rows } = await db.query('SELECT count(*)::int AS n FROM legajos');
    expect(rows[0].n).toBe(3);
  });
});

describe('Puerto LEGAJOS real (regla 4, CA-1.4, CA-7.2)', () => {
  let ctx: Contexto;
  let sis: Sesion;

  beforeAll(async () => {
    ctx = await crearAppDePrueba({ reales: ['legajos'] });
    sis = await sesionComo(ctx, 'SISTEMA');
  });
  afterAll(() => ctx?.cerrar());

  it.each(['CONTRATISTA', 'DISENADOR'] as const)(
    'el alta de un %s por Sis crea su legajo vacío (regla 4)',
    async (perfil) => {
      const r = await ctx
        .http()
        .post('/api/v1/usuarios')
        .set(sis.auth)
        .send({
          nombre: 'Nueva',
          apellido: 'Cuenta',
          email: emailUnico(perfil.toLowerCase()),
          perfil,
        });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      const l = await ctx.prisma.legajo.findUniqueOrThrow({
        where: { usuarioId: r.body.id },
      });
      expect([l.dni, l.cuit, l.cbu, l.fotoArchivoId, l.version]).toEqual([
        null,
        null,
        null,
        null,
        0,
      ]);
    },
  );

  it('otros perfiles no tienen legajo', async () => {
    const r = await ctx
      .http()
      .post('/api/v1/usuarios')
      .set(sis.auth)
      .send({
        nombre: 'Ana',
        apellido: 'Administración',
        email: emailUnico('adm'),
        perfil: 'ADMINISTRACION',
      });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(
      await ctx.prisma.legajo.findUnique({ where: { usuarioId: r.body.id } }),
    ).toBeNull();
  });

  it('la baja del contratista revoca su credencial y las de sus ayudantes en la misma transacción (CA-7.2)', async () => {
    const c = await crearUsuario(ctx, { perfil: 'CONTRATISTA' });
    const l = await ctx.prisma.legajo.findUniqueOrThrow({
      where: { usuarioId: c.id },
    });
    const a = await ayudante(ctx, l.id, { cargadoPor: c.id });
    const credencial = (datos: { usuarioId?: string; ayudanteId?: string }) =>
      ctx.prisma.credencial.create({
        data: {
          ...datos,
          tokenHash: randomBytes(32).toString('hex'),
          tokenCifrado: 'cifrado-de-prueba',
        },
      });
    const deEl = await credencial({ usuarioId: c.id });
    const delAyudante = await credencial({ ayudanteId: a.id });
    const ajena = await credencial({
      usuarioId: (await crearUsuario(ctx, { perfil: 'CONTRATISTA' })).id,
    });

    const r = await ctx
      .http()
      .post(`/api/v1/usuarios/${c.id}/baja`)
      .set(sis.auth);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const estados = await ctx.prisma.credencial.findMany({
      where: { id: { in: [deEl.id, delAyudante.id, ajena.id] } },
    });
    const de = (id: string) => estados.find((x) => x.id === id)!;
    expect(de(deEl.id)).toMatchObject({ estado: 'REVOCADA' });
    expect(de(deEl.id).revocadaEn).not.toBeNull();
    expect(de(delAyudante.id)).toMatchObject({ estado: 'REVOCADA' });
    expect(de(ajena.id)).toMatchObject({ estado: 'ACTIVA' });
  });
});
