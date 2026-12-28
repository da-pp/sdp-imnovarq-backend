// Spec 009, T008: recepción de la entrega (RF-4) y cancelación (H5).
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { apiMateriales } from './apoyo/materiales.js';
import { crearContacto } from './apoyo/presupuestos.js';
import { iniciarSesion, type Sesion, sesionComo } from './apoyo/sesion.js';

describe('Recepción de materiales (RF-4)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let api: ReturnType<typeof apiMateriales>;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    api = apiMateriales(ctx, arq, await sesionComo(ctx, 'ADMINISTRACION'));
  });
  afterAll(() => ctx?.cerrar());

  const enCurso = (obraId: string) =>
    ctx.prisma.obra.update({
      where: { id: obraId },
      data: { estado: 'EN_CURSO' },
    });
  const estados = async (ids: string[]) =>
    (
      await ctx.prisma.pedidoMaterialTarea.findMany({
        where: { id: { in: ids } },
        orderBy: { material: 'asc' },
      })
    ).map((p) => [p.material, p.estado]);

  it('Recibido exige una foto; con foto los pedidos quedan Entregado y la tarea puede iniciar (CA-4.1, CA-4.2)', async () => {
    const o = await api.obraConCompra();
    await enCurso(o.obra.id);
    esProblema(
      await api.accion(o.tareaId, 'iniciar', o.contratista),
      409,
      'MATERIALES_NO_ENTREGADOS',
    );
    esProblema(
      await api.recibir(o.entregaId, o.contratista, {
        resultado: 'RECIBIDO',
        fotoIds: [],
      }),
      422,
      'FOTO_REQUERIDA',
    );
    const foto = await api.subirFotoEntrega(o.entregaId, o.contratista);
    const r = await api.recibir(o.entregaId, o.contratista, {
      resultado: 'RECIBIDO',
      fotoIds: [foto],
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ estado: 'RECIBIDO', fotos: [foto] });
    expect(await estados(o.pedidoIds)).toEqual([
      ['Látex', 'ENTREGADO'],
      ['Rodillos', 'ENTREGADO'],
    ]);
    const i = await api.accion(o.tareaId, 'iniciar', o.contratista);
    expect(i.status, JSON.stringify(i.body)).toBe(200);
    esProblema(
      await api.recibir(o.entregaId, o.contratista, {
        resultado: 'RECIBIDO',
        fotoIds: [foto],
      }),
      409,
      'TRANSICION_INVALIDA',
    );
  });

  it('la foto se guarda sin EXIF ni ubicación (CA-4.1)', async () => {
    const o = await api.obraConCompra();
    const conGps = await sharp({
      create: { width: 16, height: 16, channels: 3, background: '#808080' },
    })
      .withExif({ IFD0: { Make: 'Telefono', Model: 'X' } })
      .jpeg()
      .toBuffer();
    expect((await sharp(conGps).metadata()).exif).toBeDefined();
    const foto = await api.subirFotoEntrega(o.entregaId, o.contratista, conGps);
    const d = await ctx
      .http()
      .get(`/api/v1/materiales/entregas/${o.entregaId}/fotos/${foto}`)
      .set(arq.auth)
      .buffer(true)
      .parse((res, cb) => {
        const partes: Buffer[] = [];
        res.on('data', (c: Buffer) => partes.push(c));
        res.on('end', () => cb(null, Buffer.concat(partes)));
      });
    expect(d.status).toBe(200);
    expect((await sharp(d.body as Buffer).metadata()).exif).toBeUndefined();
  });

  it('con faltantes: lo completo queda Entregado, lo que falta va a una reposición y la tarea sigue frenada (CA-4.3, H4)', async () => {
    const o = await api.obraConCompra();
    await enCurso(o.obra.id);
    const foto = await api.subirFotoEntrega(o.entregaId, o.contratista);
    esProblema(
      await api.recibir(o.entregaId, o.contratista, {
        resultado: 'CON_FALTANTES',
        fotoIds: [foto],
        faltantes: [],
      }),
      400,
      'VALIDACION',
    );
    const r = await api.recibir(o.entregaId, o.contratista, {
      resultado: 'CON_FALTANTES',
      fotoIds: [foto],
      faltantes: [
        {
          pedidoId: o.pedidoIds[1],
          detalle: 'Llegaron 2 de 4',
          devolver: true,
        },
      ],
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.estado).toBe('CON_FALTANTES');
    expect(await estados(o.pedidoIds)).toEqual([
      ['Látex', 'ENTREGADO'],
      ['Rodillos', 'COMPRADO'],
    ]);
    const repo = await ctx.prisma.entregaMaterial.findFirstOrThrow({
      where: { origenEntregaId: o.entregaId },
      include: { pedidos: true },
    });
    expect(repo).toMatchObject({
      tipo: 'REPOSICION',
      estado: 'EN_TRANSITO',
      fecha: null,
    });
    expect(repo.pedidos.map((l) => l.pedidoId)).toEqual([o.pedidoIds[1]]);
    const linea = await ctx.prisma.entregaMaterialPedido.findUniqueOrThrow({
      where: {
        entregaId_pedidoId: {
          entregaId: o.entregaId,
          pedidoId: o.pedidoIds[1],
        },
      },
    });
    expect(linea).toMatchObject({
      faltante: 'Llegaron 2 de 4',
      devolver: true,
    });
    esProblema(
      await api.accion(o.tareaId, 'iniciar', o.contratista),
      409,
      'MATERIALES_NO_ENTREGADOS',
    );
    await esperarA(
      async () =>
        ctx.dobles.notificador.de(arq.email, 'ENTREGA_CON_FALTANTES').length >
        0,
    );
    const p = await api.get('/materiales/pendientes');
    const deLaObra = p.body.find(
      (x: { obraId: string }) => x.obraId === o.obra.id,
    );
    expect(deLaObra.reposiciones.map((x: { id: string }) => x.id)).toEqual([
      repo.id,
    ]);

    // La Arquitecta programa la reposición; al recibirla, la tarea puede iniciar.
    const prog = await api.patch(
      `/materiales/entregas/${repo.id}/programacion`,
      {
        version: repo.version,
        ...api.entrega(o.contratista.usuarioId, { fecha: '2027-01-06' }),
      },
    );
    expect(prog.status, JSON.stringify(prog.body)).toBe(200);
    expect(prog.body).toMatchObject({
      fecha: '2027-01-06',
      estado: 'EN_TRANSITO',
    });
    const foto2 = await api.subirFotoEntrega(repo.id, o.contratista);
    const r2 = await api.recibir(repo.id, o.contratista, {
      resultado: 'RECIBIDO',
      fotoIds: [foto2],
    });
    expect(r2.status, JSON.stringify(r2.body)).toBe(200);
    expect((await api.accion(o.tareaId, 'iniciar', o.contratista)).status).toBe(
      200,
    );
  });

  it('"Puede iniciar igual": solo con motivo, queda auditado y habilita el inicio (CA-4.4)', async () => {
    const o = await api.obraConCompra();
    await enCurso(o.obra.id);
    const foto = await api.subirFotoEntrega(o.entregaId, o.contratista);
    await api.recibir(o.entregaId, o.contratista, {
      resultado: 'CON_FALTANTES',
      fotoIds: [foto],
      faltantes: [{ pedidoId: o.pedidoIds[0], detalle: 'Faltó una lata' }],
    });
    esProblema(
      await api.post(
        `/materiales/entregas/${o.entregaId}/puede-iniciar-igual`,
        { tareaId: o.tareaId },
      ),
      400,
      'VALIDACION',
    );
    esProblema(
      await api.post(
        `/materiales/entregas/${o.entregaId}/puede-iniciar-igual`,
        { tareaId: o.tareaId, motivo: 'Alcanza para empezar' },
        o.contratista,
      ),
      403,
      'SIN_PERMISO',
    );
    const h = await api.post(
      `/materiales/entregas/${o.entregaId}/puede-iniciar-igual`,
      {
        tareaId: o.tareaId,
        motivo: 'Alcanza para empezar',
      },
    );
    expect(h.status, JSON.stringify(h.body)).toBe(200);
    expect(
      await ctx.prisma.registroAuditoria.count({
        where: {
          accion: 'MATERIALES_INICIO_HABILITADO',
          entidadId: o.entregaId,
        },
      }),
    ).toBe(1);
    expect((await api.accion(o.tareaId, 'iniciar', o.contratista)).status).toBe(
      200,
    );
  });

  it('un pedido rechazado no cuenta para iniciar (CA-4.5)', async () => {
    const o = await api.obraConPedidos();
    await enCurso(o.obra.id);
    await api.aprobar(o.pedidoIds[0]);
    const v = await api.versionPedido(o.pedidoIds[1]);
    await api.post(`/materiales/pedidos/${o.pedidoIds[1]}/rechazar`, {
      version: v,
      motivo: 'No hace falta',
    });
    const c = await api.registrarCompra(o.obra.id, {
      pedidoIds: [o.pedidoIds[0]],
      proveedor: 'X',
      monto: '10.00',
      moneda: 'ARS',
      paga: 'ESTUDIO',
      entrega: api.entrega(o.contratista.usuarioId),
    });
    const foto = await api.subirFotoEntrega(c.body.entrega.id, o.contratista);
    await api.recibir(c.body.entrega.id, o.contratista, {
      resultado: 'RECIBIDO',
      fotoIds: [foto],
    });
    expect((await api.accion(o.tareaId, 'iniciar', o.contratista)).status).toBe(
      200,
    );
  });

  it('la Arquitecta recibe en nombre de cualquiera; otro contratista no ve la entrega (CA-4.1)', async () => {
    const o = await api.obraConCompra();
    const ajeno = await sesionComo(ctx, 'CONTRATISTA');
    esProblema(
      await api.recibir(o.entregaId, ajeno, {
        resultado: 'RECIBIDO',
        fotoIds: [],
      }),
      404,
      'NO_ENCONTRADO',
    );
    esProblema(
      await api.get(`/materiales/entregas/${o.entregaId}`, ajeno),
      404,
      'NO_ENCONTRADO',
    );
    const foto = await api.subirFotoEntrega(o.entregaId, arq);
    const r = await api.recibir(o.entregaId, arq, {
      resultado: 'RECIBIDO',
      fotoIds: [foto],
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(
      (
        await ctx.prisma.entregaMaterial.findUniqueOrThrow({
          where: { id: o.entregaId },
        })
      ).recibidaPor,
    ).toBe(arq.usuarioId);
    const mias = await api.get('/mis-entregas', o.contratista);
    expect(mias.body.map((e: { id: string }) => e.id)).toContain(o.entregaId);
    expect(JSON.stringify(mias.body)).not.toMatch(
      /monto|moneda|paga|proveedor/i,
    );
  });

  it('cancelar una entrega en tránsito exige motivo; después no se recibe (H5)', async () => {
    const o = await api.obraConCompra();
    const v = await api.versionEntrega(o.entregaId);
    esProblema(
      await api.post(`/materiales/entregas/${o.entregaId}/cancelar`, {
        version: v,
      }),
      400,
      'VALIDACION',
    );
    const c = await api.post(`/materiales/entregas/${o.entregaId}/cancelar`, {
      version: v,
      motivo: 'El proveedor no tiene stock',
    });
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    expect(c.body).toMatchObject({
      estado: 'CANCELADA',
      motivoCancelacion: 'El proveedor no tiene stock',
    });
    expect(await estados(o.pedidoIds)).toEqual([
      ['Látex', 'COMPRADO'],
      ['Rodillos', 'COMPRADO'],
    ]);
    esProblema(
      await api.recibir(o.entregaId, arq, {
        resultado: 'RECIBIDO',
        fotoIds: [],
      }),
      409,
      'TRANSICION_INVALIDA',
    );
  });

  it('lo cancelado pasa a una reposición sin fecha: la tarea no queda frenada (H5, T026)', async () => {
    const o = await api.obraConCompra();
    await enCurso(o.obra.id);
    await api.post(`/materiales/entregas/${o.entregaId}/cancelar`, {
      version: await api.versionEntrega(o.entregaId),
      motivo: 'El proveedor no tiene stock',
    });
    const repo = await ctx.prisma.entregaMaterial.findFirstOrThrow({
      where: { origenEntregaId: o.entregaId },
      include: { pedidos: true },
    });
    expect(repo).toMatchObject({
      tipo: 'REPOSICION',
      estado: 'EN_TRANSITO',
      fecha: null,
    });
    expect(repo.pedidos.map((l) => l.pedidoId).sort()).toEqual(
      [...o.pedidoIds].sort(),
    );
    const p = await api.get('/materiales/pendientes');
    const deLaObra = p.body.find(
      (x: { obraId: string }) => x.obraId === o.obra.id,
    );
    expect(deLaObra.reposiciones.map((x: { id: string }) => x.id)).toEqual([
      repo.id,
    ]);

    const prog = await api.patch(
      `/materiales/entregas/${repo.id}/programacion`,
      {
        version: repo.version,
        ...api.entrega(o.contratista.usuarioId, { fecha: '2027-01-08' }),
      },
    );
    expect(prog.status, JSON.stringify(prog.body)).toBe(200);
    const foto = await api.subirFotoEntrega(repo.id, o.contratista);
    const r = await api.recibir(repo.id, o.contratista, {
      resultado: 'RECIBIDO',
      fotoIds: [foto],
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect((await api.accion(o.tareaId, 'iniciar', o.contratista)).status).toBe(
      200,
    );
  });

  it('el contratista de la tarea recibe aunque la entrega la reciba otro (CA-4.1, T027)', async () => {
    const o = await api.obraConCompra({
      entrega: {
        fecha: '2027-01-04',
        desde: '09:00',
        hasta: '12:00',
        recibe: 'ARQUITECTA',
      },
    });
    const foto = await api.subirFotoEntrega(o.entregaId, o.contratista);
    const r = await api.recibir(o.entregaId, o.contratista, {
      resultado: 'RECIBIDO',
      fotoIds: [foto],
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
  });

  it('el contacto Completo recibe cuando recibe el cliente (CA-4.1, H15, T027)', async () => {
    const o = await api.obraConCompra({
      entrega: {
        fecha: '2027-01-04',
        desde: '09:00',
        hasta: '12:00',
        recibe: 'CLIENTE',
      },
    });
    const contacto = await iniciarSesion(
      ctx,
      (await crearContacto(ctx, o.obra.clienteId, 'COMPLETO')).email,
    );
    const foto = await api.subirFotoEntrega(o.entregaId, contacto);
    const r = await api.recibir(o.entregaId, contacto, {
      resultado: 'RECIBIDO',
      fotoIds: [foto],
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.estado).toBe('RECIBIDO');
  });
});
