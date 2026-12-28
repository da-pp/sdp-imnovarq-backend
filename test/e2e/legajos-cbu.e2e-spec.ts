// Spec 010, T012 (parte CBU): el contratista edita solo el nombre de fantasía
// (CA-4.1) y pide cambios de CBU que Administración confirma o rechaza (CA-4.2,
// regla 3), con auditoría enmascarada (regla 5).
import { randomUUID } from 'node:crypto';
import { EVENTOS_LEGAJOS } from '../../src/modules/legajos/eventos.js';
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { crearUsuario } from './apoyo/datos.js';
import { apiLegajos, DATOS_LEGAJO } from './apoyo/legajos.js';
import { apiPagosContratistas } from './apoyo/pagos-contratistas.js';
import { iniciarSesion, type Sesion, sesionComo } from './apoyo/sesion.js';
import { apiTareas } from './apoyo/tareas.js';

const NUEVO_CBU = '0170099240000001234563';
const OTRO_CBU = '0072000140000001234563';

describe('Mi legajo y cambios de CBU (RF-4)', () => {
  let ctx: Contexto;
  let adm: Sesion;
  let api: ReturnType<typeof apiLegajos>;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiLegajos(ctx);
  });
  afterAll(() => ctx?.cerrar());

  const contratista = async () => {
    const usuario = await crearUsuario(ctx, { perfil: 'CONTRATISTA' });
    const legajo = await api.legajoDe(usuario.id);
    return { usuario, legajo, sesion: await iniciarSesion(ctx, usuario.email) };
  };

  const pedir = (s: Sesion, cuerpo: object) =>
    api.post('/mi-legajo/cambios-cbu', { id: randomUUID(), ...cuerpo }, s);

  it('mi legajo: lo veo completo, sin calificación; edito solo el nombre de fantasía (CA-4.1)', async () => {
    const c = await contratista();
    const r = await api.get('/mi-legajo', c.sesion);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({
      id: c.legajo.id,
      dni: DATOS_LEGAJO.dni,
      cbu: DATOS_LEGAJO.cbu,
      cambioCbuPendiente: null,
    });
    expect(r.body).not.toHaveProperty('calificacion');

    const e = await api.patch(
      '/mi-legajo',
      { version: r.body.version, nombreFantasia: 'Pinturas Carlos' },
      c.sesion,
    );
    expect(e.status, JSON.stringify(e.body)).toBe(200);
    expect(e.body.nombreFantasia).toBe('Pinturas Carlos');
    for (const extra of [
      { cbu: NUEVO_CBU },
      { dni: '99999999' },
      { telefono: '+5491100000000' },
      { zona: 'Otra' },
    ])
      esProblema(
        await api.patch(
          '/mi-legajo',
          { version: e.body.version, nombreFantasia: 'X', ...extra },
          c.sesion,
        ),
        400,
        'VALIDACION',
      );
    esProblema(
      await api.patch(
        '/mi-legajo',
        { version: r.body.version, nombreFantasia: 'Vieja' },
        c.sesion,
      ),
      409,
      'LEGAJO_MODIFICADO',
    );
    const audit = await ctx.prisma.registroAuditoria.findFirst({
      where: { accion: 'LEGAJO_EDITADO', entidadId: c.legajo.id },
    });
    expect(audit?.detalle).toEqual({ campos: ['nombreFantasia'] });
  });

  it('el diseñador lee su legajo pero no lo edita; Administración no tiene "mi legajo"', async () => {
    const u = await crearUsuario(ctx, { perfil: 'DISENADOR' });
    const s = await iniciarSesion(ctx, u.email);
    const r = await api.get('/mi-legajo', s);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    esProblema(
      await api.patch('/mi-legajo', { version: 0, nombreFantasia: 'X' }, s),
      403,
      'SIN_PERMISO',
    );
    esProblema(await pedir(s, { cbu: NUEVO_CBU }), 403, 'SIN_PERMISO');
    esProblema(await api.get('/mi-legajo', adm), 403, 'SIN_PERMISO');
  });

  it('cambio de CBU: queda pendiente, el legajo no cambia, un segundo pedido da 409 y Administración lo confirma (CA-4.2)', async () => {
    const c = await contratista();
    const p = await pedir(c.sesion, { cbu: NUEVO_CBU });
    expect(p.status, JSON.stringify(p.body)).toBe(201);
    expect(p.body).toMatchObject({
      legajoId: c.legajo.id,
      estado: 'PENDIENTE',
      cbuAnterior: DATOS_LEGAJO.cbu,
      cbuNuevo: NUEVO_CBU,
      aliasNuevo: null,
    });
    const cambioId = p.body.id;

    // Hasta que se confirme, vale el CBU anterior.
    const mio = await api.get('/mi-legajo', c.sesion);
    expect(mio.body.cbu).toBe(DATOS_LEGAJO.cbu);
    expect(mio.body.cambioCbuPendiente).toMatchObject({
      id: cambioId,
      cbuNuevo: NUEVO_CBU,
    });

    // A lo sumo uno pendiente (H9), y Administración tampoco edita el CBU mientras tanto.
    esProblema(
      await pedir(c.sesion, { alias: 'otro.alias' }),
      409,
      'CAMBIO_CBU_PENDIENTE',
    );
    esProblema(
      await api.editar(c.legajo.id, { cbu: OTRO_CBU }, adm),
      409,
      'CAMBIO_CBU_PENDIENTE',
    );
    // Lo demás del legajo sí se edita.
    expect((await api.editar(c.legajo.id, { zona: 'Sur' }, adm)).status).toBe(
      200,
    );

    // Administración lo ve con los dos CBU completos.
    const lista = await api.get('/cambios-cbu?estado=PENDIENTE', adm);
    expect(lista.status, JSON.stringify(lista.body)).toBe(200);
    expect(
      lista.body.find((x: { id: string }) => x.id === cambioId),
    ).toMatchObject({
      legajoId: c.legajo.id,
      usuario: { id: c.usuario.id, nombre: c.usuario.nombre },
      cbuAnterior: DATOS_LEGAJO.cbu,
      cbuNuevo: NUEVO_CBU,
      estado: 'PENDIENTE',
    });
    const enDetalle = await api.get(`/legajos/${c.legajo.id}`, adm);
    expect(enDetalle.body.cambioCbuPendiente).toMatchObject({ id: cambioId });

    // El contratista no confirma.
    esProblema(
      await api.post(`/cambios-cbu/${cambioId}/confirmar`, {}, c.sesion),
      403,
      'SIN_PERMISO',
    );
    const ok = await api.post(`/cambios-cbu/${cambioId}/confirmar`, {}, adm);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body).toMatchObject({
      estado: 'CONFIRMADO',
      resueltoPor: adm.usuarioId,
    });
    const legajo = await ctx.prisma.legajo.findUniqueOrThrow({
      where: { id: c.legajo.id },
    });
    expect({ cbu: legajo.cbu, alias: legajo.aliasCbu }).toEqual({
      cbu: NUEVO_CBU,
      alias: null,
    });
    esProblema(
      await api.post(`/cambios-cbu/${cambioId}/confirmar`, {}, adm),
      409,
      'TRANSICION_INVALIDA',
    );

    // Auditoría enmascarada (regla 5).
    const audit = await ctx.prisma.registroAuditoria.findMany({
      where: {
        entidadId: cambioId,
        accion: { in: ['CBU_CAMBIO_SOLICITADO', 'CBU_CAMBIO_CONFIRMADO'] },
      },
    });
    expect(audit.map((a) => a.accion).sort()).toEqual([
      'CBU_CAMBIO_CONFIRMADO',
      'CBU_CAMBIO_SOLICITADO',
    ]);
    for (const a of audit)
      expect(a.detalle).toMatchObject({
        legajoId: c.legajo.id,
        cbuAnterior: '****5201',
        cbuNuevo: '****4563',
      });
    const texto = JSON.stringify(audit.map((a) => a.detalle));
    expect(texto).not.toContain(NUEVO_CBU);
    expect(texto).not.toContain(DATOS_LEGAJO.cbu);

    // Eventos con ids, sin datos sensibles.
    const eventos = await esperarA(async () => {
      const es = ctx.publicados.filter(
        (e) => (e.payload as { cambioId?: string }).cambioId === cambioId,
      );
      return es.length === 2 && es;
    });
    expect(eventos).toEqual(
      expect.arrayContaining([
        {
          topic: EVENTOS_LEGAJOS.cbuSolicitado,
          payload: { cambioId, legajoId: c.legajo.id },
        },
        {
          topic: EVENTOS_LEGAJOS.cbuResuelto,
          payload: {
            cambioId,
            legajoId: c.legajo.id,
            resultado: 'CONFIRMADO',
          },
        },
      ]),
    );

    // Resuelto el pedido, se puede pedir otro.
    expect((await pedir(c.sesion, { alias: 'nuevo.alias' })).status).toBe(201);
  });

  it('Administración rechaza con motivo; el legajo no cambia', async () => {
    const c = await contratista();
    const p = await pedir(c.sesion, {
      cbu: NUEVO_CBU,
      alias: 'mi.alias.nuevo',
    });
    expect(p.status, JSON.stringify(p.body)).toBe(201);
    esProblema(
      await api.post(`/cambios-cbu/${p.body.id}/rechazar`, {}, adm),
      400,
      'VALIDACION',
    );
    const r = await api.post(
      `/cambios-cbu/${p.body.id}/rechazar`,
      { motivo: 'El titular de la cuenta no coincide' },
      adm,
    );
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({
      estado: 'RECHAZADO',
      motivoRechazo: 'El titular de la cuenta no coincide',
    });
    const legajo = await ctx.prisma.legajo.findUniqueOrThrow({
      where: { id: c.legajo.id },
    });
    expect({ cbu: legajo.cbu, alias: legajo.aliasCbu }).toEqual({
      cbu: DATOS_LEGAJO.cbu,
      alias: null,
    });
    esProblema(
      await api.post(`/cambios-cbu/${p.body.id}/confirmar`, {}, adm),
      409,
      'TRANSICION_INVALIDA',
    );
    const audit = await ctx.prisma.registroAuditoria.findFirstOrThrow({
      where: { accion: 'CBU_CAMBIO_RECHAZADO', entidadId: p.body.id },
    });
    expect(JSON.stringify(audit.detalle)).not.toContain('mi.alias.nuevo');
    expect(audit.detalle).toMatchObject({ aliasNuevo: '****uevo' });
    const rechazados = await api.get('/cambios-cbu?estado=RECHAZADO', adm);
    expect(
      rechazados.body.some((x: { id: string }) => x.id === p.body.id),
    ).toBe(true);
  });

  it('el pedido valida el CBU y el alias, exige al menos uno y es idempotente por id', async () => {
    const c = await contratista();
    const malo = await pedir(c.sesion, { cbu: '2850590940090418135202' });
    esProblema(malo, 400, 'VALIDACION');
    expect(JSON.stringify(malo.body)).not.toContain('2850590940090418135202');
    esProblema(await pedir(c.sesion, {}), 400, 'VALIDACION');
    const cuerpo = { id: randomUUID(), alias: 'alias.idem' };
    const r1 = await api.post('/mi-legajo/cambios-cbu', cuerpo, c.sesion);
    expect(r1.status, JSON.stringify(r1.body)).toBe(201);
    const r2 = await api.post('/mi-legajo/cambios-cbu', cuerpo, c.sesion);
    expect(r2.status, JSON.stringify(r2.body)).toBe(200);
    expect(r2.body.id).toBe(cuerpo.id);
    // La lista y las acciones son de Administración.
    esProblema(await api.get('/cambios-cbu', c.sesion), 403, 'SIN_PERMISO');
    const arq = await sesionComo(ctx, 'ARQUITECTA');
    esProblema(await api.get('/cambios-cbu', arq), 403, 'SIN_PERMISO');
    esProblema(
      await api.post(`/cambios-cbu/${randomUUID()}/confirmar`, {}, adm),
      404,
      'NO_ENCONTRADO',
    );
  });

  // CA-4.2: "hasta entonces los pagos usan el CBU anterior".
  it('a pagar muestra la cuenta confirmada mientras el cambio está pendiente (CA-4.2)', async () => {
    const c = await contratista();
    const arq = await sesionComo(ctx, 'ARQUITECTA');
    const { obra } = await apiTareas(ctx, arq, adm).obraConCronograma();
    await apiPagosContratistas(ctx, adm).tareaAprobada(
      obra.id,
      c.usuario.id,
      '100.00',
    );
    const cuenta = async () =>
      (
        await api.get(
          `/pagos-contratistas/a-pagar?contratistaId=${c.usuario.id}`,
          adm,
        )
      ).body[0].cuenta;
    const p = await pedir(c.sesion, { cbu: NUEVO_CBU });
    expect(p.status, JSON.stringify(p.body)).toBe(201);
    expect(await cuenta()).toMatchObject({
      cbu: DATOS_LEGAJO.cbu,
      cambioPendiente: true,
    });
    const ok = await api.post(`/cambios-cbu/${p.body.id}/confirmar`, {}, adm);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(await cuenta()).toMatchObject({
      cbu: NUEVO_CBU,
      cambioPendiente: false,
    });
  });
});
