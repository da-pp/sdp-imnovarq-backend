// Spec 015, T006 · CA-4.4 (H17): al entrar en vigor la 015, cada tarea
// bloqueada a mano (007 CA-8.3) queda con una incidencia Bloqueo de tarea En
// gestión, con el motivo como descripción, sin foto (única excepción a la
// regla 1), quien bloqueó como autor, la fecha original y la Arquitecta como
// responsable (la que bloqueó, o la primera activa; sin ninguna, quien
// bloqueó). Esquemas propios (patrón de materiales-migracion y
// encargos-migracion): aplica las migraciones hasta la 014, carga bloqueos
// como los dejaba la 007 y aplica la de la 015. Después, en la app, resolver
// una incidencia migrada (con foto) desbloquea la tarea.
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { type Contexto, crearAppDePrueba } from './apoyo/app-de-prueba.js';
import { apiIncidencias } from './apoyo/incidencias.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

const MIGRACIONES = join(import.meta.dirname, '../../prisma/migrations');
const DE_LA_015 = '20261228090000_incidencias';

const sql = (carpeta: string) =>
  readFileSync(join(MIGRACIONES, carpeta, 'migration.sql'), 'utf8');

const OBRA = '11111111-1111-4111-8111-111111111111';
const CONTRATISTA = '22222222-2222-4222-8222-222222222222';
const ARQ_ACTIVA = '33333333-3333-4333-8333-333333333333';
const ARQ_QUE_BLOQUEO = '44444444-4444-4444-8444-444444444444';
const T_CONTRATISTA = '55555555-5555-4555-8555-555555555555';
const T_ARQ = '66666666-6666-4666-8666-666666666666';
const T_CERRADO = '77777777-7777-4777-8777-777777777777';
const B_CONTRATISTA = '88888888-8888-4888-8888-888888888888';
const B_ARQ = '99999999-9999-4999-8999-999999999999';
const B_CERRADO = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const BLOQUEADA_EN = '2026-11-02T13:00:00.000Z';

/**
 * Esquema nuevo con las migraciones hasta la 014, una obra con tres tareas
 * (dos bloqueadas a mano y una con el bloqueo ya cerrado) y la 015. Con
 * `conArquitecta`, una Arquitecta activa (la primera) y otra bloqueada que
 * hizo uno de los bloqueos.
 */
async function esquemaCon(conArquitecta: boolean) {
  const esquema = `migracion_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  await db.query(`CREATE SCHEMA ${esquema}`);
  await db.query(`SET search_path TO ${esquema}, public`);
  const anteriores = readdirSync(MIGRACIONES)
    .filter((m) => /^\d+_/.test(m) && m < DE_LA_015)
    .sort();
  for (const m of anteriores) await db.query(sql(m));

  const usuario = (id: string, perfil: string, estado: string, dia: string) =>
    `('${id}', '${id}@migracion.test', 'Nombre', 'Apellido', '${perfil}', '${estado}', '${dia}', now())`;
  const usuarios = [
    usuario(CONTRATISTA, 'CONTRATISTA', 'ACTIVA', '2026-01-01'),
    ...(conArquitecta
      ? [
          usuario(ARQ_ACTIVA, 'ARQUITECTA', 'ACTIVA', '2026-01-02'),
          usuario(ARQ_QUE_BLOQUEO, 'ARQUITECTA', 'BLOQUEADA', '2026-01-03'),
        ]
      : []),
  ];
  const bloqueoArq = conArquitecta ? ARQ_QUE_BLOQUEO : CONTRATISTA;
  // Sin claves foráneas para la obra (cliente y presupuesto): solo interesan los bloqueos.
  await db.query(`SET session_replication_role = replica`);
  await db.query(`
    INSERT INTO usuarios (id, email, nombre, apellido, perfil, estado, created_at, updated_at)
      VALUES ${usuarios.join(', ')};
    INSERT INTO obras (id, nombre, cliente_id, presupuesto_id, meses_garantia, estado, updated_at)
      VALUES ('${OBRA}', 'Casa', gen_random_uuid(), gen_random_uuid(), 12, 'EN_CURSO', now());
    INSERT INTO tareas (id, obra_id, titulo, etapa_id, orden, estado, updated_at) VALUES
      ('${T_CONTRATISTA}', '${OBRA}', 'Pintura', gen_random_uuid(), 1, 'BLOQUEADA', now()),
      ('${T_ARQ}', '${OBRA}', 'Electricidad', gen_random_uuid(), 2, 'BLOQUEADA', now()),
      ('${T_CERRADO}', '${OBRA}', 'Plomería', gen_random_uuid(), 3, 'EN_CURSO', now());
    INSERT INTO bloqueos_tarea (id, tarea_id, motivo, bloqueada_por, bloqueada_en, desbloqueada_por, desbloqueada_en, horas_perdidas, updated_at) VALUES
      ('${B_CONTRATISTA}', '${T_CONTRATISTA}', 'Llueve adentro', '${CONTRATISTA}', '${BLOQUEADA_EN}', NULL, NULL, 16, now()),
      ('${B_ARQ}', '${T_ARQ}', 'Falta el medidor', '${bloqueoArq}', '${BLOQUEADA_EN}', NULL, NULL, 0, now()),
      ('${B_CERRADO}', '${T_CERRADO}', 'Corte de luz', '${CONTRATISTA}', '${BLOQUEADA_EN}', '${CONTRATISTA}', now(), 4, now());
  `);
  await db.query(`SET session_replication_role = DEFAULT`);
  await db.query(sql(DE_LA_015));

  const cerrar = async () => {
    await db.query(`DROP SCHEMA IF EXISTS ${esquema} CASCADE`);
    await db.end();
  };
  return { db, cerrar };
}

describe('Migración de los bloqueos manuales (CA-4.4)', () => {
  describe('con una Arquitecta activa', () => {
    let db: pg.Client;
    let cerrar: () => Promise<void>;

    beforeAll(async () => {
      ({ db, cerrar } = await esquemaCon(true));
    });
    afterAll(() => cerrar?.());

    it('cada bloqueo abierto queda como un Bloqueo de tarea En gestión, Media, migrado, sin fotos y con la fecha original', async () => {
      const { rows } = await db.query(
        `SELECT tarea_id, tipo, criticidad, estado, descripcion, abierta_por, de_cliente,
                visible_cliente, en_garantia, migrada, created_at
           FROM incidencias ORDER BY descripcion`,
      );
      expect(rows).toEqual([
        {
          tarea_id: T_ARQ,
          tipo: 'BLOQUEO_TAREA',
          criticidad: 'MEDIA',
          estado: 'EN_GESTION',
          descripcion: 'Falta el medidor',
          abierta_por: ARQ_QUE_BLOQUEO,
          de_cliente: false,
          visible_cliente: false,
          en_garantia: false,
          migrada: true,
          created_at: new Date(BLOQUEADA_EN),
        },
        {
          tarea_id: T_CONTRATISTA,
          tipo: 'BLOQUEO_TAREA',
          criticidad: 'MEDIA',
          estado: 'EN_GESTION',
          descripcion: 'Llueve adentro',
          abierta_por: CONTRATISTA,
          de_cliente: false,
          visible_cliente: false,
          en_garantia: false,
          migrada: true,
          created_at: new Date(BLOQUEADA_EN),
        },
      ]);
      const fotos = await db.query(
        `SELECT count(*)::int AS n FROM fotos_incidencia`,
      );
      expect(fotos.rows[0].n).toBe(0);
    });

    it('la responsable es la Arquitecta que bloqueó o, si bloqueó el contratista, la primera activa (H17)', async () => {
      const { rows } = await db.query(
        `SELECT tarea_id, responsable_id FROM incidencias ORDER BY descripcion`,
      );
      expect(rows).toEqual([
        { tarea_id: T_ARQ, responsable_id: ARQ_QUE_BLOQUEO },
        { tarea_id: T_CONTRATISTA, responsable_id: ARQ_ACTIVA },
      ]);
    });

    it('cada una tiene el evento MIGRAR sin usuario y su auditoría INCIDENCIA_MIGRADA', async () => {
      const { rows } = await db.query(
        `SELECT i.tarea_id, e.accion, e.de, e.a, e.usuario_id, e.responsable_id, e.comentario_visible
           FROM eventos_incidencia e JOIN incidencias i ON i.id = e.incidencia_id
          ORDER BY i.descripcion`,
      );
      expect(rows).toEqual([
        {
          tarea_id: T_ARQ,
          accion: 'MIGRAR',
          de: null,
          a: 'EN_GESTION',
          usuario_id: null,
          responsable_id: ARQ_QUE_BLOQUEO,
          comentario_visible: false,
        },
        {
          tarea_id: T_CONTRATISTA,
          accion: 'MIGRAR',
          de: null,
          a: 'EN_GESTION',
          usuario_id: null,
          responsable_id: ARQ_ACTIVA,
          comentario_visible: false,
        },
      ]);
      const audit = await db.query(
        `SELECT r.usuario_id, r.entidad, r.obra_id, r.detalle->>'bloqueoId' AS bloqueo
           FROM registro_auditoria r JOIN incidencias i ON i.id::text = r.entidad_id
          WHERE r.accion = 'INCIDENCIA_MIGRADA' ORDER BY i.descripcion`,
      );
      expect(audit.rows).toEqual([
        {
          usuario_id: null,
          entidad: 'incidencia',
          obra_id: OBRA,
          bloqueo: B_ARQ,
        },
        {
          usuario_id: null,
          entidad: 'incidencia',
          obra_id: OBRA,
          bloqueo: B_CONTRATISTA,
        },
      ]);
    });

    it('los bloqueos abiertos quedan enlazados sin tocar horas ni tareas; el cerrado no cambia', async () => {
      const { rows } = await db.query(
        `SELECT b.id, b.incidencia_id = i.id AS enlazado, b.incidencia_id IS NULL AS sin_incidencia,
                b.horas_perdidas::text AS horas, b.desbloqueada_en IS NULL AS abierto, t.estado
           FROM bloqueos_tarea b
           JOIN tareas t ON t.id = b.tarea_id
           LEFT JOIN incidencias i ON i.tarea_id = b.tarea_id
          ORDER BY b.id`,
      );
      expect(rows).toEqual([
        {
          id: B_CONTRATISTA,
          enlazado: true,
          sin_incidencia: false,
          horas: '16.00',
          abierto: true,
          estado: 'BLOQUEADA',
        },
        {
          id: B_ARQ,
          enlazado: true,
          sin_incidencia: false,
          horas: '0.00',
          abierto: true,
          estado: 'BLOQUEADA',
        },
        {
          id: B_CERRADO,
          enlazado: null,
          sin_incidencia: true,
          horas: '4.00',
          abierto: false,
          estado: 'EN_CURSO',
        },
      ]);
    });
  });

  describe('sin Arquitecta activa (bases de prueba, plan §10)', () => {
    let db: pg.Client;
    let cerrar: () => Promise<void>;

    beforeAll(async () => {
      ({ db, cerrar } = await esquemaCon(false));
    });
    afterAll(() => cerrar?.());

    it('la responsable es quien bloqueó (el CHECK exige responsable)', async () => {
      const { rows } = await db.query(
        `SELECT tarea_id, responsable_id, estado FROM incidencias ORDER BY descripcion`,
      );
      expect(rows).toEqual([
        { tarea_id: T_ARQ, responsable_id: CONTRATISTA, estado: 'EN_GESTION' },
        {
          tarea_id: T_CONTRATISTA,
          responsable_id: CONTRATISTA,
          estado: 'EN_GESTION',
        },
      ]);
    });
  });
});

describe('Una incidencia migrada se gestiona como las demás (CA-4.4, CA-4.2)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let api: ReturnType<typeof apiIncidencias>;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    api = apiIncidencias(ctx, arq, await sesionComo(ctx, 'ADMINISTRACION'));
  });
  afterAll(() => ctx?.cerrar());

  /**
   * Lo que deja el SQL de la migración en la base compartida (sin correrlo:
   * convertiría bloqueos de otros archivos): tarea Bloqueada a mano y su
   * incidencia En gestión migrada, sin fotos, con la Arquitecta responsable.
   */
  async function migrada() {
    const o = await api.obraEnCurso();
    const id = randomUUID();
    await ctx.prisma.$transaction(async (tx) => {
      await tx.tarea.update({
        where: { id: o.tareaId },
        data: { estado: 'BLOQUEADA' },
      });
      await tx.incidencia.create({
        data: {
          id,
          obraId: o.obra.id,
          tipo: 'BLOQUEO_TAREA',
          criticidad: 'MEDIA',
          descripcion: 'Llueve adentro',
          estado: 'EN_GESTION',
          abiertaPor: o.contratista.usuarioId,
          tareaId: o.tareaId,
          responsableId: arq.usuarioId,
          migrada: true,
          eventos: {
            create: {
              accion: 'MIGRAR',
              a: 'EN_GESTION',
              comentario: 'Convertida del bloqueo manual (spec 015)',
              responsableId: arq.usuarioId,
            },
          },
        },
      });
      await tx.bloqueoTarea.create({
        data: {
          tareaId: o.tareaId,
          motivo: 'Llueve adentro',
          bloqueadaPor: o.contratista.usuarioId,
          incidenciaId: id,
        },
      });
    });
    return { ...o, id };
  }

  it('la Arquitecta la ve migrada y sin fotos; el contratista que bloqueó la ve como autor', async () => {
    const o = await migrada();
    const d = await api.vista(o.id);
    expect(d).toMatchObject({
      tipo: 'BLOQUEO_TAREA',
      estado: 'EN_GESTION',
      migrada: true,
      responsable: { id: arq.usuarioId },
      abiertaPor: { id: o.contratista.usuarioId },
    });
    expect(d.fotos).toEqual([]);
    expect(d.historial?.map((h) => h.accion)).toEqual(['MIGRAR']);
    expect((await api.detalle(o.id, o.contratista)).status).toBe(200);
  });

  it('resolverla con foto desbloquea la tarea y cierra el bloqueo (regla 1 al resolver)', async () => {
    const o = await migrada();
    const r = await api.resolver(o.id, arq, { comentario: 'Se arregló' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.estado).toBe('RESUELTA');
    expect((await api.tarea(o.tareaId)).estado).toBe('EN_CURSO');
    const [b] = await api.bloqueos(o.tareaId);
    expect(b.desbloqueadaEn).not.toBeNull();
  });
});
