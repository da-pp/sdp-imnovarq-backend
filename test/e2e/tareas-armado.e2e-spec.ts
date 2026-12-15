// Spec 007, T009: armado de tareas en el lote de la 006 (RF-1: CA-1.1, CA-1.2;
// CA-2.4 y estados.md para las tareas ya enviadas).
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { PNG } from './apoyo/cobros.js';
import { apiCronograma, type Gantt } from './apoyo/cronograma.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

describe('Armado de tareas (RF-1)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let adm: Sesion;
  let api: ReturnType<typeof apiCronograma>;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiCronograma(ctx, arq, adm);
  });
  afterAll(() => ctx?.cerrar());

  const tareaDb = (id: string) =>
    ctx.prisma.tarea.findUniqueOrThrow({
      where: { id },
      include: { items: true },
    });

  /** Obra generada: una tarea con el único ítem (10 m², costo MO $60). */
  async function obraConUna() {
    const o = await api.obraConCronograma();
    const t = o.gantt.tareas[0];
    const itemId = t.itemIds[0];
    return { ...o, tareaId: t.id, itemId };
  }

  it('la generación deja la tarea planificada con cantidad y monto por defecto (CA-1.2)', async () => {
    const { tareaId } = await obraConUna();
    const t = await tareaDb(tareaId);
    expect(t.estado).toBe('PLANIFICADA');
    expect(t.items.map((i) => i.cantidad.toFixed(3))).toEqual(['10.000']);
    expect(t.montoContratista?.toFixed(2)).toBe('600.00');
    expect(t.montoEditado).toBe(false);
  });

  it('dividir reparte ítems y monto; simular no guarda (CA-1.1)', async () => {
    const { obra, tareaId, itemId } = await obraConUna();
    const b = randomUUID();
    const cambio = {
      tipo: 'dividir',
      tareaId,
      partes: [
        { titulo: 'Demolición, parte 1', items: [{ itemId, cantidad: '4' }] },
        {
          id: b,
          titulo: 'Demolición, parte 2',
          items: [{ itemId, cantidad: '6' }],
        },
      ],
    };
    const sim = await api.lote(obra.id, [cambio], { simular: true });
    expect(sim.status, JSON.stringify(sim.body)).toBe(200);
    expect((sim.body as Gantt).tareas).toHaveLength(2);
    expect(await ctx.prisma.tarea.count({ where: { obraId: obra.id } })).toBe(
      1,
    );

    const g = await api.aplicar(obra.id, [cambio]);
    expect(g.tareas.map((t) => t.titulo).sort()).toEqual([
      'Demolición, parte 1',
      'Demolición, parte 2',
    ]);
    const [p1, p2] = [await tareaDb(tareaId), await tareaDb(b)];
    expect(p1.items[0].cantidad.toFixed(3)).toBe('4.000');
    expect(p2.items[0].cantidad.toFixed(3)).toBe('6.000');
    expect(p1.montoContratista?.toFixed(2)).toBe('240.00');
    expect(p2.montoContratista?.toFixed(2)).toBe('360.00');
    const audit = await ctx.prisma.registroAuditoria.findFirst({
      where: { accion: 'TAREA_DIVIDIDA', entidadId: tareaId },
    });
    expect(audit).not.toBeNull();
  });

  it('dividir sin cuadrar las cantidades responde 422 con el detalle por ítem', async () => {
    const { obra, tareaId, itemId } = await obraConUna();
    const r = await api.lote(obra.id, [
      {
        tipo: 'dividir',
        tareaId,
        partes: [
          { titulo: 'A', items: [{ itemId, cantidad: '4' }] },
          { titulo: 'B', items: [{ itemId, cantidad: '5' }] },
        ],
      },
    ]);
    esProblema(r, 422, 'CANTIDADES_NO_CUADRAN');
    expect(r.body.diferencias).toEqual([
      { itemId, esperado: '10.000', repartido: '9.000' },
    ]);
  });

  it('unir vuelve a juntar cantidades, monto y dependencias (CA-1.1)', async () => {
    const { obra, tareaId, itemId } = await obraConUna();
    const b = randomUUID();
    const c = randomUUID();
    await api.aplicar(obra.id, [
      {
        tipo: 'dividir',
        tareaId,
        partes: [
          { titulo: 'A', items: [{ itemId, cantidad: '2.5' }] },
          { id: b, titulo: 'B', items: [{ itemId, cantidad: '7.5' }] },
        ],
      },
    ]);
    const etapaId = (await api.ver(obra.id)).body.etapas[0].id;
    const suelta = randomUUID();
    await api.aplicar(obra.id, [
      { tipo: 'crear', id: suelta, titulo: 'Después', etapaId, horas: '4' },
      { tipo: 'dependencia', predecesoraId: b, sucesoraId: suelta },
    ]);
    const g = await api.aplicar(obra.id, [
      { tipo: 'unir', tareaIds: [tareaId, b], id: c, titulo: 'Demolición' },
    ]);
    expect(g.tareas.map((t) => t.id).sort()).toEqual([c, suelta].sort());
    expect(g.dependencias).toContainEqual({
      predecesoraId: c,
      sucesoraId: suelta,
    });
    const u = await tareaDb(c);
    expect(u.items.map((i) => i.cantidad.toFixed(3))).toEqual(['10.000']);
    expect(u.montoContratista?.toFixed(2)).toBe('600.00');
  });

  it('monto editado (auditado) y vuelta al costo de mano de obra (CA-1.2)', async () => {
    const { obra, tareaId } = await obraConUna();
    await api.aplicar(obra.id, [{ tipo: 'monto', tareaId, monto: '999.99' }]);
    let t = await tareaDb(tareaId);
    expect(t.montoContratista?.toFixed(2)).toBe('999.99');
    expect(t.montoEditado).toBe(true);
    const audit = await ctx.prisma.registroAuditoria.findFirst({
      where: { accion: 'TAREA_MONTO_EDITADO', entidadId: tareaId },
    });
    expect(audit?.detalle).toMatchObject({
      antes: '600.00',
      despues: '999.99',
    });
    await api.aplicar(obra.id, [{ tipo: 'monto', tareaId, monto: null }]);
    t = await tareaDb(tareaId);
    expect(t.montoContratista?.toFixed(2)).toBe('600.00');
    expect(t.montoEditado).toBe(false);
  });

  it('asignar una cantidad que supera el ítem → 422; dentro del ítem, recalcula el monto', async () => {
    const { obra, tareaId, itemId } = await obraConUna();
    const etapaId = (await api.ver(obra.id)).body.etapas[0].id;
    const otra = randomUUID();
    await api.aplicar(obra.id, [
      { tipo: 'crear', id: otra, titulo: 'Otra', etapaId, horas: '4' },
    ]);
    esProblema(
      await api.lote(obra.id, [
        {
          tipo: 'asignarItems',
          tareaId: otra,
          items: [{ itemId, cantidad: '1' }],
        },
      ]),
      422,
      'CANTIDADES_NO_CUADRAN',
    );
    await api.aplicar(obra.id, [
      { tipo: 'asignarItems', tareaId, items: [{ itemId, cantidad: '7' }] },
      {
        tipo: 'asignarItems',
        tareaId: otra,
        items: [{ itemId, cantidad: '3' }],
      },
    ]);
    expect((await tareaDb(tareaId)).montoContratista?.toFixed(2)).toBe(
      '420.00',
    );
    expect((await tareaDb(otra)).montoContratista?.toFixed(2)).toBe('180.00');
    // Entero (como en la 006): sale de la otra tarea.
    await api.aplicar(obra.id, [
      { tipo: 'asignarItems', tareaId, itemIds: [itemId] },
    ]);
    expect((await tareaDb(otra)).items).toHaveLength(0);
    expect((await tareaDb(otra)).montoContratista).toBeNull();
  });

  it('enviada la tarea: no se une, divide ni elimina, y cambiar el contratista es reasignar (CA-2.4)', async () => {
    const { obra, tareaId, itemId } = await obraConUna();
    const etapaId = (await api.ver(obra.id)).body.etapas[0].id;
    const otra = randomUUID();
    await api.aplicar(obra.id, [
      { tipo: 'crear', id: otra, titulo: 'Otra', etapaId, horas: '4' },
    ]);
    const contratista = await sesionComo(ctx, 'CONTRATISTA');
    await ctx.prisma.tarea.update({
      where: { id: tareaId },
      data: {
        estado: 'ASIGNADA',
        contratistaPrevistoId: contratista.usuarioId,
      },
    });
    esProblema(
      await api.lote(obra.id, [
        { tipo: 'contratista', tareaId, contratistaId: null },
      ]),
      409,
      'REASIGNACION_REQUERIDA',
    );
    esProblema(
      await api.lote(obra.id, [
        { tipo: 'unir', tareaIds: [tareaId, otra], titulo: 'X' },
      ]),
      409,
      'TRANSICION_INVALIDA',
    );
    esProblema(
      await api.lote(obra.id, [
        {
          tipo: 'dividir',
          tareaId,
          partes: [
            { titulo: 'A', items: [{ itemId, cantidad: '5' }] },
            { titulo: 'B', items: [{ itemId, cantidad: '5' }] },
          ],
        },
      ]),
      409,
      'TRANSICION_INVALIDA',
    );
    esProblema(
      await api.lote(obra.id, [{ tipo: 'eliminar', tareaId }]),
      409,
      'TRANSICION_INVALIDA',
    );
    // Lo que es fecha y duración sigue editable (la planificación es de la 006).
    await api.aplicar(obra.id, [{ tipo: 'duracion', tareaId, horas: '12' }]);
  });

  it('monto e ítems solo cambian mientras nadie aceptó la tarea: Planificada o Rechazada (CA-1.2, CA-3.1)', async () => {
    const { obra, tareaId, itemId } = await obraConUna();
    for (const estado of ['ASIGNADA', 'ACEPTADA', 'EN_CURSO'] as const) {
      await ctx.prisma.tarea.update({
        where: { id: tareaId },
        data: { estado },
      });
      esProblema(
        await api.lote(obra.id, [{ tipo: 'monto', tareaId, monto: '700.00' }]),
        409,
        'TRANSICION_INVALIDA',
      );
      esProblema(
        await api.lote(obra.id, [
          { tipo: 'asignarItems', tareaId, items: [{ itemId, cantidad: '5' }] },
        ]),
        409,
        'TRANSICION_INVALIDA',
      );
    }
    expect((await tareaDb(tareaId)).montoContratista?.toFixed(2)).toBe(
      '600.00',
    );
    // Rechazada: antes de reasignar, la Arquitecta puede ajustar el monto.
    await ctx.prisma.tarea.update({
      where: { id: tareaId },
      data: { estado: 'RECHAZADA' },
    });
    await api.aplicar(obra.id, [{ tipo: 'monto', tareaId, monto: '700.00' }]);
    expect((await tareaDb(tareaId)).montoContratista?.toFixed(2)).toBe(
      '700.00',
    );
  });

  it('planos: la Arquitecta los sube y borra; los ve el contratista de la tarea y nadie más (CA-1.2, CA-3.1)', async () => {
    const { tareaId } = await obraConUna();
    const subir = (cuerpo: Buffer, s: Sesion = arq) =>
      ctx
        .http()
        .post(`/api/v1/tareas/${tareaId}/planos`)
        .set(s.auth)
        .attach('archivo', cuerpo, {
          filename: 'plano.png',
          contentType: 'image/png',
        });
    const r = await subir(PNG);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({ nombre: 'plano.png', mime: 'image/png' });
    esProblema(
      await subir(Buffer.from('no es una imagen')),
      400,
      'ARCHIVO_INVALIDO',
    );
    const grande = Buffer.concat([PNG, Buffer.alloc(11 * 1024 * 1024)]);
    esProblema(await subir(grande), 413, 'SOLICITUD_INVALIDA');

    const contratista = await sesionComo(ctx, 'CONTRATISTA');
    const otro = await sesionComo(ctx, 'CONTRATISTA');
    const ver = (s: Sesion) =>
      ctx
        .http()
        .get(`/api/v1/tareas/${tareaId}/planos/${r.body.id}`)
        .set(s.auth);
    // Sin enviar, el previsto todavía no la ve (CA-2.0).
    await ctx.prisma.tarea.update({
      where: { id: tareaId },
      data: { contratistaPrevistoId: contratista.usuarioId },
    });
    esProblema(await ver(contratista), 404, 'NO_ENCONTRADO');
    await ctx.prisma.tarea.update({
      where: { id: tareaId },
      data: { estado: 'ASIGNADA' },
    });
    const d = await ver(contratista);
    expect(d.status).toBe(200);
    expect(d.headers['content-type']).toContain('image/png');
    esProblema(await ver(otro), 404, 'NO_ENCONTRADO');
    esProblema(await ver(adm), 404, 'NO_ENCONTRADO');
    esProblema(await subir(PNG, contratista), 403, 'SIN_PERMISO');

    const b = await ctx
      .http()
      .delete(`/api/v1/tareas/${tareaId}/planos/${r.body.id}`)
      .set(arq.auth);
    expect(b.status).toBe(204);
    const l = await ctx
      .http()
      .get(`/api/v1/tareas/${tareaId}/planos`)
      .set(arq.auth);
    expect(l.body).toEqual([]);
  });
});
