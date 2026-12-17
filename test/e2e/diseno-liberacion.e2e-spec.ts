// Spec 008, T007: la Arquitecta libera o devuelve la v1 (RF-2).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { apiDiseno } from './apoyo/diseno.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

describe('Liberación de la v1 (RF-2)', () => {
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

  it('no se libera con el checklist del ambiente incompleto: lista lo que falta (CA-2.2)', async () => {
    const o = await api.obraConDiseno(['Cocina', 'Baño'], {
      checklistPendiente: ['Cocina'],
    });
    const { vid } = await api.v1PorLiberar(o, 'Cocina');
    const r = await api.accion(vid, 'liberar', arq);
    esProblema(r, 409, 'CHECKLIST_INCOMPLETO');
    expect(r.body.faltantes).toEqual([
      { itemId: expect.any(String), concepto: 'Mesada de Cocina' },
    ]);
    // El Baño no traba a la Cocina: se completa el ítem y se libera.
    await ctx.prisma.itemChecklist.updateMany({
      where: { obraId: o.obra.id, ambiente: 'Cocina' },
      data: { estado: 'COMPLETO' },
    });
    const ok = await api.accion(vid, 'liberar', arq);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body).toMatchObject({ estado: 'PUBLICADA', numero: 1 });
    const v = await ctx.prisma.versionDiseno.findUniqueOrThrow({
      where: { id: vid },
    });
    expect(v.liberadaPor).toBe(arq.usuarioId);
    expect(v.publicadaEn).not.toBeNull();
    expect(
      await ctx.prisma.registroAuditoria.count({
        where: { accion: 'DISENO_V1_LIBERADA', entidadId: vid },
      }),
    ).toBe(1);
  });

  it('solo la Arquitecta libera o devuelve (CA-2.1)', async () => {
    const o = await api.obraConDiseno(['Cocina']);
    const { vid } = await api.v1PorLiberar(o);
    esProblema(await api.accion(vid, 'liberar', o.dis), 403, 'SIN_PERMISO');
    esProblema(
      await api.accion(vid, 'devolver', o.dis, {
        comentario: 'Me la devuelvo',
      }),
      403,
      'SIN_PERMISO',
    );
    // El cliente no la ve todavía: para él no existe.
    esProblema(
      await api.accion(vid, 'liberar', o.cliente),
      404,
      'NO_ENCONTRADO',
    );
  });

  it('devolver deja la v1 en borrador con el comentario, que el cliente nunca ve (CA-2.1)', async () => {
    const o = await api.obraConDiseno(['Cocina']);
    const { vid } = await api.v1PorLiberar(o);
    esProblema(
      await api.accion(vid, 'devolver', arq, { comentario: '' }),
      400,
      'VALIDACION',
    );
    const d = await api.accion(vid, 'devolver', arq, {
      comentario: 'Faltan las cotas de la mesada',
    });
    expect(d.status, JSON.stringify(d.body)).toBe(200);
    expect(d.body).toMatchObject({
      estado: 'BORRADOR',
      numero: 1,
      devolucion: { comentario: 'Faltan las cotas de la mesada' },
    });
    await esperarA(async () =>
      ctx.dobles.notificador.de(o.dis.email, 'DISENO_DEVUELTO').length
        ? true
        : null,
    );
    expect(
      ctx.dobles.notificador.ultimo(o.dis.email, 'DISENO_DEVUELTO').datos
        .comentario,
    ).toBe('Faltan las cotas de la mesada');
    expect(
      await ctx.prisma.registroAuditoria.count({
        where: { accion: 'DISENO_V1_DEVUELTA', entidadId: vid },
      }),
    ).toBe(1);

    // El Diseñador corrige y vuelve a publicar: sigue siendo la v1.
    await api.subirAVersion(vid, o.dis, undefined, {
      nombre: 'planta-con-cotas.png',
      tipo: 'image/png',
    });
    const p = await api.accion(vid, 'publicar', o.dis);
    expect(p.body).toMatchObject({ estado: 'POR_LIBERAR', numero: 1 });
    expect((await api.accion(vid, 'liberar', arq)).status).toBe(200);

    // Ya publicada, el cliente la ve sin la devolución.
    const c = await api.get(`/diseno/versiones/${vid}`, o.cliente);
    expect(c.status).toBe(200);
    expect(c.body).not.toHaveProperty('devolucion');
    expect(JSON.stringify(c.body)).not.toContain('cotas de la mesada');
    // Ningún aviso al cliente habla de la devolución.
    expect(
      JSON.stringify(ctx.dobles.notificador.de(o.usuario.email)),
    ).not.toContain('cotas de la mesada');
  });

  it('con otra sesión que ya cambió la versión, 409 DISENO_MODIFICADO', async () => {
    const o = await api.obraConDiseno(['Cocina']);
    const { vid } = await api.v1PorLiberar(o);
    const vieja = (
      await ctx.prisma.versionDiseno.findUniqueOrThrow({ where: { id: vid } })
    ).version;
    expect(
      (await api.accion(vid, 'devolver', arq, { comentario: 'Revisá' })).status,
    ).toBe(200);
    esProblema(
      await api.post(
        `/diseno/versiones/${vid}/liberar`,
        { version: vieja },
        arq,
      ),
      409,
      'DISENO_MODIFICADO',
    );
  });
});
