// Spec 006, T016: alertas del cronograma (RF-11, RF-4 CA-4.2).
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
} from './apoyo/app-de-prueba.js';
import { apiCronograma, LUNES } from './apoyo/cronograma.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';
import { AlertasCronograma } from '../../src/modules/cronograma/alertas/alertas.service.js';
import { LineaBaseService } from '../../src/modules/cronograma/linea-base/linea-base.service.js';
import {
  EJECUCION_TAREAS,
  type EjecucionTareasPort,
  type EstadoEjecucion,
} from '../../src/modules/cronograma/puertos/puertos.js';

/** 10:00 en Argentina de ese día. */
const a10 = (dia: string) => new Date(`${dia}T13:00:00Z`);

describe('Alertas del cronograma (RF-11)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let adm: Sesion;
  let api: ReturnType<typeof apiCronograma>;
  let alertas: AlertasCronograma;

  /** Obra de tres tareas en curso desde el lunes 01/03/2027, con un contratista en a y b. */
  async function enCurso(conLineaBase: boolean) {
    const o = await api.obraConTres();
    const contratista = await sesionComo(ctx, 'CONTRATISTA');
    await api.aplicar(o.obra.id, [
      {
        tipo: 'contratista',
        tareaId: o.ids.a,
        contratistaId: contratista.usuarioId,
      },
      {
        tipo: 'contratista',
        tareaId: o.ids.b,
        contratistaId: contratista.usuarioId,
      },
    ]);
    await ctx.prisma.obra.update({
      where: { id: o.obra.id },
      data: { estado: 'EN_CURSO', fechaInicio: new Date(`${LUNES}T12:00:00Z`) },
    });
    if (conLineaBase)
      await ctx.app
        .get(LineaBaseService)
        .alIniciar({ obraId: o.obra.id, presupuestoId: '', clienteId: '' });
    return { ...o, contratista };
  }

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiCronograma(ctx, arq, adm);
    alertas = ctx.app.get(AlertasCronograma);
  });
  afterAll(() => ctx?.cerrar());

  it('avisa al contratista el día de obra anterior: el sábado para el lunes, una sola vez (CA-11.2)', async () => {
    const { obra, contratista, ids } = await enCurso(false);
    const ambito = { obraIds: [obra.id] };
    const avisos = () =>
      ctx.dobles.notificador.de(contratista.email, 'TAREA_POR_INICIAR');
    await alertas.barrer(a10('2027-02-26'), ambito); // viernes: el próximo día de obra es el sábado
    expect(avisos()).toHaveLength(0);
    await alertas.barrer(a10('2027-02-27'), ambito); // sábado
    expect(avisos()).toEqual([
      expect.objectContaining({
        datos: expect.objectContaining({
          tareaId: ids.a,
          fecha: LUNES,
          turno: 'día completo',
          obra: obra.nombre,
        }),
      }),
    ]);
    await alertas.barrer(a10('2027-02-28'), ambito); // domingo: ya avisado
    expect(avisos()).toHaveLength(1);
    // b, el martes: el lunes.
    await alertas.barrer(a10(LUNES), ambito);
    expect(avisos().map((m) => m.datos.tareaId)).toEqual([ids.a, ids.b]);
  });

  it('con línea base, reprogramar avisa a los contratistas movidos y al cliente si cambia el fin (CA-11.3)', async () => {
    const { obra, contratista, ids, usuario } = await enCurso(true);
    await api.aplicar(obra.id, [
      { tipo: 'duracion', tareaId: ids.a, horas: '16' },
    ]);
    await esperarA(
      async () =>
        ctx.dobles.notificador.de(contratista.email, 'TAREAS_REPROGRAMADAS')
          .length > 0,
    );
    expect(
      ctx.dobles.notificador.ultimo(contratista.email, 'TAREAS_REPROGRAMADAS')
        .datos,
    ).toMatchObject({
      obra: obra.nombre,
      tareas: expect.arrayContaining([
        { titulo: 'Tarea a', inicio: LUNES, fin: '2027-03-02' },
        { titulo: 'Tarea b', inicio: '2027-03-03', fin: '2027-03-03' },
      ]),
    });
    await esperarA(
      async () =>
        ctx.dobles.notificador.de(usuario.email, 'FIN_ESTIMADO_CAMBIADO')
          .length > 0,
    );
    expect(
      ctx.dobles.notificador.ultimo(usuario.email, 'FIN_ESTIMADO_CAMBIADO')
        .datos,
    ).toMatchObject({
      finAnterior: '2027-03-02',
      finNuevo: '2027-03-03',
      motivo: 'Ajuste del cronograma de la obra.',
    });
  });

  it('sin línea base (planificando) no avisa a nadie (plan S8)', async () => {
    const { obra, contratista, ids, usuario } = await enCurso(false);
    await api.aplicar(obra.id, [
      { tipo: 'duracion', tareaId: ids.a, horas: '16' },
    ]);
    await new Promise((ok) => setTimeout(ok, 1500));
    expect(
      ctx.dobles.notificador.de(contratista.email, 'TAREAS_REPROGRAMADAS'),
    ).toHaveLength(0);
    expect(
      ctx.dobles.notificador.de(usuario.email, 'FIN_ESTIMADO_CAMBIADO'),
    ).toHaveLength(0);
  });

  it('a la Arquitecta: tarea sin iniciar y por vencer, con los estados de la 007 (CA-11.1)', async () => {
    const { obra, ids } = await enCurso(false);
    const ambito = { obraIds: [obra.id] };
    const arqEmail = arq.email;
    const antes = ctx.dobles.notificador.de(arqEmail).length;
    // Sin la 007 no hay estados: no avisa.
    await alertas.barrer(a10('2027-03-02'), ambito);
    expect(ctx.dobles.notificador.de(arqEmail).length).toBe(antes);
    const estados = new Map<string, EstadoEjecucion>([
      [ids.a, 'PENDIENTE'],
      [ids.b, 'EN_CURSO'],
    ]);
    const espia = vi
      .spyOn(ctx.app.get<EjecucionTareasPort>(EJECUCION_TAREAS), 'estados')
      .mockImplementation(
        async (t) => new Map([...estados].filter(([id]) => t.includes(id))),
      );
    try {
      await alertas.barrer(a10('2027-03-02'), ambito);
      await alertas.barrer(a10('2027-03-02'), ambito);
    } finally {
      espia.mockRestore();
    }
    const nuevos = ctx.dobles.notificador.de(arqEmail).slice(antes);
    expect(nuevos.map((m) => [m.tipo, m.datos.tareaId])).toEqual(
      expect.arrayContaining([
        ['TAREA_ATRASADA', ids.a],
        ['TAREA_POR_VENCER', ids.b],
      ]),
    );
    expect(nuevos.filter((m) => m.datos.obraId === obra.id)).toHaveLength(2);
  });
});
