// Spec 015, T004 · RF-2: avisos por criticidad. Crítica y Alta mandan email a
// la Arquitecta en el momento, también de madrugada (CA-2.1, CA-2.2, regla 6);
// la Crítica con la obra En curso lleva el enlace para suspender en un paso
// (H13). Media y Baja no mandan email: quedan en la bandeja de pendientes y en
// el contador del tablero (CA-2.3, H14). Quien hizo la acción no recibe su
// propio aviso (H12).
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
} from './apoyo/app-de-prueba.js';
import { apiIncidencias } from './apoyo/incidencias.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

describe('Avisos por criticidad (RF-2)', () => {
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

  it('Crítica de un contratista a las 3 de la mañana: email inmediato a la Arquitecta con el enlace para suspender (CA-2.1)', async () => {
    const o = await api.obraEnCurso();
    const fotoIds = await api.fotos(o.obra.id, o.contratista);
    const volver = api.relojALas3();
    let id = '';
    try {
      const i = await api.incidencia(
        o.obra.id,
        {
          criticidad: 'CRITICA',
          tareaId: o.tareaId,
          fotoIds,
          descripcion: 'Se cayó parte del cielorraso',
        },
        o.contratista,
      );
      id = i.id;
      const m = await api.esperarAviso(arq.email, 'INCIDENCIA_CRITICA', id);
      expect(m.datos).toMatchObject({
        incidenciaId: id,
        obraId: o.obra.id,
        tipo: 'PROBLEMA_TECNICO',
        suspender: true,
      });
      expect(String(m.datos.descripcion)).toContain('cielorraso');
    } finally {
      volver();
    }
    expect(api.avisos(arq.email, 'INCIDENCIA_CRITICA', id)).toHaveLength(1);
    // Quien la abrió no recibe aviso.
    expect(
      api.avisos(o.contratista.email, 'INCIDENCIA_CRITICA', id),
    ).toHaveLength(0);
    // El detalle de la Arquitecta ofrece suspender la obra (crítica y obra en curso).
    const d = await api.vista(id);
    expect(d.puedo?.suspenderObra).toBe(true);
  });

  it('con la obra suspendida, la Crítica avisa sin el enlace para suspender', async () => {
    const o = await api.obraEnCurso();
    const fotoIds = await api.fotos(o.obra.id, o.contratista);
    await api.forzarEstado(o.obra.id, 'SUSPENDIDA');
    const i = await api.incidencia(
      o.obra.id,
      { criticidad: 'CRITICA', tareaId: o.tareaId, fotoIds },
      o.contratista,
    );
    const m = await api.esperarAviso(arq.email, 'INCIDENCIA_CRITICA', i.id);
    expect(m.datos.suspender).not.toBe(true);
    expect((await api.vista(i.id)).puedo?.suspenderObra).toBe(false);
  });

  it('Alta: un email a la Arquitecta (CA-2.2)', async () => {
    const o = await api.obraEnCurso();
    const i = await api.incidencia(
      o.obra.id,
      { criticidad: 'ALTA', tipo: 'SEGURIDAD_VECINOS', tareaId: o.tareaId },
      o.contratista,
    );
    const m = await api.esperarAviso(arq.email, 'INCIDENCIA_ALTA', i.id);
    expect(m.datos).toMatchObject({
      incidenciaId: i.id,
      obraId: o.obra.id,
      tipo: 'SEGURIDAD_VECINOS',
    });
    await api.entregado('incidencias.abierta', i.id);
    expect(api.avisos(arq.email, 'INCIDENCIA_ALTA', i.id)).toHaveLength(1);
    expect(api.avisos(arq.email, 'INCIDENCIA_CRITICA', i.id)).toHaveLength(0);
  });

  it('la Arquitecta que abre su propia Alta o Crítica no recibe aviso (H12)', async () => {
    const o = await api.obraEnCurso();
    for (const criticidad of ['ALTA', 'CRITICA'] as const) {
      const i = await api.incidencia(o.obra.id, { criticidad });
      await api.entregado('incidencias.abierta', i.id);
      expect(api.avisos(arq.email, 'INCIDENCIA_ALTA', i.id)).toHaveLength(0);
      expect(api.avisos(arq.email, 'INCIDENCIA_CRITICA', i.id)).toHaveLength(0);
    }
  });

  it('Media, Baja y el reclamo del cliente no mandan email y aparecen en la bandeja de la Arquitecta (CA-2.3, H14)', async () => {
    const o = await api.obraEnCurso();
    const media = await api.incidencia(
      o.obra.id,
      { criticidad: 'MEDIA', tareaId: o.tareaId },
      o.contratista,
    );
    const baja = await api.incidencia(
      o.obra.id,
      { criticidad: 'BAJA', tareaId: o.tareaId },
      o.contratista,
    );
    const reclamo = await api.reclamo(o.obra.id, o.cliente);
    for (const id of [media.id, baja.id, reclamo.id]) {
      await api.entregado('incidencias.abierta', id);
      expect(api.avisos(arq.email, 'INCIDENCIA_ALTA', id)).toHaveLength(0);
      expect(api.avisos(arq.email, 'INCIDENCIA_CRITICA', id)).toHaveLength(0);
    }
    const b = await api.pendientes(o.obra.id);
    expect(b.incidencias.map((i) => i.id).sort()).toEqual(
      [media.id, baja.id, reclamo.id].sort(),
    );
    expect(b.enGestion ?? []).toEqual([]);
  });

  it('la bandeja de la Arquitecta separa Abierta y Resuelta de En gestión; la del responsable trae solo sus En gestión (CA-2.3, H14)', async () => {
    const o = await api.obraEnCurso();
    const abierta = await api.incidencia(o.obra.id);
    const delContratista = await api.enGestion(
      o.obra.id,
      o.contratista.usuarioId,
    );
    const deAdm = await api.enGestion(o.obra.id, adm.usuarioId);
    const resuelta = await api.resuelta(o.obra.id, adm);
    // Abierta por el contratista y sin asignar: no está en su bandeja.
    const propia = await api.incidencia(
      o.obra.id,
      { tareaId: o.tareaId },
      o.contratista,
    );

    const b = await api.pendientes(o.obra.id);
    expect(b.incidencias.map((i) => i.id).sort()).toEqual(
      [abierta.id, resuelta.id, propia.id].sort(),
    );
    expect(b.enGestion?.map((i) => i.id).sort()).toEqual(
      [delContratista.id, deAdm.id].sort(),
    );

    const c = await api.pendientes(o.obra.id, o.contratista);
    expect(c.incidencias.map((i) => i.id)).toEqual([delContratista.id]);
    const a = await api.pendientes(o.obra.id, adm);
    expect(a.incidencias.map((i) => i.id)).toEqual([deAdm.id]);
  });

  it('el tablero de la Arquitecta cuenta las incidencias no cerradas (CA-2.3, 005 CA-8.4)', async () => {
    const contador = async () => {
      const r = await api.get('/dashboard', arq);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return r.body.incidenciasAbiertas as number;
    };
    const o = await api.obraEnCurso();
    const antes = await contador();
    expect(typeof antes).toBe('number');
    const i = await api.resuelta(o.obra.id, adm);
    await api.incidencia(o.obra.id);
    expect(await contador()).toBe(antes + 2);
    expect((await api.cerrar(i.id)).status).toBe(200);
    expect(await contador()).toBe(antes + 1);
  });
});

describe('Destinatarios de los avisos (T016 R2 y R3)', () => {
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

  /** Espera a que el outbox entregue `n` mensajes del tópico sobre la incidencia. */
  const entregados = (topic: string, incidenciaId: string, n: number) =>
    esperarA(
      async () =>
        ctx.publicados.filter(
          (m) =>
            m.topic === topic &&
            (m.payload as { incidenciaId?: string }).incidenciaId ===
              incidenciaId,
        ).length >= n,
      { timeoutMs: 10_000 },
    ).then(() => new Promise((ok) => setTimeout(ok, 300)));

  it('el contratista responsable que resuelve su propio bloqueo no recibe TAREA_DESBLOQUEADA (R2)', async () => {
    const o = await api.obraEnCurso();
    const i = await api.bloqueo(o.obra.id, o.tareaId, o.contratista);
    expect((await api.asignar(i.id, o.contratista.usuarioId)).status).toBe(200);
    const r = await api.resolver(i.id, o.contratista);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect((await api.tarea(o.tareaId)).estado).toBe('EN_CURSO');
    await api.entregado('tareas.desbloqueada', i.id);
    expect(
      ctx.dobles.notificador
        .de(o.contratista.email, 'TAREA_DESBLOQUEADA')
        .filter((m) => m.datos.tareaId === o.tareaId),
    ).toHaveLength(0);
  });

  it('dos reasignaciones seguidas: cada asignado recibe su aviso (R3)', async () => {
    const o = await api.obraEnCurso();
    const i = await api.incidencia(o.obra.id);
    expect((await api.asignar(i.id, o.contratista.usuarioId)).status).toBe(200);
    expect((await api.asignar(i.id, adm.usuarioId)).status).toBe(200);
    await entregados('incidencias.asignada', i.id, 2);
    expect(
      api.avisos(o.contratista.email, 'INCIDENCIA_ASIGNADA', i.id),
    ).toHaveLength(1);
    expect(api.avisos(adm.email, 'INCIDENCIA_ASIGNADA', i.id)).toHaveLength(1);
  });

  it('reabrir y reasignar enseguida: el aviso de reapertura va a quien era responsable al reabrir (R3)', async () => {
    const o = await api.obraEnCurso();
    const i = await api.resuelta(o.obra.id, o.contratista);
    expect((await api.reabrir(i.id)).status).toBe(200);
    expect((await api.asignar(i.id, adm.usuarioId)).status).toBe(200);
    await entregados('incidencias.reabierta', i.id, 1);
    await entregados('incidencias.asignada', i.id, 2);
    expect(
      api.avisos(o.contratista.email, 'INCIDENCIA_REABIERTA', i.id),
    ).toHaveLength(1);
    expect(api.avisos(adm.email, 'INCIDENCIA_REABIERTA', i.id)).toHaveLength(0);
    expect(api.avisos(adm.email, 'INCIDENCIA_ASIGNADA', i.id)).toHaveLength(1);
  });
});
