// Spec 008, T008: aprobación, cierre del diseño y reapertura por adicional (RF-6, RF-7, RF-8).
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest';
import {
  CHAT_DISENO,
  type ChatDisenoPort,
} from '../../src/modules/diseno/puertos/puertos.js';
import {
  DOCUMENTOS,
  type DocumentosPort,
} from '../../src/modules/obras/puertos/puertos.js';
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { apiDiseno } from './apoyo/diseno.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

const API = '/api/v1';

describe('Aprobación y cierre del diseño (RF-6 a RF-8)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let api: ReturnType<typeof apiDiseno>;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    const adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiDiseno(ctx, arq, adm);
  });
  afterAll(() => ctx?.cerrar());

  const chat = () => ctx.app.get<ChatDisenoPort>(CHAT_DISENO);
  const documentos = () => ctx.app.get<DocumentosPort>(DOCUMENTOS);

  const condicionDiseno = async (obraId: string) =>
    (
      await ctx
        .http()
        .get(`${API}/obras/${obraId}/condiciones-inicio`)
        .set(arq.auth)
    ).body.condiciones.find(
      (c: { codigo: string }) => c.codigo === 'DISENO_APROBADO',
    );

  /** Adicional aceptado de la obra (003), para reabrir. */
  const adicional = (
    o: { obra: { id: string }; ficha: { id: string } },
    estado = 'ACEPTADO',
  ) =>
    ctx.prisma.presupuesto.create({
      data: {
        numero: `AD-${crypto.randomUUID().slice(0, 8)}`,
        clienteId: o.ficha.id,
        obraId: o.obra.id,
        tipo: 'OBRA',
        objeto: 'Adicional: cambio de mesada',
        direccion: 'Av. Cabildo 1234',
        vigenciaDias: 15,
        estado: estado as 'ACEPTADO',
      },
    });

  it('solo se aprueba lo que el Diseñador marcó listo; queda la constancia y avisa (CA-6.1, CA-6.2, CA-6.4)', async () => {
    const archivar = vi.spyOn(documentos(), 'alAprobarDiseno');
    const cerrarChat = vi.spyOn(chat(), 'alCerrar');
    onTestFinished(() => {
      archivar.mockRestore();
      cerrarChat.mockRestore();
    });
    const o = await api.obraConDiseno(['Cocina', 'Baño']);
    const { vid, archivoId } = await api.v1Publicada(o, 'Cocina');
    esProblema(
      await api.accion(vid, 'aprobar', o.cliente, { confirmo: true }),
      409,
      'TRANSICION_INVALIDA',
    );
    esProblema(
      await api.accion(vid, 'lista-para-aprobar', arq),
      403,
      'SIN_PERMISO',
    );
    expect(
      (await api.accion(vid, 'lista-para-aprobar', o.dis)).body
        .listaParaAprobar,
    ).toBe(true);
    await esperarA(async () =>
      ctx.dobles.notificador.de(o.usuario.email, 'DISENO_LISTO_PARA_APROBAR')
        .length
        ? true
        : null,
    );
    // Sin confirmar, no.
    esProblema(await api.accion(vid, 'aprobar', o.cliente), 400, 'VALIDACION');
    // Ni la Arquitecta ni el Diseñador aprueban por el cliente.
    esProblema(
      await api.accion(vid, 'aprobar', arq, { confirmo: true }),
      403,
      'SIN_PERMISO',
    );
    esProblema(
      await api.accion(vid, 'aprobar', o.dis, { confirmo: true }),
      403,
      'SIN_PERMISO',
    );

    const a = await ctx
      .http()
      .post(`${API}/diseno/versiones/${vid}/aprobar`)
      .set(o.cliente.auth)
      .set('User-Agent', 'Celular de prueba')
      .send({
        version: (
          await ctx.prisma.versionDiseno.findUniqueOrThrow({
            where: { id: vid },
          })
        ).version,
        confirmo: true,
      });
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    expect(a.body).toMatchObject({
      nombre: 'Cocina',
      estado: 'APROBADO',
      disenoCerrado: false,
    });
    const c = await ctx.prisma.aprobacionDiseno.findUniqueOrThrow({
      where: { versionId: vid },
    });
    expect(c).toMatchObject({
      usuarioId: o.usuario.id,
      userAgent: 'Celular de prueba',
    });
    expect(c.ip).not.toBe('');
    expect(c.texto).toContain('versión 1');
    expect(c.texto).toContain('«Cocina»');
    expect(
      await ctx.prisma.registroAuditoria.count({
        where: { accion: 'DISENO_AMBIENTE_APROBADO', obraId: o.obra.id },
      }),
    ).toBe(1);
    await esperarA(async () =>
      ctx.dobles.notificador.de(o.dis.email, 'DISENO_AMBIENTE_APROBADO')
        .length &&
      ctx.dobles.notificador.de(arq.email, 'DISENO_AMBIENTE_APROBADO').length
        ? true
        : null,
    );
    // CA-6.4: Documentos (017) recibe la versión aprobada con sus archivos.
    await esperarA(async () => (archivar.mock.calls.length ? true : null));
    expect(archivar).toHaveBeenCalledWith({
      obraId: o.obra.id,
      ambienteId: expect.any(String),
      versionId: vid,
      archivoIds: [archivoId],
    });
    // CA-7.1: un ambiente que no cierra el diseño no cierra el chat.
    expect(cerrarChat).not.toHaveBeenCalledWith(o.obra.id);
    const detalle = await api.get(`/diseno/versiones/${vid}`, o.cliente);
    expect(detalle.body.aprobacion).toMatchObject({ por: expect.any(String) });
    expect(detalle.body.estado).toBe('APROBADA');
  });

  it('un ambiente aprobado no recibe versiones, marcadores ni otra aprobación (CA-6.3)', async () => {
    const o = await api.obraConDiseno(['Cocina', 'Baño']);
    const { vid } = await api.aprobarAmbiente(o, 'Cocina');
    esProblema(
      await api.crear(o.obra.id, 'Cocina', o.dis),
      409,
      'AMBIENTE_CERRADO',
    );
    const archivo = (
      await ctx.prisma.archivoVersionDiseno.findFirstOrThrow({
        where: { versionId: vid },
      })
    ).archivoId;
    esProblema(
      await api.marcar(vid, archivo, o.cliente),
      409,
      'AMBIENTE_CERRADO',
    );
    esProblema(
      await api.accion(vid, 'aprobar', o.cliente, { confirmo: true }),
      409,
      'AMBIENTE_CERRADO',
    );
  });

  it('el último ambiente cierra el diseño: cumple la condición de inicio, avisa y cierra el chat (CA-6.3, CA-7.1)', async () => {
    const cerrarChat = vi.spyOn(chat(), 'alCerrar');
    onTestFinished(() => cerrarChat.mockRestore());
    const o = await api.obraConDiseno(['Cocina', 'Baño', 'Lavadero']);
    expect(await condicionDiseno(o.obra.id)).toMatchObject({ cumplida: false });
    await api.aprobarAmbiente(o, 'Cocina');
    // "Sin diseño" solo sin versiones.
    esProblema(
      await api.post(
        `/obras/${o.obra.id}/diseno/ambientes/excluir`,
        { ambiente: 'Cocina', motivo: 'No hace falta' },
        arq,
      ),
      409,
      'TRANSICION_INVALIDA',
    );
    esProblema(
      await api.post(
        `/obras/${o.obra.id}/diseno/ambientes/excluir`,
        { ambiente: 'Lavadero', motivo: 'Se deja como está' },
        o.dis,
      ),
      403,
      'SIN_PERMISO',
    );
    const ex = await api.post(
      `/obras/${o.obra.id}/diseno/ambientes/excluir`,
      { ambiente: 'Lavadero', motivo: 'Se deja como está' },
      arq,
    );
    expect(ex.status, JSON.stringify(ex.body)).toBe(200);
    expect(ex.body).toMatchObject({ estado: 'EXCLUIDO', disenoCerrado: false });
    // El cliente no ve el ambiente excluido.
    const r = await api.get(`/obras/${o.obra.id}/diseno`, o.cliente);
    expect(r.body.ambientes.map((a: { nombre: string }) => a.nombre)).toEqual([
      'Cocina',
    ]);

    const ultimo = await api.aprobarAmbiente(o, 'Baño');
    expect(ultimo.respuesta.body.disenoCerrado).toBe(true);
    const obra = await ctx.prisma.obra.findUniqueOrThrow({
      where: { id: o.obra.id },
    });
    expect(obra.disenoCerradoEn).not.toBeNull();
    expect(await condicionDiseno(o.obra.id)).toMatchObject({ cumplida: true });
    await esperarA(async () =>
      ctx.dobles.notificador.de(o.dis.email, 'DISENO_CERRADO').length &&
      ctx.dobles.notificador.de(arq.email, 'DISENO_CERRADO').length
        ? true
        : null,
    );
    // El evento figura publicado cuando terminaron todos sus consumidores.
    const cerrados = () =>
      ctx.publicados.filter(
        (p) =>
          p.topic === 'diseno.cerrado' &&
          (p.payload as { obraId: string }).obraId === o.obra.id,
      );
    await esperarA(async () => (cerrados().length ? true : null));
    expect(cerrados()).toHaveLength(1);
    // CA-7.1: el chat de diseño se cierra una sola vez.
    expect(
      cerrarChat.mock.calls.filter(([id]) => id === o.obra.id),
    ).toHaveLength(1);
    const resumen = await api.get(`/obras/${o.obra.id}/diseno`, arq);
    expect(resumen.body.cerrado).toBe(true);
  });

  it('se reabre solo con un adicional aceptado; la aprobación anterior queda (RF-8, CA-8.1, CA-8.2)', async () => {
    const reabrirChat = vi.spyOn(chat(), 'alReabrir');
    onTestFinished(() => reabrirChat.mockRestore());
    const o = await api.obraConDiseno(['Cocina']);
    const { vid } = await api.aprobarAmbiente(o, 'Cocina');
    expect(
      (await ctx.prisma.obra.findUniqueOrThrow({ where: { id: o.obra.id } }))
        .disenoCerradoEn,
    ).not.toBeNull();
    const enviado = await adicional(o, 'ENVIADO');
    esProblema(
      await api.post(
        `/obras/${o.obra.id}/diseno/ambientes/reabrir`,
        {
          ambiente: 'Cocina',
          presupuestoAdicionalId: enviado.id,
          motivo: 'Cambio de mesada',
        },
        arq,
      ),
      400,
      'VALIDACION',
    );
    const ok = await adicional(o);
    const r = await api.post(
      `/obras/${o.obra.id}/diseno/ambientes/reabrir`,
      {
        ambiente: 'Cocina',
        presupuestoAdicionalId: ok.id,
        motivo: 'Cambio de mesada',
      },
      arq,
    );
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ estado: 'ABIERTO', disenoCerrado: false });
    expect(await condicionDiseno(o.obra.id)).toMatchObject({ cumplida: false });
    expect(
      await ctx.prisma.aprobacionDiseno.count({ where: { versionId: vid } }),
    ).toBe(1);
    expect(
      await ctx.prisma.registroAuditoria.count({
        where: { accion: 'DISENO_AMBIENTE_REABIERTO', obraId: o.obra.id },
      }),
    ).toBe(1);
    await esperarA(async () =>
      ctx.dobles.notificador.de(o.dis.email, 'DISENO_REABIERTO').length &&
      ctx.dobles.notificador.de(o.usuario.email, 'DISENO_REABIERTO').length
        ? true
        : null,
    );
    // El aviso no lleva datos del adicional.
    expect(
      JSON.stringify(
        ctx.dobles.notificador.de(o.usuario.email, 'DISENO_REABIERTO'),
      ),
    ).not.toContain('mesada');
    await esperarA(async () =>
      ctx.publicados.some(
        (p) =>
          p.topic === 'diseno.reabierto' &&
          (p.payload as { obraId: string }).obraId === o.obra.id,
      )
        ? true
        : null,
    );

    // CA-7.2: el chat de diseño se reabre.
    await esperarA(async () =>
      reabrirChat.mock.calls.some(([id]) => id === o.obra.id) ? true : null,
    );

    // La v2 va directo al cliente y el ambiente se vuelve a aprobar.
    const v2 = await api.siguiente(o, 'Cocina');
    expect(v2.respuesta.body).toMatchObject({ estado: 'PUBLICADA', numero: 2 });
    await api.accion(v2.vid, 'lista-para-aprobar', o.dis);
    const a = await api.accion(v2.vid, 'aprobar', o.cliente, {
      confirmo: true,
    });
    expect(a.body.disenoCerrado).toBe(true);
    expect(
      await ctx.prisma.aprobacionDiseno.count({
        where: { ambiente: { obraId: o.obra.id } },
      }),
    ).toBe(2);
  });

  it('dos aprobaciones a la vez de los últimos ambientes cierran el diseño una sola vez (CA-6.3, R5)', async () => {
    const o = await api.obraConDiseno(['Cocina', 'Baño']);
    const listas = [];
    for (const ambiente of ['Cocina', 'Baño']) {
      const { vid } = await api.v1Publicada(o, ambiente);
      await api.accion(vid, 'lista-para-aprobar', o.dis);
      listas.push(vid);
    }
    const versiones = await Promise.all(
      listas.map(
        async (vid) =>
          (
            await ctx.prisma.versionDiseno.findUniqueOrThrow({
              where: { id: vid },
            })
          ).version,
      ),
    );
    const respuestas = await Promise.all(
      listas.map((vid, i) =>
        ctx
          .http()
          .post(`${API}/diseno/versiones/${vid}/aprobar`)
          .set(o.cliente.auth)
          .send({ version: versiones[i], confirmo: true }),
      ),
    );
    expect(respuestas.map((r) => r.status)).toEqual([200, 200]);
    // Solo la que aprobó último ve el diseño cerrado.
    expect(
      respuestas.filter((r) => r.body.disenoCerrado === true),
    ).toHaveLength(1);
    await esperarA(async () =>
      ctx.publicados.some(
        (p) =>
          p.topic === 'diseno.cerrado' &&
          (p.payload as { obraId: string }).obraId === o.obra.id,
      )
        ? true
        : null,
    );
    expect(
      ctx.publicados.filter(
        (p) =>
          p.topic === 'diseno.cerrado' &&
          (p.payload as { obraId: string }).obraId === o.obra.id,
      ),
    ).toHaveLength(1);
  });

  it('quitar el diseñador de una obra con versiones no se permite; cambiarlo, sí (H6)', async () => {
    const o = await api.obraConDiseno(['Cocina']);
    await api.v1PorLiberar(o);
    const quitar = await ctx
      .http()
      .patch(`${API}/obras/${o.obra.id}`)
      .set(arq.auth)
      .send({ disenadorId: null });
    esProblema(quitar, 409, 'TRANSICION_INVALIDA');
    const otro = await sesionComo(ctx, 'DISENADOR');
    const cambiar = await ctx
      .http()
      .patch(`${API}/obras/${o.obra.id}`)
      .set(arq.auth)
      .send({ disenadorId: otro.usuarioId });
    expect(cambiar.status, JSON.stringify(cambiar.body)).toBe(200);
    // El nuevo ve el diseño; el anterior, ya no.
    expect((await api.get(`/obras/${o.obra.id}/diseno`, otro)).status).toBe(
      200,
    );
    esProblema(
      await api.get(`/obras/${o.obra.id}/diseno`, o.dis),
      404,
      'NO_ENCONTRADO',
    );
  });
});
