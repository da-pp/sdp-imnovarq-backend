// T006 (spec 005, RF-3): el diseñador es opcional; sin él la obra es "sin
// diseño". Al asignarlo se lo notifica y la obra entra en su alcance.
import { type Contexto, crearAppDePrueba } from './apoyo/app-de-prueba.js';
import { crearUsuario } from './apoyo/datos.js';
import { apiObras } from './apoyo/obras.js';
import { iniciarSesion, type Sesion, sesionComo } from './apoyo/sesion.js';
import {
  TAREAS_ASIGNADAS,
  type TareasAsignadasPort,
} from '../../src/modules/obras/puertos/puertos.js';

const API = '/api/v1';

describe('Equipo de la obra (RF-3)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let adm: Sesion;
  let api: ReturnType<typeof apiObras>;
  let obraId: string;

  const get = (s: Sesion, ruta: string) =>
    ctx.http().get(`${API}${ruta}`).set(s.auth);
  const patch = (s: Sesion, datos: object) =>
    ctx.http().patch(`${API}/obras/${obraId}`).set(s.auth).send(datos);

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiObras(ctx, arq, adm);
    obraId = (await api.obraCreada()).obra.id;
  });

  afterAll(async () => {
    await ctx?.cerrar();
  });

  it('una obra nueva es sin diseño y sin equipo (CA-3.1)', async () => {
    const r = await get(arq, `/obras/${obraId}/equipo`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toEqual({
      disenador: null,
      tieneDiseno: false,
      contratistas: [],
    });
  });

  it('asigna un diseñador: tiene diseño, se lo notifica y ve la obra (CA-3.1, CA-3.3)', async () => {
    const dis = await crearUsuario(ctx, { perfil: 'DISENADOR' });
    const s = await iniciarSesion(ctx, dis.email);
    expect((await get(s, `/obras/${obraId}/ficha-tecnica`)).status).toBe(404);

    const r = await patch(arq, { disenadorId: dis.id });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({
      id: obraId,
      disenadorId: dis.id,
      tieneDiseno: true,
    });
    expect(
      ctx.dobles.notificador.enviados.filter(
        (m) => m.tipo === 'OBRA_ASIGNADA' && m.para === dis.email,
      ),
    ).toEqual([
      expect.objectContaining({
        datos: expect.objectContaining({
          obraId,
          nombre: 'Casa Belgrano',
          rol: 'DISENADOR',
        }),
      }),
    ]);
    expect((await get(s, `/obras/${obraId}/ficha-tecnica`)).status).toBe(200);

    const equipo = await get(arq, `/obras/${obraId}/equipo`);
    expect(equipo.body).toMatchObject({
      tieneDiseno: true,
      disenador: { id: dis.id, nombre: 'Nombre', apellido: 'Apellido' },
    });

    // Reasignar al mismo no vuelve a avisar.
    await patch(arq, { disenadorId: dis.id });
    expect(
      ctx.dobles.notificador.enviados.filter(
        (m) => m.tipo === 'OBRA_ASIGNADA' && m.para === dis.email,
      ),
    ).toHaveLength(1);

    // Quitarlo: vuelve a ser sin diseño y deja de verla.
    const sin = await patch(arq, { disenadorId: null });
    expect(sin.body).toMatchObject({ disenadorId: null, tieneDiseno: false });
    expect((await get(s, `/obras/${obraId}/ficha-tecnica`)).status).toBe(404);
  });

  it('solo un diseñador activo puede ser el diseñador', async () => {
    const cont = await crearUsuario(ctx, { perfil: 'CONTRATISTA' });
    const inactivo = await crearUsuario(ctx, {
      perfil: 'DISENADOR',
      estado: 'BAJA',
    });
    for (const disenadorId of [
      cont.id,
      inactivo.id,
      '00000000-0000-4000-8000-000000000000',
    ]) {
      const r = await patch(arq, { disenadorId });
      expect(r.status, disenadorId).toBe(400);
      expect(r.body.codigo).toBe('VALIDACION');
    }
  });

  it('cambia el nombre (CA-1.1, editable)', async () => {
    const r = await patch(arq, { nombre: '  Casa de Ana  ' });
    expect(r.body.nombre).toBe('Casa de Ana');
    expect((await patch(arq, { nombre: '' })).status).toBe(400);
  });

  it('cada edición sube la versión de la obra: un inicio con la versión vieja se rechaza (T032)', async () => {
    const { version } = await ctx.prisma.obra.findUniqueOrThrow({
      where: { id: obraId },
    });
    const r = await patch(arq, { nombre: 'Casa de Ana II' });
    expect(r.body.version).toBe(version + 1);
    const i = await ctx
      .http()
      .post(`${API}/obras/${obraId}/iniciar`)
      .set(arq.auth)
      .send({ version });
    expect(i.body.codigo).toBe('OBRA_MODIFICADA');
  });

  it('los contratistas salen de sus tareas (CA-3.2)', async () => {
    const cont = await crearUsuario(ctx, { perfil: 'CONTRATISTA' });
    const tareas = ctx.app.get<TareasAsignadasPort>(TAREAS_ASIGNADAS);
    const espia = vi.spyOn(tareas, 'contratistas').mockResolvedValue([cont.id]);
    try {
      const r = await get(arq, `/obras/${obraId}/equipo`);
      expect(r.body.contratistas).toEqual([
        { id: cont.id, nombre: 'Nombre', apellido: 'Apellido' },
      ]);
    } finally {
      espia.mockRestore();
    }
  });

  it('solo la Arquitecta arma el equipo; Administración lo ve', async () => {
    expect((await patch(adm, { nombre: 'X' })).status).toBe(403);
    expect((await get(adm, `/obras/${obraId}/equipo`)).status).toBe(200);
  });

  it('una obra cancelada no se edita', async () => {
    await ctx.prisma.obra.update({
      where: { id: obraId },
      data: { estado: 'CANCELADA' },
    });
    const r = await patch(arq, { nombre: 'Otra' });
    expect(r.status).toBe(409);
    expect(r.body.codigo).toBe('TRANSICION_INVALIDA');
  });
});
