// Spec 013, T005: el cliente elige y comenta (RF-2). Ve las opciones como
// fichas y elige una (también vencida, H4); la elección es final para él y la
// Arquitecta la reabre con motivo solo con la compra Por comprar (H5);
// comentarios inmutables con aviso a la otra parte (H16); contacto Completo
// elige, Solo lectura 403; estados de la obra (H11) y concurrencia.
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';
import {
  apiTerminaciones,
  type Seleccion,
  type VistaTerminaciones,
} from './apoyo/terminaciones.js';

describe('Terminaciones: elección y comentarios (RF-2)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let adm: Sesion;
  let api: ReturnType<typeof apiTerminaciones>;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiTerminaciones(ctx, arq, adm);
  });
  afterAll(() => ctx?.cerrar());

  it('el cliente ve las fichas y elige una opción libre: ELEGIDA y Por comprar, sin venta; historial, auditoría con contexto y email a la Arquitecta (CA-2.1, CA-2.4)', async () => {
    const o = await api.obraConCliente();
    const s = await api.seleccion(o.obra.id);

    const v = await api.vista(o.obra.id, o.cliente);
    expect(v.status, JSON.stringify(v.body)).toBe(200);
    const vista = v.body as VistaTerminaciones;
    expect(vista.puedo).toEqual({ crear: false, agendar: false });
    const ficha = vista.selecciones.find((x) => x.id === s.id)!;
    expect(ficha).toMatchObject({
      estado: 'ABIERTA',
      vencida: false,
      puedo: {
        elegir: true,
        comentar: true,
        prorrogar: false,
        cancelar: false,
        reabrir: false,
        marcarCompra: false,
      },
    });
    expect(ficha.opciones.map((x) => x.titulo)).toEqual(
      s.opciones.map((x) => x.titulo),
    );
    expect(ficha.opciones[0]).toMatchObject({
      recomendada: true,
      precioOrientativo: '85000.00',
      link: s.opciones[0].link,
    });

    const opcion = s.opciones[1];
    const r = await api.elegir(s.id, opcion.id, o.cliente);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body as Seleccion).toMatchObject({
      id: s.id,
      estado: 'ELEGIDA',
      opcionElegidaId: opcion.id,
      elegidaEn: expect.any(String),
      estadoCompra: 'POR_COMPRAR',
      via: null,
      venta: null,
      version: 1,
      puedo: { elegir: false, comentar: true },
    });

    // Elegir una opción libre no crea venta (regla 3).
    expect(await ctx.prisma.venta.count({ where: { obraId: o.obra.id } })).toBe(
      0,
    );
    const fila = await ctx.prisma.seleccion.findUniqueOrThrow({
      where: { id: s.id },
    });
    expect(fila).toMatchObject({
      elegidaPor: o.usuario.id,
      ventaId: null,
      viaCompra: null,
    });
    expect(
      (
        await ctx.prisma.cambioSeleccion.findMany({
          where: { seleccionId: s.id },
          orderBy: { createdAt: 'asc' },
          select: { de: true, a: true, opcionId: true, usuarioId: true },
        })
      ).at(-1),
    ).toEqual({
      de: 'ABIERTA',
      a: 'ELEGIDA',
      opcionId: opcion.id,
      usuarioId: o.usuario.id,
    });
    const audit = (await api.auditoria(s.id)).find(
      (x) => x.accion === 'TERMINACIONES_ELECCION',
    );
    expect(audit).toMatchObject({
      entidad: 'seleccion',
      usuarioId: o.usuario.id,
      obraId: o.obra.id,
      ip: expect.any(String),
    });
    const aviso = await api.esperarEmail(
      arq.email,
      'SELECCION_ELEGIDA',
      'seleccionId',
      s.id,
    );
    expect(aviso.datos).toMatchObject({
      titulo: s.titulo,
      opcion: opcion.titulo,
      obraId: o.obra.id,
    });
  });

  it('errores: opción de otra selección 422 OPCION_INVALIDA; versión vieja 409 SELECCION_MODIFICADA; elegir dos veces 409 TRANSICION_INVALIDA (CA-2.1)', async () => {
    const o = await api.obraConCliente();
    const s = await api.seleccion(o.obra.id);
    const otra = await api.seleccion(o.obra.id);
    esProblema(
      await api.elegir(s.id, otra.opciones[0].id, o.cliente),
      422,
      'OPCION_INVALIDA',
    );
    esProblema(
      await api.elegir(s.id, s.opciones[0].id, o.cliente, 9),
      409,
      'SELECCION_MODIFICADA',
    );
    expect((await api.elegir(s.id, s.opciones[0].id, o.cliente)).status).toBe(
      200,
    );
    esProblema(
      await api.elegir(s.id, s.opciones[1].id, o.cliente),
      409,
      'TRANSICION_INVALIDA',
    );
  });

  it('eligen el titular y el contacto Completo; Solo lectura, Arquitecta, Administración y Diseñador 403 (CA-2.1, N-060)', async () => {
    const o = await api.obraConDisenador();
    const lectura = await api.contacto(o.ficha.id, 'SOLO_LECTURA');
    const completo = await api.contacto(o.ficha.id, 'COMPLETO');
    const s = await api.seleccion(o.obra.id);
    const obtenido: Record<string, number> = {};
    for (const [quien, ses] of Object.entries({
      lectura: lectura.sesion,
      arq,
      adm,
      dis: o.dis,
    }))
      obtenido[quien] = (await api.elegir(s.id, s.opciones[0].id, ses)).status;
    expect(obtenido).toEqual({ lectura: 403, arq: 403, adm: 403, dis: 403 });

    // La vista del contacto Solo lectura no ofrece elegir ni comentar.
    const vl = await api.vista(o.obra.id, lectura.sesion);
    expect(
      (vl.body as VistaTerminaciones).selecciones.find((x) => x.id === s.id)
        ?.puedo,
    ).toMatchObject({ elegir: false, comentar: false, pagar: false });

    const r = await api.elegir(s.id, s.opciones[0].id, completo.sesion);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(
      (await ctx.prisma.seleccion.findUniqueOrThrow({ where: { id: s.id } }))
        .elegidaPor,
    ).toBe(completo.usuario.id);
  });

  it('vencida se puede elegir mientras siga Abierta (H4)', async () => {
    const o = await api.obraConCliente();
    const s = await api.seleccion(o.obra.id, { fechaLimite: api.hoy() });
    await ctx.prisma.seleccion.update({
      where: { id: s.id },
      data: { fechaLimite: new Date(`${api.hoy(-3)}T00:00:00Z`) },
    });
    const d = await api.detalle(s.id, o.cliente);
    expect(d.status, JSON.stringify(d.body)).toBe(200);
    expect(d.body).toMatchObject({
      vencida: true,
      fechaLimite: api.hoy(-3),
      puedo: { elegir: true },
    });
    const r = await api.elegir(s.id, s.opciones[0].id, o.cliente);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.estado).toBe('ELEGIDA');
  });

  it('comentarios: el cliente y la Arquitecta comentan con email a la otra parte; inmutables e idempotentes; Solo lectura y Diseñador 403; vacío 400; cancelada 409 (CA-2.1, H16)', async () => {
    const o = await api.obraConDisenador();
    const lectura = await api.contacto(o.ficha.id, 'SOLO_LECTURA');
    const s = await api.seleccion(o.obra.id);

    const id = crypto.randomUUID();
    const c = await api.comentar(s.id, '¿Viene en negro mate?', o.cliente, id);
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    expect(c.body).toEqual({
      id,
      autor: { nombre: expect.any(String), rol: 'CLIENTE' },
      texto: '¿Viene en negro mate?',
      creadoEn: expect.any(String),
    });
    expect(
      (await api.comentar(s.id, '¿Viene en negro mate?', o.cliente, id)).status,
    ).toBe(200);
    esProblema(
      await api.comentar(s.id, 'Otro texto', o.cliente, id),
      409,
      'ID_EN_USO',
    );
    const aArq = await api.esperarEmail(
      arq.email,
      'COMENTARIO_SELECCION',
      'comentarioId',
      id,
    );
    expect(aArq.datos).toMatchObject({
      texto: '¿Viene en negro mate?',
      destino: 'ESTUDIO',
    });

    const idArq = crypto.randomUUID();
    expect(
      (await api.comentar(s.id, 'Sí, también en negro', arq, idArq)).status,
    ).toBe(201);
    const aCli = await api.esperarEmail(
      o.usuario.email,
      'COMENTARIO_SELECCION',
      'comentarioId',
      idArq,
    );
    expect(aCli.datos).toMatchObject({ destino: 'CLIENTE' });

    esProblema(await api.comentar(s.id, '', o.cliente), 400, 'VALIDACION');
    esProblema(
      await api.comentar(s.id, 'x'.repeat(1001), o.cliente),
      400,
      'VALIDACION',
    );
    for (const ses of [lectura.sesion, o.dis, adm])
      expect((await api.comentar(s.id, 'Hola', ses)).status).toBe(403);

    const d = await api.detalle(s.id, o.cliente);
    expect(
      (d.body as Seleccion).comentarios!.map((x) => [x.id, x.autor.rol]),
    ).toEqual([
      [id, 'CLIENTE'],
      [idArq, 'ARQUITECTA'],
    ]);

    await api.cancelar(s.id, 'Se cambia el modelo');
    esProblema(
      await api.comentar(s.id, 'Tarde', o.cliente),
      409,
      'TRANSICION_INVALIDA',
    );
  });

  it('reabrir: la Arquitecta con motivo, solo con la compra Por comprar; vuelve a ABIERTA, avisa al titular y deja historial; el cliente no reabre (H5)', async () => {
    const o = await api.obraConCliente();
    const s = await api.seleccion(o.obra.id);
    esProblema(
      await api.reabrir(s.id, 'Abierta todavía'),
      409,
      'TRANSICION_INVALIDA',
    );
    await api.elegir(s.id, s.opciones[0].id, o.cliente);
    esProblema(await api.reabrir(s.id, undefined), 400, 'VALIDACION');
    expect((await api.reabrir(s.id, 'x', o.cliente)).status).toBe(403);
    const r = await api.reabrir(s.id, 'Se discontinuó el modelo');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({
      estado: 'ABIERTA',
      opcionElegidaId: null,
      elegidaEn: null,
      estadoCompra: null,
    });
    expect(
      (
        await ctx.prisma.cambioSeleccion.findMany({
          where: { seleccionId: s.id },
          orderBy: { createdAt: 'asc' },
          select: { de: true, a: true, motivo: true },
        })
      ).at(-1),
    ).toEqual({
      de: 'ELEGIDA',
      a: 'ABIERTA',
      motivo: 'Se discontinuó el modelo',
    });
    expect((await api.auditoria(s.id)).map((x) => x.accion)).toContain(
      'TERMINACIONES_SELECCION_REABIERTA',
    );
    const aviso = await api.esperarEmail(
      o.usuario.email,
      'SELECCION_REABIERTA',
      'seleccionId',
      s.id,
    );
    expect(aviso.datos).toMatchObject({ motivo: 'Se discontinuó el modelo' });

    // Vuelve a elegir; con la compra avanzada ya no se reabre.
    expect((await api.elegir(s.id, s.opciones[1].id, o.cliente)).status).toBe(
      200,
    );
    expect((await api.marcarCompra(s.id, 'COMPRADO', 'ESTUDIO')).status).toBe(
      200,
    );
    esProblema(
      await api.reabrir(s.id, 'Muy tarde'),
      409,
      'TRANSICION_INVALIDA',
    );
  });

  it('estados de la obra: se elige en En curso y Suspendida; en Finalizada y Cancelada 409 TRANSICION_INVALIDA (H11)', async () => {
    const obtenido: Record<string, number> = {};
    for (const estado of [
      'EN_CURSO',
      'SUSPENDIDA',
      'FINALIZADA',
      'CANCELADA',
    ] as const) {
      const o = await api.obraConCliente();
      const s = await api.seleccion(o.obra.id);
      await api.forzarEstado(o.obra.id, estado);
      const r = await api.elegir(s.id, s.opciones[0].id, o.cliente);
      obtenido[estado] = r.status;
      if (r.status === 409) esProblema(r, 409, 'TRANSICION_INVALIDA');
    }
    expect(obtenido).toEqual({
      EN_CURSO: 200,
      SUSPENDIDA: 200,
      FINALIZADA: 409,
      CANCELADA: 409,
    });
  }, 60_000);

  it('concurrencia: el titular y el contacto Completo eligen a la vez; gana uno y la venta es una sola (plan §10)', async () => {
    const o = await api.obraConCliente();
    const completo = await api.contacto(o.ficha.id, 'COMPLETO');
    const p = await api.producto();
    const op = api.opcionCatalogo(p.id, '1');
    const s = await api.seleccion(o.obra.id, {
      opciones: [api.opcionLibre(), op],
    });
    const version = await api.versionSeleccion(s.id);
    const rs = await Promise.all([
      api.elegir(s.id, op.id!, o.cliente, version),
      api.elegir(s.id, op.id!, completo.sesion, version),
    ]);
    expect(rs.map((x) => x.status).sort((a, b) => a - b)).toEqual([200, 409]);
    expect(await ctx.prisma.venta.count({ where: { obraId: o.obra.id } })).toBe(
      1,
    );
  });

  it('comentar exige APROBAR de catalogo-estudio-ventas al cliente: sin él, 403 y puedo.comentar en false; la Arquitecta sigue comentando (T019, N-060)', async () => {
    const o = await api.obraConCliente();
    const s = await api.seleccion(o.obra.id);
    const fila = {
      perfil: 'CLIENTE',
      recurso: 'catalogo-estudio-ventas',
      accion: 'APROBAR',
    } as const;
    // La fila puede no existir: semilla.e2e-spec borra y vuelve a sembrar los permisos.
    const antes = await ctx.prisma.permiso.findUnique({
      where: { perfil_recurso_accion: fila },
    });
    await ctx.prisma.permiso.upsert({
      where: { perfil_recurso_accion: fila },
      create: { ...fila, permitido: false, editable: true },
      update: { permitido: false },
    });
    try {
      esProblema(
        await api.comentar(s.id, '¿Hay en gris?', o.cliente),
        403,
        'SIN_PERMISO',
      );
      const d = await api.detalle(s.id, o.cliente);
      expect((d.body as Seleccion).puedo).toMatchObject({
        elegir: false,
        comentar: false,
      });
      expect((await api.comentar(s.id, 'Sí, hay', arq)).status).toBe(201);
    } finally {
      if (antes)
        await ctx.prisma.permiso.update({
          where: { perfil_recurso_accion: fila },
          data: { permitido: antes.permitido },
        });
      else
        await ctx.prisma.permiso.delete({
          where: { perfil_recurso_accion: fila },
        });
    }
    expect((await api.comentar(s.id, '¿Hay en gris?', o.cliente)).status).toBe(
      201,
    );
  });

  it('reabrir exige la obra en movimiento: en Finalizada y Cancelada 409 TRANSICION_INVALIDA y puedo.reabrir en false (H11, T019)', async () => {
    const obtenido: Record<string, number> = {};
    for (const estado of ['SUSPENDIDA', 'FINALIZADA', 'CANCELADA'] as const) {
      const o = await api.obraConCliente();
      const s = await api.seleccion(o.obra.id);
      await api.elegir(s.id, s.opciones[0].id, o.cliente);
      await api.forzarEstado(o.obra.id, estado);
      const d = await api.detalle(s.id, arq);
      expect((d.body as Seleccion).puedo.reabrir, estado).toBe(
        estado === 'SUSPENDIDA',
      );
      const r = await api.reabrir(s.id, 'Cambio de idea');
      obtenido[estado] = r.status;
      if (r.status === 409) esProblema(r, 409, 'TRANSICION_INVALIDA');
    }
    expect(obtenido).toEqual({
      SUSPENDIDA: 200,
      FINALIZADA: 409,
      CANCELADA: 409,
    });
  }, 60_000);

  it('concurrencia: la Arquitecta reabre y el cliente paga a la vez; gana uno, el otro 409 y la venta queda coherente (H5, T019)', async () => {
    const o = await api.obraConCliente();
    const a = await api.ventaElegida(o);
    const comprobanteId = await api.subirComprobanteVenta(o.obra.id, o.cliente);
    const [reabrir, pagar] = await Promise.all([
      api.reabrir(a.seleccion.id, 'Otro modelo'),
      api.pagarVenta(a.ventaId, o.obra.id, o.cliente, { comprobanteId }),
    ]);
    const venta = await ctx.prisma.venta.findUniqueOrThrow({
      where: { id: a.ventaId },
      include: { pagos: true },
    });
    const sel = await ctx.prisma.seleccion.findUniqueOrThrow({
      where: { id: a.seleccion.id },
    });
    if (reabrir.status === 200) {
      expect(pagar.status, JSON.stringify(pagar.body)).toBe(409);
      expect(venta.estado).toBe('ANULADA');
      expect(venta.pagos).toEqual([]);
      expect(sel).toMatchObject({ estado: 'ABIERTA', ventaId: null });
    } else {
      expect(pagar.status, JSON.stringify(pagar.body)).toBe(201);
      esProblema(reabrir, 409, 'VENTA_CON_COBRO');
      expect(venta.estado).toBe('POR_COBRAR');
      expect(venta.pagos.map((x) => x.estado)).toEqual(['SUBIDO']);
      expect(sel).toMatchObject({ estado: 'ELEGIDA', ventaId: a.ventaId });
    }
  });
});
