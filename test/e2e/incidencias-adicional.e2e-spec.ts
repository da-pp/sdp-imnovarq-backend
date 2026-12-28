// Spec 015, T006 · RF-5: desde un problema técnico, la Arquitecta genera con
// un clic un presupuesto adicional vinculado (003), en Borrador, del cliente
// de la obra y con el objeto prellenado con la descripción (CA-5.1, H15). Uno
// solo por incidencia e idempotente; en cualquier estado de la incidencia,
// con la obra en un estado de apertura.
import { randomUUID } from 'node:crypto';
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { apiIncidencias } from './apoyo/incidencias.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

describe('Adicional desde un problema técnico (RF-5)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let adm: Sesion;
  let api: ReturnType<typeof apiIncidencias>;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiIncidencias(ctx, arq, adm);
  });
  afterAll(() => ctx?.cerrar());

  it('crea un presupuesto OBRA en Borrador del cliente de la obra, con obraId y el objeto prellenado; auditado (CA-5.1)', async () => {
    const o = await api.obraEnCurso();
    const i = await api.incidencia(o.obra.id, {
      descripcion: 'La losa no aguanta el tanque nuevo',
    });
    const presupuestoId = randomUUID();
    const r = await api.adicional(i.id, arq, presupuestoId);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toEqual({
      presupuesto: { id: presupuestoId, numero: expect.any(String) },
    });
    const p = await ctx.prisma.presupuesto.findUniqueOrThrow({
      where: { id: presupuestoId },
    });
    expect(p).toMatchObject({
      tipo: 'OBRA',
      estado: 'BORRADOR',
      obraId: o.obra.id,
      clienteId: o.ficha.id,
      objeto: 'Adicional: La losa no aguanta el tanque nuevo',
    });
    expect(p.direccion).toBeTruthy();
    expect(
      (await ctx.prisma.incidencia.findUniqueOrThrow({ where: { id: i.id } }))
        .presupuestoAdicionalId,
    ).toBe(presupuestoId);
    expect(
      (await api.auditoria(i.id)).find(
        (a) => a.accion === 'INCIDENCIA_ADICIONAL_GENERADO',
      ),
    ).toMatchObject({
      usuarioId: arq.usuarioId,
      obraId: o.obra.id,
      ip: expect.any(String),
    });
    // El detalle de la Arquitecta lo enlaza.
    expect((await api.vista(i.id)).presupuestoAdicional).toMatchObject({
      id: presupuestoId,
      estado: 'BORRADOR',
    });
    // En la 003 es un adicional de la obra.
    const g = await api.get(`/presupuestos/${presupuestoId}`, arq);
    expect(g.status, JSON.stringify(g.body)).toBe(200);
    expect(g.body).toMatchObject({ obraId: o.obra.id, esAdicional: true });
  });

  it('el segundo clic devuelve el mismo presupuesto (200) sin crear otro (H15)', async () => {
    const o = await api.obraEnCurso();
    const i = await api.incidencia(o.obra.id);
    const primero = await api.adicional(i.id);
    expect(primero.status, JSON.stringify(primero.body)).toBe(201);
    const segundo = await api.adicional(i.id);
    expect(segundo.status, JSON.stringify(segundo.body)).toBe(200);
    expect(segundo.body.presupuesto.id).toBe(primero.body.presupuesto.id);
    expect(
      await ctx.prisma.presupuesto.count({
        where: { obraId: o.obra.id, objeto: { startsWith: 'Adicional: ' } },
      }),
    ).toBe(1);
  });

  it('el objeto se recorta a 300 caracteres con "…"', async () => {
    const o = await api.obraEnCurso();
    const larga = 'Humedad en el muro medianero '.repeat(40).trim();
    const i = await api.incidencia(o.obra.id, { descripcion: larga });
    const r = await api.adicional(i.id);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const p = await ctx.prisma.presupuesto.findUniqueOrThrow({
      where: { id: r.body.presupuesto.id },
    });
    expect(p.objeto.length).toBeLessThanOrEqual(300);
    expect(p.objeto.startsWith('Adicional: Humedad en el muro')).toBe(true);
    expect(p.objeto.endsWith('…')).toBe(true);
  });

  it('se genera en cualquier estado de la incidencia (cerrada incluida)', async () => {
    const o = await api.obraEnCurso();
    const i = await api.resuelta(o.obra.id, adm);
    expect((await api.cerrar(i.id)).status).toBe(200);
    expect((await api.adicional(i.id)).status).toBe(201);
  });

  it('en otro tipo de incidencia: 409 TRANSICION_INVALIDA', async () => {
    const o = await api.obraEnCurso();
    for (const tipo of ['SEGURIDAD_VECINOS', 'RECLAMO_CLIENTE'] as const) {
      const i = await api.incidencia(o.obra.id, { tipo });
      esProblema(await api.adicional(i.id), 409, 'TRANSICION_INVALIDA');
    }
    const r = await api.reclamo(o.obra.id, o.cliente);
    esProblema(await api.adicional(r.id), 409, 'TRANSICION_INVALIDA');
  });

  it('con la obra fuera de los estados de apertura: 409', async () => {
    const o = await api.obraEnCurso();
    const i = await api.incidencia(o.obra.id);
    await api.forzarEstado(o.obra.id, 'CANCELADA');
    esProblema(await api.adicional(i.id), 409, 'TRANSICION_INVALIDA');
  });

  it('el contratista que la abrió y Administración responsable: 403', async () => {
    const o = await api.obraEnCurso();
    const i = await api.incidencia(
      o.obra.id,
      { tareaId: o.tareaId },
      o.contratista,
    );
    esProblema(await api.adicional(i.id, o.contratista), 403, 'SIN_PERMISO');
    expect((await api.asignar(i.id, adm.usuarioId)).status).toBe(200);
    esProblema(await api.adicional(i.id, adm), 403, 'SIN_PERMISO');
    expect(
      (await ctx.prisma.incidencia.findUniqueOrThrow({ where: { id: i.id } }))
        .presupuestoAdicionalId,
    ).toBeNull();
  });
});
