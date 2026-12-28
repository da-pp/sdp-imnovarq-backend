// Spec 009, T017: avisos, Google Calendar de entregas y obra cancelada.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
} from './apoyo/app-de-prueba.js';
import { apiMateriales } from './apoyo/materiales.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

describe('Avisos y calendario de materiales', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let api: ReturnType<typeof apiMateriales>;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    api = apiMateriales(ctx, arq, await sesionComo(ctx, 'ADMINISTRACION'));
    ctx.dobles.calendario.levantar();
    const r = await ctx
      .http()
      .post('/api/v1/integraciones/google-calendar/conectar')
      .set(arq.auth)
      .send({ codigo: `codigo-${Date.now()}` });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
  });
  afterAll(() => ctx?.cerrar());

  const evento = async (entregaId: string) => {
    const e = await ctx.prisma.entregaMaterial.findUniqueOrThrow({
      where: { id: entregaId },
    });
    return e.googleEventId
      ? ctx.dobles.calendario.eventos.get(e.googleEventId)
      : undefined;
  };

  it('la entrega se publica en el calendario de la Arquitecta, se mueve al reprogramar y se cancela (H9)', async () => {
    const o = await api.obraConCompra();
    const e = await esperarA(() => evento(o.entregaId));
    expect(e.titulo).toContain('Entrega de materiales');
    expect(e.inicio.toISOString()).toBe('2027-01-04T12:00:00.000Z');
    expect(e.fin.toISOString()).toBe('2027-01-04T15:00:00.000Z');

    const r = await api.patch(
      `/materiales/entregas/${o.entregaId}/programacion`,
      {
        version: await api.versionEntrega(o.entregaId),
        ...api.entrega(o.contratista.usuarioId, {
          fecha: '2027-01-05',
          desde: '14:00',
          hasta: '15:00',
        }),
      },
    );
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    await esperarA(
      async () =>
        (await evento(o.entregaId))?.inicio.toISOString() ===
        '2027-01-05T17:00:00.000Z',
    );
    await esperarA(
      async () =>
        ctx.dobles.notificador.de(o.contratista.email, 'ENTREGA_REPROGRAMADA')
          .length > 0,
    );

    await api.post(`/materiales/entregas/${o.entregaId}/cancelar`, {
      version: await api.versionEntrega(o.entregaId),
      motivo: 'Sin stock',
    });
    await esperarA(async () => (await evento(o.entregaId))?.cancelado === true);
    await esperarA(
      async () =>
        ctx.dobles.notificador.de(o.contratista.email, 'ENTREGA_CANCELADA')
          .length > 0,
    );
  });

  it('el pedido rechazado le avisa al contratista y los nuevos a la Arquitecta (CA-1.2)', async () => {
    const o = await api.obraConPedidos();
    await esperarA(
      async () =>
        ctx.dobles.notificador.de(arq.email, 'PEDIDOS_MATERIAL_NUEVOS').length >
        0,
    );
    await api.post(`/materiales/pedidos/${o.pedidoIds[0]}/rechazar`, {
      version: await api.versionPedido(o.pedidoIds[0]),
      motivo: 'Ya hay en obra',
    });
    await esperarA(
      async () =>
        ctx.dobles.notificador.de(
          o.contratista.email,
          'PEDIDO_MATERIAL_RECHAZADO',
        ).length > 0,
    );
  });

  it('al cancelarse la obra, los pedidos sin comprar pasan a Rechazado con motivo', async () => {
    const o = await api.obraConPedidos();
    await api.aprobar(o.pedidoIds[0]);
    const obra = await ctx.prisma.obra.findUniqueOrThrow({
      where: { id: o.obra.id },
    });
    const r = await api.post(`/obras/${o.obra.id}/cancelar`, {
      version: obra.version,
      motivo: 'Se cae la obra',
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    await esperarA(async () => {
      const ps = await ctx.prisma.pedidoMaterialTarea.findMany({
        where: { id: { in: o.pedidoIds } },
      });
      return ps.every(
        (p) => p.estado === 'RECHAZADO' && p.motivoRechazo === 'Obra cancelada',
      );
    });
  });
});
