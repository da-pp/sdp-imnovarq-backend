// T005 (spec 005, RF-2): la ficha técnica se edita (solo la Arquitecta), cada
// cambio queda en el historial y cada perfil ve lo que le toca.
import { randomUUID } from 'node:crypto';
import { type Contexto, crearAppDePrueba } from './apoyo/app-de-prueba.js';
import { crearUsuario } from './apoyo/datos.js';
import { apiObras } from './apoyo/obras.js';
import { iniciarSesion, type Sesion, sesionComo } from './apoyo/sesion.js';
import { PNG } from './apoyo/cobros.js';
import {
  TAREAS_ASIGNADAS,
  type TareasAsignadasPort,
} from '../../src/modules/obras/puertos/puertos.js';

const API = '/api/v1';

describe('Ficha técnica (RF-2)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let adm: Sesion;
  let api: ReturnType<typeof apiObras>;
  let obraId: string;
  let cliente: Sesion;

  const get = (s: Sesion, ruta: string) =>
    ctx.http().get(`${API}${ruta}`).set(s.auth);
  const patch = (s: Sesion, ruta: string, datos: object) =>
    ctx.http().patch(`${API}${ruta}`).set(s.auth).send(datos);

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiObras(ctx, arq, adm);
    const o = await api.obraCreada({
      piso: '3',
      ascensor: true,
      superficieTotal: '80.00',
      servicios: { agua: true, luz: true, gas: true },
    });
    obraId = o.obra.id;
    cliente = o.cliente;
  });

  afterAll(async () => {
    await ctx?.cerrar();
  });

  it('la Arquitecta ve la ficha prellenada (CA-2.2)', async () => {
    const r = await get(arq, `/obras/${obraId}/ficha-tecnica`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({
      obraId,
      direccion: 'Av. Cabildo 1234, Belgrano',
      tipoInmueble: 'CASA',
      piso: '3',
      ascensor: true,
      superficieTotal: '80.00',
      superficieIntervenir: null,
      servicios: { agua: true, luz: true, gas: true },
      horariosPermitidos: [],
      reglamento: {},
      gremios: [],
      permisos: [],
      mesesGarantia: 12,
      fotos: [],
      adjuntos: [],
    });
  });

  it('edita y cada campo cambiado queda en el historial (CA-2.1, CA-2.4)', async () => {
    const r = await patch(arq, `/obras/${obraId}/ficha-tecnica`, {
      superficieTotal: '82.5',
      piso: '3',
      horariosPermitidos: [
        {
          dias: ['LUN', 'MAR', 'MIE', 'JUE', 'VIE'],
          desde: '08:00',
          hasta: '17:00',
        },
      ],
      reglamento: {
        ruido: 'De 9 a 13 y de 15 a 18',
        ascensor: 'Solo el de servicio',
      },
      gremios: ['Albañilería', 'Electricidad'],
      permisos: [{ descripcion: 'Permiso del consorcio', otorgado: false }],
      mesesGarantia: 6,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({
      superficieTotal: '82.50',
      piso: '3',
      gremios: ['Albañilería', 'Electricidad'],
      mesesGarantia: 6,
    });

    const h = await get(arq, `/obras/${obraId}/ficha-tecnica/historial`);
    expect(h.status).toBe(200);
    // piso no cambió: no se registra.
    expect(h.body.map((c: { campo: string }) => c.campo).sort()).toEqual([
      'gremios',
      'horariosPermitidos',
      'mesesGarantia',
      'permisos',
      'reglamento',
      'superficieTotal',
    ]);
    expect(
      h.body.find((c: { campo: string }) => c.campo === 'superficieTotal'),
    ).toMatchObject({
      antes: '80.00',
      despues: '82.50',
      usuarioId: arq.usuarioId,
    });
    expect(
      h.body.find((c: { campo: string }) => c.campo === 'mesesGarantia'),
    ).toMatchObject({ antes: 12, despues: 6 });
  });

  it('rechaza datos inválidos sin cambiar nada', async () => {
    for (const datos of [
      { superficieTotal: '-1' },
      {
        horariosPermitidos: [{ dias: ['LUN'], desde: '18:00', hasta: '08:00' }],
      },
      { mesesGarantia: -1 },
      { obraId: 'x' },
    ]) {
      const r = await patch(arq, `/obras/${obraId}/ficha-tecnica`, datos);
      expect(r.status, JSON.stringify(datos)).toBe(400);
    }
  });

  it('adjunta un archivo y la Arquitecta lo descarga (CA-2.1)', async () => {
    const r = await ctx
      .http()
      .post(`${API}/obras/${obraId}/ficha-tecnica/adjuntos`)
      .set(arq.auth)
      .attach('archivo', PNG, {
        filename: 'plano.png',
        contentType: 'image/png',
      });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const f = await get(arq, `/obras/${obraId}/ficha-tecnica`);
    expect(f.body.adjuntos).toEqual([
      expect.objectContaining({ id: r.body.id, nombre: 'plano.png' }),
    ]);
    const d = await get(
      arq,
      `/obras/${obraId}/ficha-tecnica/archivos/${r.body.id}`,
    );
    expect(d.status).toBe(200);
    expect(d.headers['content-type']).toContain('image/png');
  });

  it('el adjunto queda en el historial (CA-2.4, T032)', async () => {
    const h = await get(arq, `/obras/${obraId}/ficha-tecnica/historial`);
    expect(h.body[0]).toMatchObject({
      campo: 'adjuntos',
      antes: null,
      despues: expect.objectContaining({ nombre: 'plano.png' }),
      usuarioId: arq.usuarioId,
    });
  });

  it('Administración no ve ni descarga las fotos del relevamiento (permisos.md, T030)', async () => {
    const { presupuestoId } = await ctx.prisma.obra.findUniqueOrThrow({
      where: { id: obraId },
    });
    const { relevamientoId } = await ctx.prisma.presupuesto.findUniqueOrThrow({
      where: { id: presupuestoId },
    });
    const foto = await ctx.prisma.archivo.create({
      data: {
        entidad: 'relevamiento',
        entidadId: relevamientoId!,
        storageKey: `pruebas/${randomUUID()}`,
        nombre: 'living.jpg',
        mime: 'image/jpeg',
        bytes: 10,
        subidoPorId: arq.usuarioId,
      },
    });
    const a = await get(arq, `/obras/${obraId}/ficha-tecnica`);
    expect(a.body.fotos.map((x: { id: string }) => x.id)).toContain(foto.id);
    const d = await get(adm, `/obras/${obraId}/ficha-tecnica`);
    expect(d.status).toBe(200);
    expect(d.body.fotos).toEqual([]);
    expect(d.body.adjuntos.length).toBeGreaterThan(0);
    expect(
      (await get(adm, `/obras/${obraId}/ficha-tecnica/archivos/${foto.id}`))
        .status,
    ).toBe(404);
  });

  it('Administración lee pero no edita', async () => {
    expect((await get(adm, `/obras/${obraId}/ficha-tecnica`)).status).toBe(200);
    const r = await patch(adm, `/obras/${obraId}/ficha-tecnica`, { piso: '4' });
    expect(r.status).toBe(403);
  });

  it('el diseñador ve la ficha completa solo de sus obras', async () => {
    const dis = await crearUsuario(ctx, { perfil: 'DISENADOR' });
    const s = await iniciarSesion(ctx, dis.email);
    expect((await get(s, `/obras/${obraId}/ficha-tecnica`)).status).toBe(404);
    await ctx.prisma.obra.update({
      where: { id: obraId },
      data: { disenadorId: dis.id, tieneDiseno: true },
    });
    const r = await get(s, `/obras/${obraId}/ficha-tecnica`);
    expect(r.status).toBe(200);
    expect(r.body.superficieTotal).toBe('82.50');
    expect(
      (await get(s, `/obras/${obraId}/ficha-tecnica/historial`)).status,
    ).toBe(200);
  });

  it('el contratista ve solo dirección, horarios y reglamento de obras donde tiene tareas', async () => {
    const cont = await crearUsuario(ctx, { perfil: 'CONTRATISTA' });
    const s = await iniciarSesion(ctx, cont.email);
    expect((await get(s, `/obras/${obraId}/ficha-tecnica`)).status).toBe(404);
    const tareas = ctx.app.get<TareasAsignadasPort>(TAREAS_ASIGNADAS);
    const espia = vi
      .spyOn(tareas, 'obrasDeContratista')
      .mockImplementation((id) =>
        Promise.resolve(id === cont.id ? [obraId] : []),
      );
    try {
      const r = await get(s, `/obras/${obraId}/ficha-tecnica`);
      expect(r.status).toBe(200);
      expect(Object.keys(r.body).sort()).toEqual([
        'direccion',
        'horariosPermitidos',
        'obraId',
        'reglamento',
      ]);
      expect(
        (await get(s, `/obras/${obraId}/ficha-tecnica/historial`)).status,
      ).toBe(403);
    } finally {
      espia.mockRestore();
    }
  });

  it('el cliente no ve la ficha técnica (ve el resumen de su obra) y Sistema no tiene acceso', async () => {
    expect((await get(cliente, `/obras/${obraId}/ficha-tecnica`)).status).toBe(
      403,
    );
    const sis = await sesionComo(ctx, 'SISTEMA');
    const r = await get(sis, `/obras/${obraId}/ficha-tecnica`);
    expect(r.status).toBe(403);
    expect(r.body.codigo).toBe('SIN_PERMISO');
  });

  it('con la obra cancelada la ficha no se edita ni se le adjunta (T032)', async () => {
    const o = await api.obraCreada();
    await ctx.prisma.obra.update({
      where: { id: o.obra.id },
      data: { estado: 'CANCELADA' },
    });
    const r = await patch(arq, `/obras/${o.obra.id}/ficha-tecnica`, {
      piso: '9',
    });
    expect(r.status).toBe(409);
    expect(r.body.codigo).toBe('TRANSICION_INVALIDA');
    const a = await ctx
      .http()
      .post(`${API}/obras/${o.obra.id}/ficha-tecnica/adjuntos`)
      .set(arq.auth)
      .attach('archivo', PNG, { filename: 'x.png', contentType: 'image/png' });
    expect(a.status).toBe(409);
    expect((await get(arq, `/obras/${o.obra.id}/ficha-tecnica`)).status).toBe(
      200,
    );
  });

  it('una obra que no existe es 404', async () => {
    const r = await get(
      arq,
      `/obras/00000000-0000-4000-8000-000000000000/ficha-tecnica`,
    );
    expect(r.status).toBe(404);
  });
});
