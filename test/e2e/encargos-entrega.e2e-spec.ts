// Spec 014, T005: entrega e instalación del encargo (RF-3, H5, H6, H7, plan
// §6.5 y §6.7). La Arquitecta o Administración programan y reprograman la
// entrega con motivo y la reciben (hoy o antes); la instalación son las tareas
// de partida (principal) más las vinculadas a mano (adicional) y no empieza
// antes del día de obra siguiente a la entrega (CA-3.3). Si la entrega se
// atrasa, el cronograma mueve la instalación y sus dependientes y avisa como
// un atraso de la 009 (CA-3.4). La entrega va al Gantt, a la línea de tiempo,
// a la semana y a Google Calendar (CA-3.2). Con la obra Cancelada no se
// reprograma, ni se recibe, ni se vincula (H7).
import { randomUUID } from 'node:crypto';
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
  esProblema,
} from './apoyo/app-de-prueba.js';
import type { Gantt } from './apoyo/cronograma.js';
import {
  apiEncargos,
  LUNES,
  MOTIVO_CLIENTE_ENCARGO,
  PARTIDAS,
} from './apoyo/encargos.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

/** Viernes y lunes de la semana del 01/03/2027 (sin feriados). */
const VIERNES = '2027-03-05';
const LUNES_SIGUIENTE = '2027-03-08';
const COCINA = PARTIDAS[0].titulo;
const PLACARES = PARTIDAS[1].titulo;

describe('Encargos: entrega e instalación (RF-3)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let adm: Sesion;
  let api: ReturnType<typeof apiEncargos>;
  const codigo = `codigo-encargos-${Date.now()}`;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiEncargos(ctx, arq, adm);
    ctx.dobles.calendario.levantar();
  });
  afterAll(async () => {
    await ctx?.prisma.conexionGoogle.deleteMany({
      where: { usuarioId: arq.usuarioId },
    });
    await ctx?.cerrar();
  });

  /** Encargo principal con su cronograma desde el lunes 01/03/2027. */
  async function conInstalacion(
    o: Parameters<typeof api.encargoPrincipal>[0] = {},
  ) {
    const e = await api.encargoPrincipal({ plazo: null, ...o });
    const c = await api.conCronograma(e.obra.id);
    return { ...e, ...c };
  }

  const historial = (encargoId: string) =>
    ctx.prisma.cambioEncargo.findMany({
      where: { encargoId },
      orderBy: { createdAt: 'asc' },
    });

  it('reprogramar: Arquitecta o Administración con motivo; historial con fecha anterior y nueva, auditoría y evento (CA-3.2, H6)', async () => {
    const e = await api.encargoPrincipal({ plazo: { fecha: '2027-02-15' } });
    const r = await api.reprogramar(e.encargo.id, {
      fecha: '2027-02-20',
      desde: '09:00',
      hasta: '13:00',
      motivo: 'El taller pidió una semana más',
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const v = await api.vista(e.encargo.id);
    expect(v).toMatchObject({
      estado: 'EN_FABRICACION',
      fechaEstimada: '2027-02-15',
      entrega: { fecha: '2027-02-20', desde: '09:00', hasta: '13:00' },
      version: 1,
    });
    const h = await historial(e.encargo.id);
    expect(h.at(-1)).toMatchObject({
      de: 'EN_FABRICACION',
      a: 'EN_FABRICACION',
      motivo: 'El taller pidió una semana más',
      usuarioId: arq.usuarioId,
    });
    expect(api.dia(h.at(-1)!.fechaAnterior)).toBe('2027-02-15');
    expect(api.dia(h.at(-1)!.fechaNueva)).toBe('2027-02-20');
    expect(
      (await api.auditoria(e.encargo.id)).find(
        (x) => x.accion === 'ENCARGO_ENTREGA_REPROGRAMADA',
      ),
    ).toMatchObject({
      entidad: 'encargo',
      usuarioId: arq.usuarioId,
      obraId: e.obra.id,
      ip: expect.any(String),
    });
    expect(
      (await api.eventos('encargos.entrega-reprogramada')).filter(
        (x) => x.encargoId === e.encargo.id,
      ),
    ).toEqual([
      {
        obraId: e.obra.id,
        encargoId: e.encargo.id,
        fechaAnterior: '2027-02-15',
        fechaNueva: '2027-02-20',
        usuarioId: arq.usuarioId,
      },
    ]);

    const porAdm = await api.reprogramar(
      e.encargo.id,
      { fecha: '2027-02-22', motivo: 'Feriado del taller' },
      adm,
    );
    expect(porAdm.status, JSON.stringify(porAdm.body)).toBe(200);
    expect((await api.vista(e.encargo.id)).entrega).toMatchObject({
      fecha: '2027-02-22',
      desde: null,
      hasta: null,
    });
  });

  it('reprogramar: sin motivo o con franja incompleta o invertida 400; versión vieja 409; Diseñador, cliente y contratista 403 (plan §6.5)', async () => {
    const e = await api.encargoPrincipal();
    const id = e.encargo.id;
    esProblema(
      await api.reprogramar(id, { fecha: '2027-02-20' }),
      400,
      'VALIDACION',
    );
    esProblema(
      await api.reprogramar(id, {
        fecha: '2027-02-20',
        desde: '09:00',
        motivo: 'x',
      }),
      400,
      'VALIDACION',
    );
    esProblema(
      await api.reprogramar(id, {
        fecha: '2027-02-20',
        desde: '13:00',
        hasta: '09:00',
        motivo: 'x',
      }),
      400,
      'VALIDACION',
    );
    esProblema(
      await api.reprogramar(
        id,
        { fecha: '2027-02-20', motivo: 'x' },
        arq,
        (await api.versionEncargo(id)) + 3,
      ),
      409,
      'ENCARGO_MODIFICADO',
    );
    const dis = await sesionComo(ctx, 'DISENADOR');
    await ctx.prisma.obra.update({
      where: { id: e.obra.id },
      data: { disenadorId: dis.usuarioId, tieneDiseno: true },
    });
    for (const s of [dis, e.cliente, await sesionComo(ctx, 'CONTRATISTA')])
      expect(
        (await api.reprogramar(id, { fecha: '2027-02-20', motivo: 'x' }, s))
          .status,
      ).toBe(403);
  });

  it('la primera programación de un encargo sin plazo usa el mismo endpoint, con fecha anterior nula (H3)', async () => {
    const e = await api.encargoPrincipal({ plazo: null });
    const r = await api.reprogramar(e.encargo.id, {
      fecha: '2027-04-01',
      motivo: 'El taller confirmó la fecha',
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const ev = await esperarA(async () =>
      (await api.eventos('encargos.entrega-reprogramada')).find(
        (x) => x.encargoId === e.encargo.id,
      ),
    );
    expect(ev).toMatchObject({ fechaAnterior: null, fechaNueva: '2027-04-01' });
    expect((await api.vista(e.encargo.id, e.cliente)).entrega.fecha).toBe(
      '2027-04-01',
    );
  });

  it('avisos de la reprogramación: titular, contratista de la instalación y Administración; quien reprogramó no (CA-3.4, H12)', async () => {
    const e = await conInstalacion({ plazo: { fecha: VIERNES } });
    const contratista = await api.asignar(e.obra.id, e.tarea(COCINA).id);
    const r = await api.reprogramar(e.encargo.id, {
      fecha: '2027-03-10',
      motivo: 'Demora en el laqueado',
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const tipo = 'ENTREGA_ENCARGO_REPROGRAMADA';
    for (const [para, destino] of [
      [e.usuario.email, 'CLIENTE'],
      [contratista.email, 'CONTRATISTA'],
      [adm.email, 'ESTUDIO'],
    ] as const) {
      const m = await api.esperarEmail(para, tipo, 'encargoId', e.encargo.id);
      expect(m.datos).toMatchObject({
        obraId: e.obra.id,
        fechaAnterior: VIERNES,
        fechaNueva: '2027-03-10',
        motivo: 'Demora en el laqueado',
        destino,
      });
    }
    expect(api.emails(arq.email, tipo, 'encargoId', e.encargo.id)).toEqual([]);
  });

  it('la instalación del principal (tareas de partida) no empieza antes del día de obra siguiente a la entrega: entrega el viernes, la tarea va el lunes (CA-3.3)', async () => {
    const e = await conInstalacion();
    const cocina = e.tarea(COCINA).id;
    expect(await api.inicio(e.obra.id, cocina)).toBe(LUNES);
    const r = await api.reprogramar(e.encargo.id, {
      fecha: VIERNES,
      motivo: 'Fecha confirmada por el taller',
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    await esperarA(
      async () => (await api.inicio(e.obra.id, cocina)) === LUNES_SIGUIENTE,
      { timeoutMs: 10_000 },
    );
    const v = await api.vista(e.encargo.id);
    expect(v.instalaciones?.map((i) => [i.titulo, i.origen])).toEqual(
      expect.arrayContaining(PARTIDAS.map((p) => [p.titulo, 'PARTIDA'])),
    );
    expect(v.instalaciones).toHaveLength(PARTIDAS.length);
  });

  it('atrasar la entrega mueve la instalación y su sucesora; el contratista recibe sus tareas movidas y el cliente el fin cambiado con el motivo del encargo, sin proveedor (CA-3.4)', async () => {
    const prov = await api.proveedorEnBase({
      nombre: `Taller Atrasado ${randomUUID().slice(0, 6)}`,
    });
    const e = await conInstalacion({
      plazo: { fecha: VIERNES },
      proveedorId: prov.id,
    });
    const cocina = e.tarea(COCINA).id;
    const placares = e.tarea(PLACARES).id;
    await api.cron.aplicar(e.obra.id, [
      { tipo: 'dependencia', predecesoraId: cocina, sucesoraId: placares },
    ]);
    const contratista = await api.asignar(e.obra.id, cocina);
    await esperarA(
      async () => (await api.inicio(e.obra.id, cocina)) === LUNES_SIGUIENTE,
      { timeoutMs: 10_000 },
    );
    expect(await api.inicio(e.obra.id, placares)).toBe('2027-03-09');
    // Obra planificada en firme (006 S8): sin línea base el cliente no recibe
    // el fin cambiado, tampoco en un atraso de la 009 (T010).
    await ctx.prisma.lineaBase.create({
      data: {
        obraId: e.obra.id,
        numero: 1,
        tipo: 'INICIO',
        motivo: 'Inicio de obra',
        origen: `e2e-encargos-${randomUUID()}`,
        snapshot: { tareas: [], etapas: [] },
      },
    });
    const movidasAntes = ctx.dobles.notificador.de(
      contratista.email,
      'TAREAS_REPROGRAMADAS',
    ).length;
    const finesAntes = ctx.dobles.notificador.de(
      e.usuario.email,
      'FIN_ESTIMADO_CAMBIADO',
    ).length;

    // Cinco días de atraso: del viernes 5 al miércoles 10.
    const r = await api.reprogramar(e.encargo.id, {
      fecha: '2027-03-10',
      motivo: 'Demora en el laqueado',
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    await esperarA(
      async () => (await api.inicio(e.obra.id, cocina)) === '2027-03-11',
      { timeoutMs: 10_000 },
    );
    expect(await api.inicio(e.obra.id, placares)).toBe('2027-03-12');
    await esperarA(
      async () =>
        ctx.dobles.notificador.de(contratista.email, 'TAREAS_REPROGRAMADAS')
          .length > movidasAntes,
      { timeoutMs: 10_000 },
    );
    const fin = await esperarA(
      async () =>
        ctx.dobles.notificador.de(e.usuario.email, 'FIN_ESTIMADO_CAMBIADO')[
          finesAntes
        ],
      { timeoutMs: 10_000 },
    );
    expect(fin.datos.motivo).toBe(MOTIVO_CLIENTE_ENCARGO);
    expect(JSON.stringify(fin.datos)).not.toContain(prov.nombre);
  });

  it('con la obra suspendida se reprograma sin recalcular y sin errores (plan §6.7)', async () => {
    const e = await conInstalacion();
    const cocina = e.tarea(COCINA).id;
    await api.forzarEstado(e.obra.id, 'SUSPENDIDA');
    const r = await api.reprogramar(e.encargo.id, {
      fecha: VIERNES,
      motivo: 'Fecha confirmada por el taller',
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    await esperarA(
      async () => (await api.retenidos(`encargos-obra-${e.obra.id}`)) === 0,
      { timeoutMs: 10_000 },
    );
    expect(await api.inicio(e.obra.id, cocina)).toBe(LUNES);
  });

  it('el adicional: la Arquitecta vincula tareas de la obra a mano y quedan restringidas; tarea de otra obra 422; ya vinculada a otro encargo 409; Administración 403 (CA-3.2, CA-3.3, H5)', async () => {
    const e = await api.encargoAdicional({ plazo: null });
    const { gantt } = await api.conCronograma(e.obra.id);
    const tareaId = gantt.tareas[0].id;
    expect((await api.vincular(e.encargo.id, [tareaId], adm)).status).toBe(403);
    const r = await api.vincular(e.encargo.id, [tareaId]);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const v = await api.vista(e.encargo.id);
    expect(v.instalaciones).toEqual([
      expect.objectContaining({ tareaId, origen: 'MANUAL' }),
    ]);
    expect((await api.auditoria(e.encargo.id)).map((x) => x.accion)).toContain(
      'ENCARGO_INSTALACIONES',
    );
    expect(
      (
        await api.reprogramar(e.encargo.id, {
          fecha: VIERNES,
          motivo: 'Fecha confirmada',
        })
      ).status,
    ).toBe(200);
    await esperarA(
      async () => (await api.inicio(e.obra.id, tareaId)) === LUNES_SIGUIENTE,
      { timeoutMs: 10_000 },
    );

    // Otro adicional de la misma obra no puede tomar la misma tarea.
    const otro = await api.armarAdicional(e.obra.id, e);
    const otroEncargo = await api.encargoDe(otro.presupuesto.id);
    esProblema(
      await api.vincular(otroEncargo.id, [tareaId]),
      409,
      'INSTALACION_EN_OTRO_ENCARGO',
    );
    const otraObra = await api.obraConCliente();
    const ajena = (await api.conCronograma(otraObra.obra.id)).gantt.tareas[0];
    esProblema(
      await api.vincular(otroEncargo.id, [ajena.id]),
      422,
      'INSTALACION_INVALIDA',
    );
    // Vaciar los vínculos devuelve la tarea a su lugar.
    expect((await api.vincular(e.encargo.id, [])).status).toBe(200);
    await esperarA(
      async () => (await api.inicio(e.obra.id, tareaId)) === LUNES,
      { timeoutMs: 10_000 },
    );
  });

  it('recibir: EN_FABRICACION → ENTREGADO con fecha de hoy o anterior; futura 400; dos veces 409; ya no se reprograma; avisa a la Arquitecta y al contratista (H6, H12)', async () => {
    const e = await conInstalacion({ plazo: { fecha: VIERNES } });
    const contratista = await api.asignar(e.obra.id, e.tarea(COCINA).id);
    esProblema(
      await api.recibir(e.encargo.id, { fecha: api.hoy(1) }, adm),
      400,
      'VALIDACION',
    );
    const ayer = api.hoy(-1);
    const r = await api.recibir(e.encargo.id, { fecha: ayer }, adm);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const fila = await ctx.prisma.encargo.findUniqueOrThrow({
      where: { id: e.encargo.id },
    });
    expect(fila).toMatchObject({
      estado: 'ENTREGADO',
      recibidoPor: adm.usuarioId,
    });
    expect(api.dia(fila.entregadoDia)).toBe(ayer);
    expect(fila.entregadoEn).toBeInstanceOf(Date);
    expect((await historial(e.encargo.id)).at(-1)).toMatchObject({
      de: 'EN_FABRICACION',
      a: 'ENTREGADO',
      usuarioId: adm.usuarioId,
    });
    expect((await api.auditoria(e.encargo.id)).map((x) => x.accion)).toContain(
      'ENCARGO_ENTREGADO',
    );
    expect(
      (await api.eventos('encargos.entrega-recibida')).filter(
        (x) => x.encargoId === e.encargo.id,
      ),
    ).toEqual([
      { obraId: e.obra.id, encargoId: e.encargo.id, usuarioId: adm.usuarioId },
    ]);
    for (const [para, destino] of [
      [arq.email, 'ESTUDIO'],
      [contratista.email, 'CONTRATISTA'],
    ] as const) {
      const m = await api.esperarEmail(
        para,
        'ENCARGO_ENTREGADO',
        'encargoId',
        e.encargo.id,
      );
      expect(m.datos).toMatchObject({ fecha: ayer, destino });
    }
    expect((await api.vista(e.encargo.id, e.cliente)).entrega).toMatchObject({
      entregado: true,
    });
    esProblema(
      await api.recibir(e.encargo.id, {}, adm),
      409,
      'TRANSICION_INVALIDA',
    );
    esProblema(
      await api.reprogramar(e.encargo.id, { fecha: '2027-03-20', motivo: 'x' }),
      409,
      'TRANSICION_INVALIDA',
    );
  });

  it('recibir sin fecha usa hoy en Argentina; reprogramar y recibir a la vez: uno gana y el otro 409 (riesgo §10)', async () => {
    const e = await api.encargoPrincipal();
    const version = await api.versionEncargo(e.encargo.id);
    const [a, b] = await Promise.all([
      api.recibir(e.encargo.id, {}, adm, version),
      api.reprogramar(
        e.encargo.id,
        { fecha: '2027-03-20', motivo: 'Cambio' },
        arq,
        version,
      ),
    ]);
    expect([a.status, b.status].sort((x, y) => x - y)).toEqual([200, 409]);
    const fila = await ctx.prisma.encargo.findUniqueOrThrow({
      where: { id: e.encargo.id },
    });
    if (a.status === 200) expect(api.dia(fila.entregadoDia)).toBe(api.hoy());
  });

  it('con la obra Cancelada no se reprograma, no se recibe ni se vincula, pero se consulta (H7)', async () => {
    const e = await api.encargoPrincipal();
    await api.forzarEstado(e.obra.id, 'CANCELADA');
    esProblema(
      await api.reprogramar(e.encargo.id, { fecha: '2027-03-20', motivo: 'x' }),
      409,
      'TRANSICION_INVALIDA',
    );
    esProblema(
      await api.recibir(e.encargo.id, {}, adm),
      409,
      'TRANSICION_INVALIDA',
    );
    esProblema(
      await api.vincular(e.encargo.id, []),
      409,
      'TRANSICION_INVALIDA',
    );
    expect((await api.detalle(e.encargo.id)).status).toBe(200);
    expect((await api.detalle(e.encargo.id, e.cliente)).status).toBe(200);
  });

  it('la entrega es un hito en el Gantt y en la línea de tiempo del cliente, no en la del Diseñador, y aparece en la semana de la Arquitecta (CA-2.2, CA-3.2, CA-3.3)', async () => {
    const e = await conInstalacion({ plazo: { fecha: VIERNES } });
    const dis = await sesionComo(ctx, 'DISENADOR');
    await ctx.prisma.obra.update({
      where: { id: e.obra.id },
      data: { disenadorId: dis.usuarioId, tieneDiseno: true },
    });
    const g = (await api.cron.ver(e.obra.id)).body as Gantt & {
      entregasEncargo: {
        encargoId: string;
        titulo: string;
        fecha: string;
        entregado: boolean;
        tareaIds: string[];
      }[];
    };
    expect(g.entregasEncargo).toEqual([
      {
        encargoId: e.encargo.id,
        titulo: e.encargo.titulo,
        fecha: VIERNES,
        entregado: false,
        tareaIds: expect.arrayContaining([e.tarea(COCINA).id]),
      },
    ]);
    const linea = (s: Sesion) =>
      api.get(`/obras/${e.obra.id}/cronograma/linea-de-tiempo`, s);
    const cli = await linea(e.cliente);
    expect(cli.status, JSON.stringify(cli.body)).toBe(200);
    expect(cli.body.entregasEncargo).toEqual([
      { titulo: e.encargo.titulo, fecha: VIERNES, entregado: false },
    ]);
    const deDis = await linea(dis);
    expect(deDis.status).toBe(200);
    expect(deDis.body.entregasEncargo).toBeUndefined();

    const semana = await api.get(`/cronograma/semana?desde=${LUNES}`, arq);
    expect(semana.status, JSON.stringify(semana.body)).toBe(200);
    expect(
      (semana.body.entregasEncargo as { encargoId: string }[]).find(
        (x) => x.encargoId === e.encargo.id,
      ),
    ).toMatchObject({
      obraId: e.obra.id,
      titulo: e.encargo.titulo,
      fecha: VIERNES,
      entregado: false,
    });
  });

  describe('Google Calendar de la Arquitecta (CA-3.2)', () => {
    const conectar = () =>
      api.post('/integraciones/google-calendar/conectar', { codigo }, arq);

    const evento = async (encargoId: string) => {
      const f = await ctx.prisma.encargo.findUniqueOrThrow({
        where: { id: encargoId },
      });
      return f.googleEventId
        ? ctx.dobles.calendario.eventos.get(f.googleEventId)
        : undefined;
    };

    /** Día en Argentina de un instante. */
    const diaAr = (d: Date) =>
      new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Argentina/Buenos_Aires',
      }).format(d);

    it('al conectar se publican las entregas futuras; al activarse se crea el evento, reprogramar lo mueve y recibir no lo cancela', async () => {
      await ctx.prisma.conexionGoogle.deleteMany({
        where: { usuarioId: arq.usuarioId },
      });
      const previa = await api.encargoPrincipal({
        plazo: { fecha: '2027-05-03' },
      });
      await new Promise((ok) => setTimeout(ok, 300));
      expect(await evento(previa.encargo.id)).toBeUndefined();
      const c = await conectar();
      expect(c.status, JSON.stringify(c.body)).toBe(200);
      const e0 = await esperarA(() => evento(previa.encargo.id), {
        timeoutMs: 10_000,
      });
      expect(e0.titulo).toContain('Entrega de encargo');
      expect(e0.titulo).toContain(previa.encargo.titulo);
      expect(diaAr(e0.inicio)).toBe('2027-05-03');

      const e = await api.encargoPrincipal({ plazo: { fecha: '2027-05-10' } });
      const creado = await esperarA(() => evento(e.encargo.id), {
        timeoutMs: 10_000,
      });
      expect(creado).toMatchObject({
        refreshToken: `refresh-${codigo}`,
        cancelado: false,
      });
      expect(creado.titulo).toContain(e.obra.nombre);
      expect(diaAr(creado.inicio)).toBe('2027-05-10');

      expect(
        (
          await api.reprogramar(e.encargo.id, {
            fecha: '2027-05-14',
            desde: '10:00',
            hasta: '12:00',
            motivo: 'Cambio del taller',
          })
        ).status,
      ).toBe(200);
      const movido = await esperarA(
        async () => {
          const x = await evento(e.encargo.id);
          return x && diaAr(x.inicio) === '2027-05-14' ? x : undefined;
        },
        { timeoutMs: 10_000 },
      );
      expect(movido.id).toBe(creado.id);
      expect(movido.inicio).toEqual(new Date('2027-05-14T10:00:00-03:00'));
      expect(movido.fin).toEqual(new Date('2027-05-14T12:00:00-03:00'));

      expect((await api.recibir(e.encargo.id, {}, adm)).status).toBe(200);
      await esperarA(
        async () => (await api.retenidos(`encargos-obra-${e.obra.id}`)) === 0,
        { timeoutMs: 10_000 },
      );
      expect((await evento(e.encargo.id))?.cancelado).toBe(false);
    });
  });
});
