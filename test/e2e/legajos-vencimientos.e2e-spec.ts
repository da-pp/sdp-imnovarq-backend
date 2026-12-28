// Spec 010, T011: vencimientos de la documentación (RF-3) con el RelojFalso.
// Avisos a 30 y 15 días y el día, idempotentes; días perdidos; al vencer, el
// aviso a la Arquitecta si el contratista tiene tareas por delante, sin cambiar
// nada (CA-3.1, CA-3.2, H16). Más los avisos de cambio de CBU (H17). El barrido
// se llama directo, acotado a los legajos del test, como el de cobros.
import { randomUUID } from 'node:crypto';
import type { TipoMensaje } from '../../src/common/puertos.js';
import { BarridoLegajos } from '../../src/modules/legajos/vencimientos/barrido.js';
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
} from './apoyo/app-de-prueba.js';
import { LUNES } from './apoyo/cronograma.js';
import { crearUsuario } from './apoyo/datos.js';
import {
  apiLegajos,
  ayudante,
  DATOS_LEGAJO,
  diaArgentina,
  documento,
} from './apoyo/legajos.js';
import { iniciarSesion, type Sesion, sesionComo } from './apoyo/sesion.js';
import { apiTareas } from './apoyo/tareas.js';

const NUEVO_CBU = '0170099240000001234563';
const masDias = (dia: string, n: number) =>
  new Date(new Date(`${dia}T00:00:00Z`).getTime() + n * 86_400_000)
    .toISOString()
    .slice(0, 10);

describe('Vencimientos de la documentación (RF-3)', () => {
  let ctx: Contexto;
  let adm: Sesion;
  let arq: Sesion;
  let api: ReturnType<typeof apiLegajos>;
  let tareas: ReturnType<typeof apiTareas>;
  let barrido: BarridoLegajos;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    arq = await sesionComo(ctx, 'ARQUITECTA');
    api = apiLegajos(ctx);
    tareas = apiTareas(ctx, arq, adm);
    barrido = ctx.app.get(BarridoLegajos);
  });
  afterEach(() => irA(null));
  afterAll(() => ctx?.cerrar());

  /** Mueve el RelojFalso al mediodía de Buenos Aires de `dia` (null: hoy real). */
  function irA(dia: string | null) {
    const reloj = ctx.dobles.reloj;
    const objetivo = dia ? Date.parse(`${dia}T15:00:00Z`) : Date.now();
    reloj.avanzar(objetivo - reloj.ahora().getTime());
  }

  /** Barre en `dia` solo los legajos dados. */
  async function barrerEl(dia: string, legajoIds: string[]) {
    irA(dia);
    await barrido.barrer(undefined, { legajoIds });
  }

  const avisos = (legajoId: string, tipo?: TipoMensaje) =>
    ctx.dobles.notificador.enviados.filter(
      (m) => m.datos.legajoId === legajoId && (!tipo || m.tipo === tipo),
    );

  /** Espera a que el outbox entregue `n` avisos del legajo. */
  const esperarAvisos = (legajoId: string, n: number) =>
    esperarA(async () => avisos(legajoId).length >= n);

  /** Contratista con el legajo completo y su ART venciendo en `vencimiento`. */
  async function conArt(vencimiento: string) {
    const u = await crearUsuario(ctx, { perfil: 'CONTRATISTA' });
    const legajo = await api.legajoDe(u.id);
    const art = await documento(ctx, legajo.id, {
      tipo: 'ART',
      vencimiento,
      cargadoPor: adm.usuarioId,
    });
    return { usuario: u, legajo, art };
  }

  const marcas = async (documentoId: string) => {
    const d = await ctx.prisma.documentoLegajo.findUniqueOrThrow({
      where: { id: documentoId },
    });
    return {
      d30: d.aviso30En !== null,
      d15: d.aviso15En !== null,
      dia: d.avisoDiaEn !== null,
      vencido: d.avisoVencidoEn !== null,
    };
  };

  it('avisa a Administración y a la Arquitecta a los 30 días, a los 15 y el día del vencimiento, una sola vez cada uno (CA-3.1)', async () => {
    const admin = await crearUsuario(ctx, { perfil: 'ADMINISTRACION' });
    const vence = diaArgentina(40);
    const c = await conArt(vence);
    const id = c.legajo.id;

    await barrerEl(masDias(vence, -31), [id]);
    expect(await marcas(c.art.id)).toEqual({
      d30: false,
      d15: false,
      dia: false,
      vencido: false,
    });

    await barrerEl(masDias(vence, -30), [id]);
    await barrerEl(masDias(vence, -30), [id]);
    await barrerEl(masDias(vence, -29), [id]);
    await esperarA(async () =>
      ctx.dobles.notificador
        .de(admin.email, 'DOCUMENTO_POR_VENCER')
        .find((m) => m.datos.legajoId === id),
    );
    await esperarAvisos(id, 2);
    const d30 = avisos(id, 'DOCUMENTO_POR_VENCER');
    expect(d30.filter((m) => m.para === arq.email)).toHaveLength(1);
    expect(d30.filter((m) => m.para === admin.email)).toHaveLength(1);
    expect(d30.filter((m) => m.para === adm.email)).toHaveLength(1);
    expect(d30[0].datos).toMatchObject({
      documento: 'ART',
      persona: 'Nombre Apellido',
      vencimiento: vence,
      dias: 30,
      legajoId: id,
    });

    await barrerEl(masDias(vence, -15), [id]);
    await barrerEl(masDias(vence, -15), [id]);
    await esperarA(async () =>
      avisos(id, 'DOCUMENTO_POR_VENCER').find((m) => m.datos.dias === 15),
    );
    await barrerEl(vence, [id]);
    await barrerEl(vence, [id]);
    await esperarA(async () =>
      avisos(id, 'DOCUMENTO_VENCE_HOY').find((m) => m.para === arq.email),
    );
    await esperarA(async () =>
      avisos(id, 'DOCUMENTO_VENCE_HOY').find((m) => m.para === adm.email),
    );
    const deArq = avisos(id).filter((m) => m.para === arq.email);
    expect(deArq.map((m) => [m.tipo, m.datos.dias ?? null])).toEqual([
      ['DOCUMENTO_POR_VENCER', 30],
      ['DOCUMENTO_POR_VENCER', 15],
      ['DOCUMENTO_VENCE_HOY', null],
    ]);
    expect(await marcas(c.art.id)).toEqual({
      d30: true,
      d15: true,
      dia: true,
      vencido: false,
    });

    // Al día siguiente vence: sin tareas por delante, no hay email (CA-3.2).
    await barrerEl(masDias(vence, 1), [id]);
    expect((await marcas(c.art.id)).vencido).toBe(true);
    await new Promise((ok) => setTimeout(ok, 300));
    expect(avisos(id, 'CONTRATISTA_NO_HABILITADO')).toEqual([]);
    // Los avisos no llevan datos sensibles.
    const texto = JSON.stringify(avisos(id));
    for (const v of [DATOS_LEGAJO.dni, DATOS_LEGAJO.cuit, DATOS_LEGAJO.cbu])
      expect(texto).not.toContain(v);
  });

  it('si se perdieron días, manda solo el aviso más cercano y marca los anteriores (H16)', async () => {
    const vence = diaArgentina(30);
    const c = await conArt(vence);
    const id = c.legajo.id;

    // A 10 días, sin avisos previos: solo el de 15 días.
    await barrerEl(masDias(vence, -10), [id]);
    await esperarA(async () =>
      avisos(id).find((m) => m.para === arq.email),
    );
    expect(await marcas(c.art.id)).toEqual({
      d30: true,
      d15: true,
      dia: false,
      vencido: false,
    });
    expect(
      avisos(id)
        .filter((m) => m.para === arq.email)
        .map((m) => [m.tipo, m.datos.dias]),
    ).toEqual([['DOCUMENTO_POR_VENCER', 10]]);

    // El día pasó sin barrido: ya vencido, sin el aviso del día.
    await barrerEl(masDias(vence, 3), [id]);
    expect(await marcas(c.art.id)).toEqual({
      d30: true,
      d15: true,
      dia: true,
      vencido: true,
    });
    await new Promise((ok) => setTimeout(ok, 300));
    expect(avisos(id, 'DOCUMENTO_VENCE_HOY')).toEqual([]);
  });

  it('renovar el documento corta los avisos del anterior; los del ayudante también avisan (CA-3.1, H16)', async () => {
    const vence = diaArgentina(40);
    const c = await conArt(vence);
    const id = c.legajo.id;
    const a = await ayudante(ctx, id, {
      cargadoPor: adm.usuarioId,
      nombre: 'Juan Ayudante',
      art: vence,
    });

    await barrerEl(masDias(vence, -30), [id]);
    await esperarA(async () =>
      avisos(id, 'DOCUMENTO_POR_VENCER').find(
        (m) => m.para === arq.email && m.datos.persona === 'Juan Ayudante',
      ),
    );
    await esperarA(async () =>
      avisos(id, 'DOCUMENTO_POR_VENCER').find(
        (m) => m.para === arq.email && m.datos.persona === 'Nombre Apellido',
      ),
    );
    const antes = avisos(id).length;

    // Renuevan las dos ART: el barrido ya no mira las anteriores.
    await documento(ctx, id, {
      tipo: 'ART',
      vencimiento: '2099-12-31',
      cargadoPor: adm.usuarioId,
    });
    await documento(ctx, id, {
      tipo: 'ART',
      ayudanteId: a.id,
      vencimiento: '2099-12-31',
      cargadoPor: adm.usuarioId,
    });
    await barrerEl(masDias(vence, -15), [id]);
    await barrerEl(masDias(vence, 1), [id]);
    await new Promise((ok) => setTimeout(ok, 300));
    expect(avisos(id)).toHaveLength(antes);
    expect(await marcas(c.art.id)).toEqual({
      d30: true,
      d15: false,
      dia: false,
      vencido: false,
    });
  });

  it('al vencer, con tareas por delante avisa a la Arquitecta con obra, tarea e inicio, sin tocar las tareas; el ayudante vencido no genera email (CA-3.2, H16)', async () => {
    const o = await tareas.obraAsignada();
    const usuarioId = o.contratista.usuarioId;
    const legajo = await api.legajoDe(usuarioId);
    // Un turno por delante en su tarea asignada (cronograma, 006).
    await ctx.prisma.ocupacionTarea.create({
      data: {
        tareaId: o.tareaId,
        fecha: new Date(`${LUNES}T00:00:00Z`),
        turno: 'M',
        horas: '4',
        obraId: o.obra.id,
        contratistaId: usuarioId,
      },
    });
    const vence = diaArgentina(1);
    const art = await documento(ctx, legajo.id, {
      tipo: 'SEGURO_RC',
      vencimiento: vence,
      cargadoPor: adm.usuarioId,
    });
    const a = await ayudante(ctx, legajo.id, {
      cargadoPor: adm.usuarioId,
      nombre: 'Vencido Ayudante',
      art: vence,
    });
    const artAyudante = await ctx.prisma.documentoLegajo.findFirstOrThrow({
      where: { ayudanteId: a.id, actual: true },
    });
    const antes = await ctx.prisma.tarea.findUniqueOrThrow({
      where: { id: o.tareaId },
    });

    const despues = masDias(vence, 1);
    await barrerEl(despues, [legajo.id]);
    const aviso = await esperarA(async () =>
      avisos(legajo.id, 'CONTRATISTA_NO_HABILITADO').find(
        (m) => m.para === arq.email,
      ),
    );
    expect(aviso.datos).toMatchObject({
      contratista: 'Nombre Apellido',
      documento: 'Seguro de responsabilidad civil',
      legajoId: legajo.id,
      tareas: [{ obra: o.obra.nombre, tarea: antes.titulo, inicio: LUNES }],
    });
    expect(avisos(legajo.id, 'CONTRATISTA_NO_HABILITADO')).toHaveLength(1);
    expect((await marcas(art.id)).vencido).toBe(true);
    expect((await marcas(artAyudante.id)).vencido).toBe(true);
    await barrerEl(despues, [legajo.id]);
    await new Promise((ok) => setTimeout(ok, 300));
    expect(avisos(legajo.id, 'CONTRATISTA_NO_HABILITADO')).toHaveLength(1);
    expect(
      avisos(legajo.id).filter((m) => m.datos.persona === 'Vencido Ayudante'),
    ).toEqual([]);

    // Nada cambia solo: la tarea sigue igual y el contratista, no habilitado.
    const t = await ctx.prisma.tarea.findUniqueOrThrow({
      where: { id: o.tareaId },
    });
    expect([t.estado, t.contratistaPrevistoId, t.version]).toEqual([
      antes.estado,
      antes.contratistaPrevistoId,
      antes.version,
    ]);
    const sesion = await iniciarSesion(ctx, adm.email);
    const l = await api.get(`/legajos/${legajo.id}`, sesion);
    expect(l.status, JSON.stringify(l.body)).toBe(200);
    expect(l.body).toMatchObject({
      habilitado: false,
      motivos: ['SEGURO_VENCIDO'],
    });
  });

  it('cambio de CBU: aviso a Administración con la cuenta enmascarada y el resultado al titular (H17)', async () => {
    const u = await crearUsuario(ctx, { perfil: 'CONTRATISTA' });
    const legajo = await api.legajoDe(u.id);
    const s = await iniciarSesion(ctx, u.email);
    const pedir = () =>
      api.post(
        '/mi-legajo/cambios-cbu',
        { id: randomUUID(), cbu: NUEVO_CBU },
        s,
      );

    const p = await pedir();
    expect(p.status, JSON.stringify(p.body)).toBe(201);
    const pendiente = await esperarA(async () =>
      avisos(legajo.id, 'CAMBIO_CBU_PENDIENTE').find(
        (m) => m.para === adm.email,
      ),
    );
    expect(pendiente.datos).toMatchObject({
      titular: 'Nombre Apellido',
      cuentaNueva: `****${NUEVO_CBU.slice(-4)}`,
    });
    expect(JSON.stringify(pendiente.datos)).not.toContain(NUEVO_CBU);
    expect(JSON.stringify(pendiente.datos)).not.toContain(DATOS_LEGAJO.cbu);

    const r = await api.post(
      `/cambios-cbu/${p.body.id}/rechazar`,
      { motivo: 'La cuenta no es del titular' },
      adm,
    );
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const rechazo = await esperarA(async () =>
      ctx.dobles.notificador
        .de(u.email, 'CAMBIO_CBU_RECHAZADO')
        .find((m) => m.datos.legajoId === legajo.id),
    );
    expect(rechazo.datos).toMatchObject({
      motivo: 'La cuenta no es del titular',
    });

    const p2 = await pedir();
    expect(p2.status, JSON.stringify(p2.body)).toBe(201);
    const ok = await api.post(`/cambios-cbu/${p2.body.id}/confirmar`, {}, adm);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const confirmado = await esperarA(async () =>
      ctx.dobles.notificador
        .de(u.email, 'CAMBIO_CBU_CONFIRMADO')
        .find((m) => m.datos.legajoId === legajo.id),
    );
    expect(JSON.stringify(confirmado.datos)).not.toContain(NUEVO_CBU);
  });
});
