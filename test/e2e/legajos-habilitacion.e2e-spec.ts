// Spec 010, T010: la habilitación real en la asignación (CA-1.3, regla 1), los
// candidatos por gremio (CA-1.3, H4) y las tareas que ya estaban aceptadas
// siguen su curso con el aviso en el Gantt (CA-1.5).
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { LUNES } from './apoyo/cronograma.js';
import { crearUsuario } from './apoyo/datos.js';
import { documento, legajoCompleto } from './apoyo/legajos.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';
import { apiTareas } from './apoyo/tareas.js';

type Candidato = {
  id: string;
  habilitado: boolean;
  habilitacionVerificada: boolean;
  motivo: string | null;
};

describe('Habilitación de contratistas en la asignación (CA-1.3, CA-1.5, regla 1)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let adm: Sesion;
  let api: ReturnType<typeof apiTareas>;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiTareas(ctx, arq, adm);
  });
  afterAll(() => ctx?.cerrar());

  const rubro = (nombre: string) =>
    ctx.prisma.rubro.create({
      data: {
        nombre: `${nombre} ${crypto.randomUUID().slice(0, 8)}`,
        etapaDefecto: 'Obra gruesa',
      },
    });

  /** Contratista con el legajo completo en el gremio pedido. */
  const delGremio = async (rubroId: string) => {
    const u = await crearUsuario(ctx, {
      perfil: 'CONTRATISTA',
      legajo: 'vacio',
    });
    await legajoCompleto(ctx, u.id, { gremioIds: [rubroId] });
    return u;
  };

  it('enviar a un contratista con el legajo incompleto o un documento vencido al inicio: CONTRATISTA_NO_HABILITADO, verificado (CA-1.3)', async () => {
    const o = await api.obraConTres();
    const vacio = await crearUsuario(ctx, {
      perfil: 'CONTRATISTA',
      legajo: 'vacio',
    });
    // Vigente hoy, vencido el día de inicio de la tarea (H6).
    const conArt = await crearUsuario(ctx, { perfil: 'CONTRATISTA' });
    const legajo = await ctx.prisma.legajo.findUniqueOrThrow({
      where: { usuarioId: conArt.id },
    });
    await documento(ctx, legajo.id, {
      tipo: 'ART',
      vencimiento: '2027-02-27',
      cargadoPor: adm.usuarioId,
    });
    await api.aplicar(o.obra.id, [
      { tipo: 'contratista', tareaId: o.ids.a, contratistaId: vacio.id },
      { tipo: 'contratista', tareaId: o.ids.c, contratistaId: conArt.id },
    ]);
    expect(o.t(o.ids.a).inicio).toBe(LUNES);

    const r = await api.enviar(o.obra.id);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.enviadas).toEqual([]);
    expect(r.body.habilitacionVerificada).toBe(true);
    const motivoDe = (id: string) =>
      r.body.noEnviadas.find((n: { tareaId: string }) => n.tareaId === id);
    expect(motivoDe(o.ids.a)).toMatchObject({
      motivo: 'CONTRATISTA_NO_HABILITADO',
      detalle: { motivo: 'LEGAJO_INCOMPLETO' },
    });
    expect(motivoDe(o.ids.a).detalle.motivos).toContain('LEGAJO_INCOMPLETO');
    expect(motivoDe(o.ids.c)).toEqual({
      tareaId: o.ids.c,
      motivo: 'CONTRATISTA_NO_HABILITADO',
      detalle: { motivo: 'ART_VENCIDA', motivos: ['ART_VENCIDA'] },
    });
    const estados = await ctx.prisma.tarea.findMany({
      where: { id: { in: [o.ids.a, o.ids.c] } },
      select: { estado: true },
    });
    expect(estados.map((t) => t.estado)).toEqual([
      'PLANIFICADA',
      'PLANIFICADA',
    ]);
  });

  it('reasignar a un contratista sin legajo: 422 CONTRATISTA_NO_HABILITADO y la tarea no cambia (regla 1)', async () => {
    const { tareaId, contratista } = await api.obraAsignada();
    const sinLegajo = await crearUsuario(ctx, {
      perfil: 'CONTRATISTA',
      legajo: 'ninguno',
    });
    const r = await api.accion(tareaId, 'reasignar', arq, {
      contratistaId: sinLegajo.id,
      motivo: 'Probar la habilitación',
    });
    esProblema(r, 422, 'CONTRATISTA_NO_HABILITADO');
    expect(r.body).toMatchObject({
      motivo: 'LEGAJO_INCOMPLETO',
      motivos: ['LEGAJO_INCOMPLETO'],
    });
    const t = await ctx.prisma.tarea.findUniqueOrThrow({
      where: { id: tareaId },
    });
    expect([t.estado, t.contratistaPrevistoId]).toEqual([
      'ASIGNADA',
      contratista.usuarioId,
    ]);
  });

  it('candidatos del gremio de la tarea, más los que no tienen gremios marcados como no habilitados (CA-1.3, H4)', async () => {
    const o = await api.obraConTres();
    const plomeria = await rubro('Plomería');
    const delRubro = await delGremio(plomeria.id);
    const deOtro = await crearUsuario(ctx, { perfil: 'CONTRATISTA' });
    const sinGremios = await crearUsuario(ctx, {
      perfil: 'CONTRATISTA',
      legajo: 'vacio',
    });
    await ctx.prisma.tarea.update({
      where: { id: o.ids.a },
      data: { rubroId: plomeria.id },
    });

    const r = await api.get(`/tareas/${o.ids.a}/candidatos`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const de = (id: string) => (r.body as Candidato[]).find((c) => c.id === id);
    expect(de(delRubro.id)).toMatchObject({
      habilitado: true,
      habilitacionVerificada: true,
      motivo: null,
    });
    expect(de(deOtro.id)).toBeUndefined();
    expect(de(sinGremios.id)).toMatchObject({
      habilitado: false,
      habilitacionVerificada: true,
      motivo: 'LEGAJO_INCOMPLETO',
    });
    // Todos los listados son del gremio o no tienen gremios.
    const conGremioAjeno = await ctx.prisma.legajo.count({
      where: {
        usuarioId: { in: (r.body as Candidato[]).map((c) => c.id) },
        gremios: { some: {} },
        NOT: { gremios: { some: { rubroId: plomeria.id } } },
      },
    });
    expect(conGremioAjeno).toBe(0);

    // Sin rubro (las tareas creadas a mano), todos los contratistas activos.
    expect(
      (await ctx.prisma.tarea.findUniqueOrThrow({ where: { id: o.ids.b } }))
        .rubroId,
    ).toBeNull();
    const sinRubro = await api.get(`/tareas/${o.ids.b}/candidatos`);
    expect(sinRubro.status).toBe(200);
    const todos = sinRubro.body as Candidato[];
    expect(todos.map((c) => c.id)).toEqual(
      expect.arrayContaining([delRubro.id, deOtro.id, sinGremios.id]),
    );
  });

  it('una tarea ya aceptada sigue su curso sin legajo y el Gantt marca el motivo (CA-1.5)', async () => {
    const o = await api.obraAceptada();
    // El contratista queda con el legajo incompleto (como al arrancar la 010).
    const legajo = await ctx.prisma.legajo.findUniqueOrThrow({
      where: { usuarioId: o.contratista.usuarioId },
    });
    await ctx.prisma.documentoLegajo.updateMany({
      where: { legajoId: legajo.id, tipo: 'ART' },
      data: { actual: false },
    });
    await ctx.prisma.obra.update({
      where: { id: o.obra.id },
      data: { estado: 'EN_CURSO' },
    });
    const ini = await api.accion(o.tareaId, 'iniciar', o.contratista);
    expect(ini.status, JSON.stringify(ini.body)).toBe(200);
    await api.entregar(o.tareaId, o.contratista, 1);
    expect(
      (await ctx.prisma.tarea.findUniqueOrThrow({ where: { id: o.tareaId } }))
        .estado,
    ).toBe('EN_REVISION');

    const g = await api.ver(o.obra.id);
    expect(g.status, JSON.stringify(g.body)).toBe(200);
    const t = g.body.tareas.find((x: { id: string }) => x.id === o.tareaId);
    expect(t.contratista).toEqual({
      id: o.contratista.usuarioId,
      nombre: expect.any(String),
      habilitado: false,
      motivo: 'LEGAJO_INCOMPLETO',
    });

    // Un contratista habilitado no lleva motivo.
    const otra = await api.obraConPrevisto();
    const g2 = await api.ver(otra.obra.id);
    expect(
      g2.body.tareas.find((x: { id: string }) => x.id === otra.tareaId)
        .contratista,
    ).toMatchObject({ habilitado: true, motivo: null });
  });
});
