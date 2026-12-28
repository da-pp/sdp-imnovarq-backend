// Spec 009, T009: una entrega atrasada corre la tarea (RF-5).
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  CambiosCronograma,
  MOTIVOS_CLIENTE,
} from '../../src/modules/cronograma/cambios/cambios.service.js';
import { sumarDias } from '../../src/modules/cronograma/motor/calendario.js';
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
} from './apoyo/app-de-prueba.js';
import { apiCronograma, type Gantt } from './apoyo/cronograma.js';
import { apiMateriales } from './apoyo/materiales.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

describe('Atrasos por entregas (RF-5)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let api: ReturnType<typeof apiMateriales>;
  let cron: ReturnType<typeof apiCronograma>;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    const adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiMateriales(ctx, arq, adm);
    cron = apiCronograma(ctx, arq, adm);
  });
  afterAll(() => ctx?.cerrar());

  const inicio = async (obraId: string, tareaId: string) =>
    ((await cron.ver(obraId)).body as Gantt).tareas.find(
      (t) => t.id === tareaId,
    )!.inicio!;

  /** Tarea aceptada con un pedido para su primer día, aprobado y comprado para `dias` después. */
  async function conEntregaA(dias: number) {
    const base = await api.obraConPedidosPara((i) => [
      api.pedido('Látex', { fechaNecesaria: i }),
    ]);
    await api.aprobar(base.pedidoIds[0]);
    const fecha = sumarDias(base.inicio, dias);
    const c = await api.registrarCompra(base.obra.id, {
      pedidoIds: base.pedidoIds,
      proveedor: 'Corralón',
      monto: '100.00',
      moneda: 'ARS',
      paga: 'ESTUDIO',
      entrega: api.entrega(base.contratista.usuarioId, { fecha }),
    });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    return { ...base, fecha, entregaId: c.body.entrega.id as string };
  }

  it('una entrega posterior a la fecha necesaria corre la tarea al día de obra siguiente, sin cambiar su estado (CA-5.1)', async () => {
    const o = await conEntregaA(7);
    await esperarA(async () => (await inicio(o.obra.id, o.tareaId)) > o.fecha);
    expect(await inicio(o.obra.id, o.tareaId)).toBe(
      (
        await ctx.prisma.ocupacionTarea.findFirstOrThrow({
          where: { tareaId: o.tareaId },
          orderBy: { fecha: 'asc' },
        })
      ).fecha
        .toISOString()
        .slice(0, 10),
    );
    expect(
      (await ctx.prisma.tarea.findUniqueOrThrow({ where: { id: o.tareaId } }))
        .estado,
    ).toBe('ACEPTADA');
    // CA-5.2: el contratista recibe sus tareas con las fechas nuevas (007).
    await esperarA(
      async () =>
        ctx.dobles.notificador.de(o.contratista.email, 'TAREAS_REPROGRAMADAS')
          .length > 0,
    );
  });

  it('reprogramar la entrega antes de la fecha necesaria devuelve la tarea a su lugar (CA-5.1)', async () => {
    const o = await conEntregaA(7);
    await esperarA(async () => (await inicio(o.obra.id, o.tareaId)) > o.fecha);
    const r = await api.patch(
      `/materiales/entregas/${o.entregaId}/programacion`,
      {
        version: await api.versionEntrega(o.entregaId),
        ...api.entrega(o.contratista.usuarioId, { fecha: o.inicio }),
      },
    );
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    await esperarA(
      async () => (await inicio(o.obra.id, o.tareaId)) === o.inicio,
    );
  });

  it('el recálculo usa el motivo genérico para el cliente, sin pedidos ni proveedores (CA-5.2)', async () => {
    const spy = vi.spyOn(ctx.app.get(CambiosCronograma), 'recalcular');
    const o = await conEntregaA(7);
    await esperarA(async () => (await inicio(o.obra.id, o.tareaId)) > o.fecha);
    expect(spy).toHaveBeenCalledWith(o.obra.id, MOTIVOS_CLIENTE.ENTREGA);
    expect(MOTIVOS_CLIENTE.ENTREGA).not.toMatch(/Látex|Corralón/);
    spy.mockRestore();
  });
});
