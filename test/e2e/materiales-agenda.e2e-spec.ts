// Spec 009, T009: agenda de entregas, contactos y franjas (RF-6).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { apiMateriales } from './apoyo/materiales.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

const LUNES = '2027-01-04';

describe('Agenda de entregas (RF-6)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let api: ReturnType<typeof apiMateriales>;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    api = apiMateriales(ctx, arq, await sesionComo(ctx, 'ADMINISTRACION'));
  });
  afterAll(() => ctx?.cerrar());

  const compra = (
    o: { obra: { id: string }; pedidoIds: string[] },
    entrega: object,
  ) =>
    api.registrarCompra(o.obra.id, {
      pedidoIds: o.pedidoIds,
      proveedor: 'Corralón',
      monto: '50.00',
      moneda: 'ARS',
      paga: 'ESTUDIO',
      entrega,
    });

  it('la semana de la Arquitecta muestra las entregas con franja, estado y quién recibe (CA-6.1)', async () => {
    const o = await api.obraConCompra();
    const s = await api.get(`/cronograma/semana?desde=${LUNES}`);
    expect(s.status, JSON.stringify(s.body)).toBe(200);
    const e = s.body.entregas.find(
      (x: { entregaId: string }) => x.entregaId === o.entregaId,
    );
    expect(e).toMatchObject({
      obraId: o.obra.id,
      obra: expect.any(String),
      fecha: LUNES,
      desde: '09:00',
      hasta: '12:00',
      estado: 'EN_TRANSITO',
      recibe: 'CONTRATISTA',
      descripcion: expect.stringContaining('Látex'),
    });
    // Las canceladas no aparecen.
    await api.post(`/materiales/entregas/${o.entregaId}/cancelar`, {
      version: await api.versionEntrega(o.entregaId),
      motivo: 'Sin stock',
    });
    const s2 = await api.get(`/cronograma/semana?desde=${LUNES}`);
    expect(
      s2.body.entregas.map((x: { entregaId: string }) => x.entregaId),
    ).not.toContain(o.entregaId);
  });

  it('recibe un encargado: contacto de la obra o del cliente; uno ajeno no vale (CA-6.2, H14)', async () => {
    const o = await api.obraConPedidos();
    await api.aprobar(o.pedidoIds[0]);
    await api.aprobar(o.pedidoIds[1]);
    const delCliente = await ctx.prisma.contactoExterno.create({
      data: {
        clienteId: o.obra.clienteId,
        nombre: 'Portero Juan',
        rol: 'Encargado',
        telefono: '1155550000',
      },
    });
    const ajeno = await ctx.prisma.contactoExterno.create({
      data: { nombre: 'Otro' },
    });
    const cs = await api.get(`/obras/${o.obra.id}/contactos-entrega`);
    expect(cs.status, JSON.stringify(cs.body)).toBe(200);
    expect(cs.body.map((c: { id: string }) => c.id)).toEqual([delCliente.id]);
    esProblema(
      await compra(o, {
        fecha: LUNES,
        desde: '09:00',
        hasta: '12:00',
        recibe: 'ENCARGADO',
        contactoExternoId: ajeno.id,
      }),
      400,
      'VALIDACION',
    );
    const r = await compra(o, {
      fecha: LUNES,
      desde: '09:00',
      hasta: '12:00',
      recibe: 'ENCARGADO',
      contactoExternoId: delCliente.id,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.entrega).toMatchObject({
      recibe: 'ENCARGADO',
      contactoExterno: {
        id: delCliente.id,
        nombre: 'Portero Juan',
        telefono: '1155550000',
      },
    });
  });

  it('franja fuera de los horarios permitidos: 422 con las franjas del día; con motivo se acepta y se audita (CA-6.3, H6)', async () => {
    const o = await api.obraConPedidos();
    await api.aprobar(o.pedidoIds[0]);
    await api.aprobar(o.pedidoIds[1]);
    await ctx.prisma.fichaTecnica.update({
      where: { obraId: o.obra.id },
      data: {
        horariosPermitidos: [
          {
            dias: ['LUN', 'MAR', 'MIE', 'JUE', 'VIE'],
            desde: '08:00',
            hasta: '12:00',
          },
          { dias: ['LUN'], desde: '12:00', hasta: '17:00' },
        ],
      },
    });
    const fuera = {
      fecha: LUNES,
      desde: '18:00',
      hasta: '19:00',
      recibe: 'CONTRATISTA',
      receptorUsuarioId: o.contratista.usuarioId,
    };
    const r = await compra(o, fuera);
    esProblema(r, 422, 'FRANJA_FUERA_DE_REGLAMENTO');
    expect(r.body.franjasPermitidas).toEqual([
      { desde: '08:00', hasta: '17:00' },
    ]);
    const ok = await compra(o, {
      ...fuera,
      motivoFueraReglamento: 'El corralón solo entrega a la tarde',
    });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(
      await ctx.prisma.registroAuditoria.count({
        where: {
          accion: 'MATERIALES_ENTREGA_FUERA_REGLAMENTO',
          entidadId: ok.body.entrega.id,
        },
      }),
    ).toBe(1);
    esProblema(
      await compra(o, { ...fuera, desde: '19:00', hasta: '18:00' }),
      400,
      'VALIDACION',
    );
  });
});
