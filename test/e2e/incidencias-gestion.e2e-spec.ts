// Spec 015, T005 · RF-3: gestión de la Arquitecta. Asignar a un contratista
// con tareas en la obra, a Administración o a sí misma, y reasignar dentro de
// En gestión con aviso (CA-3.1, H8); solo el responsable resuelve, con foto y
// comentario (CA-3.2, regla 1); la Arquitecta cierra o reabre con el mismo
// responsable (CA-3.3); transiciones no permitidas, versión vieja y cierres
// simultáneos dan 409; la gestión sigue con la obra cancelada y no con la
// obra cerrada (H9); comentarios por transición, visibles solo si la
// Arquitecta lo indica (H11); avisos sin autoaviso (H12).
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { crearUsuario } from './apoyo/datos.js';
import { apiIncidencias } from './apoyo/incidencias.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

describe('Gestionar una incidencia (RF-3)', () => {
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

  describe('asignar (CA-3.1)', () => {
    it('los candidatos son los contratistas con tareas en la obra, Administración y la Arquitecta; solo la Arquitecta los pide', async () => {
      const o = await api.obraEnCurso();
      const otro = await sesionComo(ctx, 'CONTRATISTA');
      const dis = await crearUsuario(ctx, { perfil: 'DISENADOR' });
      const r = await api.responsables(o.obra.id);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      const ids = (r.body as { usuarioId: string; perfil: string }[]).map(
        (c) => c.usuarioId,
      );
      expect(ids).toEqual(
        expect.arrayContaining([
          o.contratista.usuarioId,
          adm.usuarioId,
          arq.usuarioId,
        ]),
      );
      expect(ids).not.toContain(otro.usuarioId);
      expect(ids).not.toContain(dis.id);
      expect(ids).not.toContain(o.cliente.usuarioId);
      for (const s of [adm, o.contratista])
        esProblema(await api.responsables(o.obra.id, s), 403, 'SIN_PERMISO');
    });

    it('asignar al contratista de la obra: En gestión, evento, auditoría, outbox y aviso al responsable', async () => {
      const o = await api.obraEnCurso();
      const i = await api.incidencia(o.obra.id);
      const r = await api.asignar(i.id, o.contratista.usuarioId, arq, {
        comentario: 'Mirá la junta del caño',
      });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body).toMatchObject({
        estado: 'EN_GESTION',
        responsable: { id: o.contratista.usuarioId },
      });
      const ev = await ctx.prisma.eventoIncidencia.findFirstOrThrow({
        where: { incidenciaId: i.id, accion: 'ASIGNAR' },
      });
      expect(ev).toMatchObject({
        de: 'ABIERTA',
        a: 'EN_GESTION',
        responsableId: o.contratista.usuarioId,
        usuarioId: arq.usuarioId,
        comentario: 'Mirá la junta del caño',
        comentarioVisible: false,
      });
      expect(
        (await api.auditoria(i.id)).find(
          (a) => a.accion === 'INCIDENCIA_ASIGNADA',
        ),
      ).toMatchObject({
        usuarioId: arq.usuarioId,
        obraId: o.obra.id,
        ip: expect.any(String),
      });
      const m = await api.esperarAviso(
        o.contratista.email,
        'INCIDENCIA_ASIGNADA',
        i.id,
      );
      expect(m.datos).toMatchObject({ obraId: o.obra.id });
    });

    it('asignar a Administración y a sí misma; la Arquitecta no se avisa a sí misma (H12)', async () => {
      const o = await api.obraEnCurso();
      const a = await api.incidencia(o.obra.id);
      expect((await api.asignar(a.id, adm.usuarioId)).status).toBe(200);
      await api.esperarAviso(adm.email, 'INCIDENCIA_ASIGNADA', a.id);

      const propia = await api.incidencia(o.obra.id);
      const r = await api.asignar(propia.id, arq.usuarioId);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body.responsable?.id).toBe(arq.usuarioId);
      await api.entregado('incidencias.asignada', propia.id);
      expect(
        api.avisos(arq.email, 'INCIDENCIA_ASIGNADA', propia.id),
      ).toHaveLength(0);
    });

    it('un contratista sin tareas en la obra, el Diseñador o el cliente: 422 RESPONSABLE_INVALIDO', async () => {
      const o = await api.obraEnCurso();
      const i = await api.incidencia(o.obra.id);
      const otro = await sesionComo(ctx, 'CONTRATISTA');
      const dis = await crearUsuario(ctx, { perfil: 'DISENADOR' });
      for (const id of [otro.usuarioId, dis.id, o.cliente.usuarioId])
        esProblema(await api.asignar(i.id, id), 422, 'RESPONSABLE_INVALIDO');
      expect((await api.vista(i.id)).estado).toBe('ABIERTA');
    });

    it('reasignar dentro de En gestión avisa al nuevo y guarda el anterior en el outbox (H8)', async () => {
      const o = await api.obraEnCurso();
      const i = await api.enGestion(o.obra.id, o.contratista.usuarioId);
      const r = await api.asignar(i.id, adm.usuarioId);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body).toMatchObject({
        estado: 'EN_GESTION',
        responsable: { id: adm.usuarioId },
      });
      await api.esperarAviso(adm.email, 'INCIDENCIA_ASIGNADA', i.id);
      const ev = (await api.eventos('incidencias.asignada')).filter(
        (e) => e.incidenciaId === i.id,
      );
      expect(ev).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            responsableId: adm.usuarioId,
            anteriorId: o.contratista.usuarioId,
          }),
        ]),
      );
    });

    it('solo la Arquitecta asigna: el contratista y Administración reciben 403', async () => {
      const o = await api.obraEnCurso();
      const i = await api.incidencia(
        o.obra.id,
        { tareaId: o.tareaId },
        o.contratista,
      );
      esProblema(
        await api.asignar(i.id, o.contratista.usuarioId, o.contratista),
        403,
        'SIN_PERMISO',
      );
      const j = await api.enGestion(o.obra.id, adm.usuarioId);
      esProblema(
        await api.asignar(j.id, adm.usuarioId, adm),
        403,
        'SIN_PERMISO',
      );
    });
  });

  describe('resolver (CA-3.2)', () => {
    it('el responsable resuelve con foto y comentario: Resuelta, fotos de resolución, auditoría y aviso a la Arquitecta', async () => {
      const o = await api.obraEnCurso();
      const i = await api.enGestion(o.obra.id, o.contratista.usuarioId);
      const fotoIds = await api.fotos(o.obra.id, o.contratista, 2);
      const r = await api.resolver(i.id, o.contratista, {
        comentario: 'Cambié la junta',
        fotoIds,
      });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body.estado).toBe('RESUELTA');
      const fila = await ctx.prisma.incidencia.findUniqueOrThrow({
        where: { id: i.id },
        include: { fotos: true },
      });
      expect(fila.resueltaEn).not.toBeNull();
      expect(
        fila.fotos
          .filter((f) => f.momento === 'RESOLUCION')
          .map((f) => f.archivoId)
          .sort(),
      ).toEqual([...fotoIds].sort());
      const ev = await ctx.prisma.eventoIncidencia.findFirstOrThrow({
        where: { incidenciaId: i.id, accion: 'RESOLVER' },
      });
      expect(ev).toMatchObject({
        de: 'EN_GESTION',
        a: 'RESUELTA',
        comentario: 'Cambié la junta',
        comentarioVisible: false,
        usuarioId: o.contratista.usuarioId,
      });
      expect(
        (await api.auditoria(i.id)).find(
          (a) => a.accion === 'INCIDENCIA_RESUELTA',
        ),
      ).toMatchObject({ usuarioId: o.contratista.usuarioId });
      await api.esperarAviso(arq.email, 'INCIDENCIA_RESUELTA', i.id);
    });

    it('sin foto 422 FOTO_REQUERIDA; sin comentario 400; otra persona 403 o 404', async () => {
      const o = await api.obraEnCurso();
      const i = await api.enGestion(o.obra.id, adm.usuarioId);
      esProblema(
        await api.resolver(i.id, adm, { fotoIds: [] }),
        422,
        'FOTO_REQUERIDA',
      );
      esProblema(
        await api.resolver(i.id, adm, { comentario: null }),
        400,
        'VALIDACION',
      );
      // La Arquitecta ve la incidencia pero no es la responsable.
      esProblema(await api.resolver(i.id, arq), 403, 'SIN_PERMISO');
      // El contratista de la obra no la abrió ni la tiene asignada: no la ve.
      esProblema(
        await api.resolver(i.id, o.contratista, {
          fotoIds: await api.fotos(o.obra.id, o.contratista),
        }),
        404,
        'NO_ENCONTRADO',
      );
      expect((await api.vista(i.id)).estado).toBe('EN_GESTION');
    });

    it('la Arquitecta responsable resuelve su propia incidencia sin avisarse (H8, H12)', async () => {
      const o = await api.obraEnCurso();
      const i = await api.enGestion(o.obra.id, arq.usuarioId);
      expect((await api.resolver(i.id, arq)).status).toBe(200);
      await api.entregado('incidencias.resuelta', i.id);
      expect(api.avisos(arq.email, 'INCIDENCIA_RESUELTA', i.id)).toHaveLength(
        0,
      );
    });
  });

  describe('cerrar y reabrir (CA-3.3)', () => {
    it('cerrar desde Resuelta; reabrir desde Cerrada y desde Resuelta vuelve a En gestión con el mismo responsable y lo avisa', async () => {
      const o = await api.obraEnCurso();
      const i = await api.resuelta(o.obra.id, o.contratista, {
        tareaId: o.tareaId,
      });
      const c = await api.cerrar(i.id, arq, { comentario: 'Quedó bien' });
      expect(c.status, JSON.stringify(c.body)).toBe(200);
      expect(c.body.estado).toBe('CERRADA');
      expect(
        (await ctx.prisma.incidencia.findUniqueOrThrow({ where: { id: i.id } }))
          .cerradaEn,
      ).not.toBeNull();
      expect((await api.auditoria(i.id)).map((a) => a.accion)).toContain(
        'INCIDENCIA_CERRADA',
      );

      const r = await api.reabrir(i.id, arq, { motivo: 'Volvió a gotear' });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body).toMatchObject({
        estado: 'EN_GESTION',
        responsable: { id: o.contratista.usuarioId },
      });
      const m = await api.esperarAviso(
        o.contratista.email,
        'INCIDENCIA_REABIERTA',
        i.id,
      );
      expect(m.datos.motivo).toBe('Volvió a gotear');
      expect((await api.auditoria(i.id)).map((a) => a.accion)).toContain(
        'INCIDENCIA_REABIERTA',
      );

      // Desde Resuelta también.
      expect((await api.resolver(i.id, o.contratista)).status).toBe(200);
      const r2 = await api.reabrir(i.id);
      expect(r2.status, JSON.stringify(r2.body)).toBe(200);
      expect(r2.body.estado).toBe('EN_GESTION');

      const d = await api.vista(i.id);
      expect(d.historial?.map((h) => h.accion)).toEqual([
        'ABRIR',
        'ASIGNAR',
        'RESOLVER',
        'CERRAR',
        'REABRIR',
        'RESOLVER',
        'REABRIR',
      ]);
    });

    it('transiciones no permitidas: 409 TRANSICION_INVALIDA', async () => {
      const o = await api.obraEnCurso();
      const abierta = await api.incidencia(o.obra.id);
      esProblema(await api.cerrar(abierta.id), 409, 'TRANSICION_INVALIDA');
      esProblema(await api.reabrir(abierta.id), 409, 'TRANSICION_INVALIDA');

      // La Arquitecta responsable: sube fotos en cualquier estado.
      const resuelta = await api.resuelta(o.obra.id, arq);
      esProblema(
        await api.asignar(resuelta.id, arq.usuarioId),
        409,
        'TRANSICION_INVALIDA',
      );
      esProblema(
        await api.resolver(resuelta.id, arq),
        409,
        'TRANSICION_INVALIDA',
      );
      expect((await api.cerrar(resuelta.id)).status).toBe(200);
      esProblema(
        await api.resolver(resuelta.id, arq),
        409,
        'TRANSICION_INVALIDA',
      );
      esProblema(await api.cerrar(resuelta.id), 409, 'TRANSICION_INVALIDA');
    });

    it('solo la Arquitecta cierra y reabre', async () => {
      const o = await api.obraEnCurso();
      const i = await api.resuelta(o.obra.id, adm);
      esProblema(await api.cerrar(i.id, adm), 403, 'SIN_PERMISO');
      esProblema(await api.reabrir(i.id, adm), 403, 'SIN_PERMISO');
    });

    it('versión vieja 409 INCIDENCIA_MODIFICADA; dos cierres a la vez: uno solo', async () => {
      const o = await api.obraEnCurso();
      const i = await api.resuelta(o.obra.id, adm);
      const v = await api.version(i.id);
      esProblema(
        await api.cerrar(i.id, arq, { version: v - 1 }),
        409,
        'INCIDENCIA_MODIFICADA',
      );
      const rs = await Promise.all([
        api.cerrar(i.id, arq, { version: v }),
        api.cerrar(i.id, arq, { version: v }),
      ]);
      expect(rs.map((r) => r.status).sort((a, b) => a - b)).toEqual([200, 409]);
      expect(
        await ctx.prisma.eventoIncidencia.count({
          where: { incidenciaId: i.id, accion: 'CERRAR' },
        }),
      ).toBe(1);
    });

    it('cerrar un reclamo del cliente avisa al titular con el comentario visible; una interna no avisa (H11, H12)', async () => {
      const o = await api.obraEnCurso();
      const r = await api.reclamo(o.obra.id, o.cliente);
      expect((await api.asignar(r.id, adm.usuarioId)).status).toBe(200);
      expect((await api.resolver(r.id, adm)).status).toBe(200);
      const c = await api.cerrar(r.id, arq, {
        comentario: 'Se repasó la pintura',
        comentarioVisible: true,
      });
      expect(c.status, JSON.stringify(c.body)).toBe(200);
      const m = await api.esperarAviso(
        o.cliente.email,
        'RECLAMO_CERRADO',
        r.id,
      );
      expect(m.datos.comentario).toBe('Se repasó la pintura');

      const interna = await api.resuelta(o.obra.id, adm);
      expect((await api.cerrar(interna.id)).status).toBe(200);
      await api.entregado('incidencias.cerrada', interna.id);
      expect(
        api.avisos(o.cliente.email, 'RECLAMO_CERRADO', interna.id),
      ).toHaveLength(0);
    });
  });

  describe('estado de la obra (H9)', () => {
    it('con la obra cancelada se sigue gestionando; con la obra cerrada, 409', async () => {
      const o = await api.obraEnCurso();
      const i = await api.incidencia(o.obra.id);
      await api.forzarEstado(o.obra.id, 'CANCELADA');
      expect((await api.asignar(i.id, adm.usuarioId)).status).toBe(200);
      expect((await api.resolver(i.id, adm)).status).toBe(200);
      expect((await api.cerrar(i.id)).status).toBe(200);
      expect((await api.reabrir(i.id)).status).toBe(200);
      expect((await api.editar(i.id, { criticidad: 'ALTA' })).status).toBe(200);

      await api.forzarEstado(o.obra.id, 'CERRADA');
      esProblema(
        await api.editar(i.id, { criticidad: 'BAJA' }),
        409,
        'TRANSICION_INVALIDA',
      );
      esProblema(
        await api.asignar(i.id, arq.usuarioId),
        409,
        'TRANSICION_INVALIDA',
      );
    });
  });

  it('un PATCH sin cambios reales no sube la versión ni deja un evento EDITAR (T016 R7)', async () => {
    const o = await api.obraEnCurso();
    const i = await api.incidencia(o.obra.id, { criticidad: 'MEDIA' });
    const v = await api.version(i.id);
    const r = await api.editar(i.id, {
      criticidad: 'MEDIA',
      visibleCliente: false,
      contactoExternoIds: [],
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.version).toBe(v);
    expect(await api.version(i.id)).toBe(v);
    expect(
      await ctx.prisma.eventoIncidencia.count({
        where: { incidenciaId: i.id, accion: 'EDITAR' },
      }),
    ).toBe(0);
    expect(
      (await api.auditoria(i.id)).filter(
        (a) => a.accion === 'INCIDENCIA_EDITADA',
      ),
    ).toHaveLength(0);
  });
});
