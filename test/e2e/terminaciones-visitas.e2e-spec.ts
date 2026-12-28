// Spec 013, T006: visitas de compras (RF-5, H13, N-062). La Arquitecta agenda,
// modifica y cancela; la visita aparece en su agenda (`GET /visitas-compras`)
// y en Google Calendar por outbox (como las entregas de la 009); al conectar
// se publican las futuras; el cliente la ve en su obra y recibe emails con
// fecha, lugar y lista; las compras resultantes van por la 012 y la 009 sin
// cambios (CA-5.2).
import { randomUUID } from 'node:crypto';
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';
import {
  apiTerminaciones,
  DIA,
  type ItemLista,
  type Visita,
  type VistaTerminaciones,
} from './apoyo/terminaciones.js';

const MIN = 60_000;

describe('Terminaciones: visitas de compras (RF-5)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let adm: Sesion;
  let api: ReturnType<typeof apiTerminaciones>;
  const codigo = `codigo-visitas-${Date.now()}`;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiTerminaciones(ctx, arq, adm);
    ctx.dobles.calendario.levantar();
  });
  afterAll(async () => {
    await ctx?.prisma.conexionGoogle.deleteMany({
      where: { usuarioId: arq.usuarioId },
    });
    await ctx?.cerrar();
  });

  const conectar = () =>
    ctx
      .http()
      .post('/api/v1/integraciones/google-calendar/conectar')
      .set(arq.auth)
      .send({ codigo });

  const evento = async (visitaId: string) => {
    const v = await ctx.prisma.visitaCompras.findUniqueOrThrow({
      where: { id: visitaId },
    });
    return v.googleEventId
      ? ctx.dobles.calendario.eventos.get(v.googleEventId)
      : undefined;
  };

  it('al conectar Google Calendar se publican las visitas futuras, no las pasadas, las canceladas ni las de obras canceladas (CA-5.1, T019)', async () => {
    await ctx.prisma.conexionGoogle.deleteMany({
      where: { usuarioId: arq.usuarioId },
    });
    const o = await api.obraConCliente();
    const futura = await api.visita(o.obra.id);
    const cancelada = await api.visita(o.obra.id);
    expect(
      (await api.cancelarVisita(cancelada.id, 'No hace falta')).status,
    ).toBe(200);
    const pasada = await ctx.prisma.visitaCompras.create({
      data: {
        obraId: o.obra.id,
        inicio: new Date(Date.now() - 5 * DIA),
        lugar: 'Corralón',
        lista: ['Cerámicos'],
        programadaEn: new Date(Date.now() - 10 * DIA),
        creadaPor: arq.usuarioId,
      },
    });
    const oCancelada = await api.obraConCliente();
    const deObraCancelada = await api.visita(oCancelada.obra.id);
    await api.forzarEstado(oCancelada.obra.id, 'CANCELADA');
    // Sin conexión no hay evento.
    await new Promise((ok) => setTimeout(ok, 300));
    expect(await evento(futura.id)).toBeUndefined();

    const r = await conectar();
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const e = await esperarA(() => evento(futura.id), { timeoutMs: 10_000 });
    expect(e).toMatchObject({
      refreshToken: `refresh-${codigo}`,
      titulo: expect.stringContaining('Visita de compras'),
      inicio: new Date(futura.inicio),
      fin: new Date(futura.fin),
      cancelado: false,
    });
    expect(e.titulo).toContain(o.obra.nombre);
    expect(await evento(pasada.id)).toBeUndefined();
    expect(await evento(cancelada.id)).toBeUndefined();
    expect(await evento(deObraCancelada.id)).toBeUndefined();
  });

  it('agendar: AGENDADA con fin según la duración, idempotente, auditada; email al titular con fecha, lugar y lista; evento en Google; en la agenda de la Arquitecta y en la obra del cliente (CA-5.1, CA-5.1b)', async () => {
    const o = await api.obraConCliente();
    const inicio = api.ahoraMas(4 * DIA);
    const cuerpo = api.cuerpoVisita({
      inicio: inicio.toISOString(),
      duracionMin: 90,
      lugar: 'Sanitarios Norte, Av. Rivadavia 5000',
      lista: ['Grifería baño principal', 'Inodoro y bidet'],
    });
    const r = await api.agendarVisita(o.obra.id, cuerpo);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toEqual({
      id: cuerpo.id,
      inicio: inicio.toISOString(),
      fin: new Date(inicio.getTime() + 90 * MIN).toISOString(),
      lugar: cuerpo.lugar,
      lista: cuerpo.lista,
      estado: 'AGENDADA',
      pasada: false,
      motivo: null,
      version: 0,
    });
    expect((await api.agendarVisita(o.obra.id, cuerpo)).status).toBe(200);
    esProblema(
      await api.agendarVisita(o.obra.id, { ...cuerpo, lugar: 'Otro lugar' }),
      409,
      'ID_EN_USO',
    );
    expect((await api.auditoria(cuerpo.id))[0]).toMatchObject({
      accion: 'TERMINACIONES_VISITA_AGENDADA',
      entidad: 'visita-compras',
      usuarioId: arq.usuarioId,
      obraId: o.obra.id,
      ip: expect.any(String),
    });
    const fila = await ctx.prisma.visitaCompras.findUniqueOrThrow({
      where: { id: cuerpo.id },
    });
    expect(fila.programadaEn).toBeInstanceOf(Date);
    expect(fila.recordatorioEnviadoEn).toBeNull();

    const aviso = await api.esperarEmail(
      o.usuario.email,
      'VISITA_COMPRAS_AGENDADA',
      'visitaId',
      cuerpo.id,
    );
    expect(aviso.datos).toMatchObject({
      lugar: cuerpo.lugar,
      lista: cuerpo.lista,
      inicio: inicio.toISOString(),
    });

    const e = await esperarA(() => evento(cuerpo.id), { timeoutMs: 10_000 });
    expect(e).toMatchObject({
      inicio,
      fin: new Date(inicio.getTime() + 90 * MIN),
      cancelado: false,
    });

    const agenda = await api.agendaVisitas(
      new Date(inicio.getTime() - DIA),
      new Date(inicio.getTime() + DIA),
    );
    expect(agenda.status, JSON.stringify(agenda.body)).toBe(200);
    expect(
      (agenda.body as { id: string }[]).find((x) => x.id === cuerpo.id),
    ).toEqual({
      id: cuerpo.id,
      obra: { id: o.obra.id, nombre: o.obra.nombre },
      inicio: inicio.toISOString(),
      fin: new Date(inicio.getTime() + 90 * MIN).toISOString(),
      lugar: cuerpo.lugar,
      lista: cuerpo.lista,
      estado: 'AGENDADA',
    });

    for (const s of [o.cliente, arq]) {
      const v = await api.vista(o.obra.id, s);
      expect(v.status, JSON.stringify(v.body)).toBe(200);
      expect((v.body as VistaTerminaciones).visitas).toEqual([r.body]);
    }
  });

  it('modificar: renueva la programación y el recordatorio, email al titular y Google mueve el mismo evento; versión vieja 409 (CA-5.1b, H13)', async () => {
    const o = await api.obraConCliente();
    const v = await api.visita(o.obra.id);
    const antes = await esperarA(() => evento(v.id), { timeoutMs: 10_000 });
    await ctx.prisma.visitaCompras.update({
      where: { id: v.id },
      data: { recordatorioEnviadoEn: new Date() },
    });
    const programadaAntes = (
      await ctx.prisma.visitaCompras.findUniqueOrThrow({ where: { id: v.id } })
    ).programadaEn;

    esProblema(
      await api.modificarVisita(v.id, { lugar: 'x' }, arq, 5),
      409,
      'VISITA_MODIFICADA',
    );
    const nuevo = api.ahoraMas(6 * DIA);
    const r = await api.modificarVisita(v.id, {
      inicio: nuevo.toISOString(),
      lista: ['Revestimiento cocina'],
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({
      inicio: nuevo.toISOString(),
      lista: ['Revestimiento cocina'],
      lugar: v.lugar,
      estado: 'AGENDADA',
      version: 1,
    });
    const fila = await ctx.prisma.visitaCompras.findUniqueOrThrow({
      where: { id: v.id },
    });
    expect(fila.recordatorioEnviadoEn).toBeNull();
    expect(fila.programadaEn.getTime()).toBeGreaterThan(
      programadaAntes.getTime(),
    );
    const aviso = await api.esperarEmail(
      o.usuario.email,
      'VISITA_COMPRAS_MODIFICADA',
      'visitaId',
      v.id,
    );
    expect(aviso.datos).toMatchObject({ lista: ['Revestimiento cocina'] });
    const movido = await esperarA(
      async () => {
        const e = await evento(v.id);
        return e?.inicio.getTime() === nuevo.getTime() ? e : undefined;
      },
      { timeoutMs: 10_000 },
    );
    expect(movido.id).toBe(antes.id);
    expect((await api.auditoria(v.id)).map((x) => x.accion)).toContain(
      'TERMINACIONES_VISITA_MODIFICADA',
    );
  });

  it('cancelar: con motivo (sin motivo 400), email al titular, Google cancela el evento, sale de la agenda y ya no se modifica (CA-5.1b, H13)', async () => {
    const o = await api.obraConCliente();
    const v = await api.visita(o.obra.id);
    await esperarA(() => evento(v.id), { timeoutMs: 10_000 });
    esProblema(await api.cancelarVisita(v.id, undefined), 400, 'VALIDACION');
    const r = await api.cancelarVisita(v.id, 'El local cerró ese día');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({
      estado: 'CANCELADA',
      motivo: 'El local cerró ese día',
    });
    await api.esperarEmail(
      o.usuario.email,
      'VISITA_COMPRAS_CANCELADA',
      'visitaId',
      v.id,
    );
    await esperarA(async () => (await evento(v.id))?.cancelado === true, {
      timeoutMs: 10_000,
    });
    expect((await api.auditoria(v.id)).map((x) => x.accion)).toContain(
      'TERMINACIONES_VISITA_CANCELADA',
    );
    const inicio = new Date(v.inicio);
    const agenda = await api.agendaVisitas(
      new Date(inicio.getTime() - DIA),
      new Date(inicio.getTime() + DIA),
    );
    expect((agenda.body as { id: string }[]).map((x) => x.id)).not.toContain(
      v.id,
    );
    esProblema(
      await api.modificarVisita(v.id, { lugar: 'Otro' }),
      409,
      'TRANSICION_INVALIDA',
    );
    esProblema(
      await api.cancelarVisita(v.id, 'otra vez'),
      409,
      'TRANSICION_INVALIDA',
    );
  });

  it('la visita pasada se muestra como realizada (H13)', async () => {
    const o = await api.obraConCliente();
    const pasada = await ctx.prisma.visitaCompras.create({
      data: {
        obraId: o.obra.id,
        inicio: new Date(Date.now() - 2 * DIA),
        lugar: 'Corralón',
        lista: ['Cerámicos'],
        programadaEn: new Date(Date.now() - 9 * DIA),
        creadaPor: arq.usuarioId,
      },
    });
    const v = await api.vista(o.obra.id, o.cliente);
    expect(
      (v.body as VistaTerminaciones).visitas!.find((x) => x.id === pasada.id),
    ).toMatchObject({ estado: 'AGENDADA', pasada: true });
  });

  it('forma: inicio pasado, lugar vacío, lista vacía o de 31 líneas, línea de 201 caracteres y duración fuera de 15..480 dan 400; rango de agenda de más de 62 días 400 (H13, N-062)', async () => {
    const o = await api.obraConCliente();
    const casos: Record<string, object> = {
      'inicio pasado': { inicio: api.ahoraMas(-DIA).toISOString() },
      'lugar vacío': { lugar: '' },
      'lista vacía': { lista: [] },
      '31 líneas': { lista: Array.from({ length: 31 }, (_, i) => `Ítem ${i}`) },
      'línea larga': { lista: ['x'.repeat(201)] },
      'duración corta': { duracionMin: 10 },
      'duración larga': { duracionMin: 481 },
    };
    const obtenido: Record<string, unknown> = {};
    for (const [caso, d] of Object.entries(casos)) {
      const r = await api.agendarVisita(o.obra.id, d);
      obtenido[caso] = { status: r.status, codigo: r.body?.codigo };
    }
    expect(obtenido).toEqual(
      Object.fromEntries(
        Object.keys(casos).map((k) => [
          k,
          { status: 400, codigo: 'VALIDACION' },
        ]),
      ),
    );
    // Sin duración: 120 minutos por defecto.
    const inicio = api.ahoraMas(2 * DIA);
    const r = await api.agendarVisita(o.obra.id, {
      inicio: inicio.toISOString(),
      duracionMin: undefined,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect((r.body as Visita).fin).toBe(
      new Date(inicio.getTime() + 120 * MIN).toISOString(),
    );
    esProblema(
      await api.agendaVisitas(new Date(), new Date(Date.now() + 63 * DIA)),
      400,
      'VALIDACION',
    );
  });

  it('solo la Arquitecta agenda, modifica, cancela y ve la agenda de visitas; obra Finalizada o Cancelada 409 (H11)', async () => {
    const o = await api.obraConDisenador();
    const v = await api.visita(o.obra.id);
    const quienes: Record<string, Sesion> = {
      cliente: o.cliente,
      adm,
      dis: o.dis,
      contratista: await sesionComo(ctx, 'CONTRATISTA'),
      sis: await sesionComo(ctx, 'SISTEMA'),
    };
    const desde = new Date();
    const hasta = new Date(Date.now() + 30 * DIA);
    const obtenido: Record<string, number> = {};
    for (const [quien, s] of Object.entries(quienes)) {
      obtenido[`${quien} agendar`] = (
        await api.agendarVisita(o.obra.id, {}, s)
      ).status;
      obtenido[`${quien} modificar`] = (
        await api.modificarVisita(v.id, { lugar: 'x' }, s)
      ).status;
      obtenido[`${quien} cancelar`] = (
        await api.cancelarVisita(v.id, 'x', s)
      ).status;
      obtenido[`${quien} agenda`] = (
        await api.agendaVisitas(desde, hasta, s)
      ).status;
    }
    expect(obtenido).toEqual(
      Object.fromEntries(Object.keys(obtenido).map((k) => [k, 403])),
    );
    expect(await api.versionVisita(v.id)).toBe(0);

    for (const estado of ['FINALIZADA', 'CANCELADA'] as const) {
      const otra = await api.obraConCliente();
      await api.forzarEstado(otra.obra.id, estado);
      esProblema(
        await api.agendarVisita(otra.obra.id),
        409,
        'TRANSICION_INVALIDA',
      );
    }
  }, 60_000);

  it('después de la visita, un gasto del cliente (012) y una compra directa (009) se cargan sin cambios, y la compra directa entra en la lista como COMPRA_DIRECTA (CA-5.2)', async () => {
    const o = await api.obraConCliente();
    await api.visita(o.obra.id);
    const cuenta = await api.gastos.cuenta(o.obra.id, 'ARS');
    const g = await api.gastos.cargarGasto(cuenta.id, o.obra.id, {
      concepto: 'Grifería comprada en la visita',
      proveedor: 'Sanitarios Norte',
      monto: '85000.00',
    });
    expect(g.status, JSON.stringify(g.body)).toBe(201);

    const directa = {
      id: randomUUID(),
      proveedor: 'Sanitarios Norte',
      descripcion: 'Inodoro y bidet',
      fecha: '2027-01-05',
      desde: '14:00',
      hasta: '16:00',
    };
    const d = await api.post(
      `/obras/${o.obra.id}/compras-directas`,
      directa,
      o.cliente,
    );
    expect(d.status, JSON.stringify(d.body)).toBe(201);

    const l = await api.listaCompras(o.obra.id);
    expect(l.status, JSON.stringify(l.body)).toBe(200);
    expect(
      (l.body as { items: ItemLista[] }).items.find(
        (x) => x.origen === 'COMPRA_DIRECTA' && x.id === directa.id,
      ),
    ).toMatchObject({
      estado: 'COMPRADO',
      enlace: { entregaId: directa.id },
    });
  });
});
