// Spec 011, T006: reintegros de caja chica (RF-4). Administración reintegra
// gastos Aprobado del fondo por la suma exacta (H6), con comprobante; ni otro
// estado ni otro fondo; un gasto se reintegra una sola vez, también con
// pedidos simultáneos; idempotente por id; email al responsable (H8).
import { randomUUID } from 'node:crypto';
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { apiCajaChica, type Gasto } from './apoyo/caja-chica.js';
import { crearUsuario } from './apoyo/datos.js';
import { diaArgentina } from './apoyo/legajos.js';
import { iniciarSesion, type Sesion, sesionComo } from './apoyo/sesion.js';
import { EVENTOS_CAJA_CHICA } from '../../src/modules/caja-chica/eventos.js';

describe('Caja chica: reintegros (RF-4)', () => {
  let ctx: Contexto;
  let adm: Sesion;
  let arq: Sesion;
  let api: ReturnType<typeof apiCajaChica>;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    arq = await sesionComo(ctx, 'ARQUITECTA');
    api = apiCajaChica(ctx, arq, adm);
  });
  afterAll(() => ctx?.cerrar());

  const disenador = async () => {
    const usuario = await crearUsuario(ctx, { perfil: 'DISENADOR' });
    return { usuario, sesion: await iniciarSesion(ctx, usuario.email) };
  };

  /** Obra con fondo de $ 10.000 y un Diseñador responsable. */
  const conFondo = async () => {
    const obra = await api.obraNueva();
    const d = await disenador();
    const f = await api.fondo({ obraId: obra.id, responsableId: d.usuario.id });
    const gasto = async (monto: string, aprobar = true) => {
      const g = await api.cargarGasto(f.fondo.id, obra.id, d.sesion, {
        monto,
      });
      if (g.status !== 201) throw new Error(JSON.stringify(g.body));
      if (aprobar) {
        const a = await api.aprobar(g.body.gasto.id);
        if (a.status !== 200) throw new Error(JSON.stringify(a.body));
      }
      return g.body.gasto as Gasto;
    };
    return { obra, d, fondoId: f.fondo.id, gasto };
  };

  it('reintegra varios gastos por la suma exacta: Reintegrado, saldo arriba, auditoría, evento y email (CA-4.1, CA-4.2, H6, H8)', async () => {
    const { obra, d, fondoId, gasto } = await conFondo();
    const g1 = await gasto('1200.40');
    const g2 = await gasto('300.10');
    const id = randomUUID();
    const comprobanteId = await api.subirComprobante(obra.id);
    const cuerpo = {
      id,
      medio: 'EFECTIVO' as const,
      fecha: diaArgentina(-1),
      comprobanteId,
    };
    const r = await api.reintegrar(fondoId, obra.id, [g2.id, g1.id], cuerpo);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.reintegro).toEqual({
      id,
      monto: '1500.50',
      medio: 'EFECTIVO',
      fecha: diaArgentina(-1),
      gastoIds: [g1.id, g2.id].sort(),
      registradoPor: expect.objectContaining({ id: adm.usuarioId }),
      tieneComprobante: true,
    });
    expect(r.body.resumen).toMatchObject({
      reintegrado: '1500.50',
      porReintegrar: '0.00',
      saldo: '10000.00',
      gastado: expect.objectContaining({
        REINTEGRADO: '1500.50',
        total: '1500.50',
      }),
    });

    const rend = await api.rendicion(obra.id, d.sesion);
    for (const g of rend.body.gastos as Gasto[])
      expect(g).toMatchObject({ estado: 'REINTEGRADO', reintegroId: id });
    expect(rend.body.reintegros).toEqual([
      expect.objectContaining({ id, monto: '1500.50' }),
    ]);
    // CA-4.2: la lista muestra el saldo por obra.
    const lista = (await api.get('/caja-chica', adm)).body as {
      id: string;
      resumen: { saldo: string; reintegrado: string };
    }[];
    expect(lista.find((x) => x.id === fondoId)?.resumen).toMatchObject({
      saldo: '10000.00',
      reintegrado: '1500.50',
    });

    expect((await api.auditoria(id))[0]).toMatchObject({
      accion: 'CAJA_CHICA_REINTEGRO_REGISTRADO',
      entidad: 'reintegro-caja-chica',
      usuarioId: adm.usuarioId,
      obraId: obra.id,
    });
    const evento = await esperarA(async () =>
      ctx.publicados.find(
        (e) =>
          e.topic === EVENTOS_CAJA_CHICA.reintegroRegistrado &&
          (e.payload as { reintegroId: string }).reintegroId === id,
      ),
    );
    expect(evento.payload).toEqual({ reintegroId: id });
    const mail = await esperarA(async () =>
      ctx.dobles.notificador
        .de(d.usuario.email, 'REINTEGRO_CAJA_CHICA_REGISTRADO')
        .at(-1),
    );
    expect(mail.datos).toMatchObject({
      destinatario: d.usuario.nombre,
      obra: obra.nombre,
      obraId: obra.id,
      monto: '1500.50',
      medio: 'EFECTIVO',
      fecha: diaArgentina(-1),
      gastos: 2,
    });

    // Idempotente por id: mismo cuerpo 200; otro cuerpo 409 ID_EN_USO.
    const otra = await api.reintegrar(fondoId, obra.id, [g1.id, g2.id], cuerpo);
    expect(otra.status, JSON.stringify(otra.body)).toBe(200);
    expect(otra.body.reintegro.id).toBe(id);
    esProblema(
      await api.reintegrar(fondoId, obra.id, [g1.id, g2.id], {
        ...cuerpo,
        medio: 'TRANSFERENCIA',
      }),
      409,
      'ID_EN_USO',
    );
    expect(
      await ctx.prisma.reintegroCajaChica.count({ where: { fondoId } }),
    ).toBe(1);

    // El comprobante del reintegro se descarga con el alcance del fondo.
    const ruta = `/caja-chica/reintegros/${id}/comprobante`;
    for (const s of [adm, arq, d.sesion])
      expect((await api.get(ruta, s)).status).toBe(200);
    esProblema(
      await api.get(ruta, (await disenador()).sesion),
      404,
      'NO_ENCONTRADO',
    );
  });

  it('solo gastos Aprobado: Cargado, Rechazado o ya Reintegrado dan 409 (CA-4.1, CA-3.2)', async () => {
    const { obra, fondoId, gasto } = await conFondo();
    const cargado = await gasto('100.00', false);
    const rechazado = await gasto('100.00', false);
    expect((await api.rechazar(rechazado.id, 'No')).status).toBe(200);
    const aprobado = await gasto('100.00');

    for (const g of [cargado, rechazado])
      esProblema(
        await api.reintegrar(fondoId, obra.id, [aprobado.id, g.id]),
        409,
        'TRANSICION_INVALIDA',
      );
    // Nada cambió con el rechazo.
    expect(
      (
        await ctx.prisma.gastoCajaChica.findUniqueOrThrow({
          where: { id: aprobado.id },
        })
      ).estado,
    ).toBe('APROBADO');

    expect((await api.reintegrar(fondoId, obra.id, [aprobado.id])).status).toBe(
      201,
    );
    esProblema(
      await api.reintegrar(fondoId, obra.id, [aprobado.id]),
      409,
      'TRANSICION_INVALIDA',
    );
  });

  it('gasto de otro fondo 422; inexistente 404; forma y comprobante (CA-4.1, H7)', async () => {
    const a = await conFondo();
    const b = await conFondo();
    const ga = await a.gasto('100.00');
    const gb = await b.gasto('100.00');
    esProblema(
      await api.reintegrar(a.fondoId, a.obra.id, [ga.id, gb.id]),
      422,
      'GASTOS_DE_OTRO_FONDO',
    );
    esProblema(
      await api.reintegrar(a.fondoId, a.obra.id, [ga.id, randomUUID()]),
      404,
      'NO_ENCONTRADO',
    );
    esProblema(
      await api.reintegrar(randomUUID(), a.obra.id, [ga.id]),
      404,
      'NO_ENCONTRADO',
    );
    // Comprobante de otra obra, inexistente o sin comprobante.
    esProblema(
      await api.reintegrar(a.fondoId, a.obra.id, [ga.id], {
        comprobanteId: await api.subirComprobante(b.obra.id),
      }),
      422,
      'COMPROBANTE_INVALIDO',
    );
    esProblema(
      await api.reintegrar(a.fondoId, a.obra.id, [ga.id], {
        comprobanteId: randomUUID(),
      }),
      422,
      'COMPROBANTE_INVALIDO',
    );
    const ruta = `/caja-chica/fondos/${a.fondoId}/reintegros`;
    const base = {
      id: randomUUID(),
      gastoIds: [ga.id],
      medio: 'TRANSFERENCIA',
      fecha: diaArgentina(),
      comprobanteId: await api.subirComprobante(a.obra.id),
    };
    const { comprobanteId: _c, ...sinComprobante } = base;
    for (const cuerpo of [
      sinComprobante,
      { ...base, gastoIds: [] },
      { ...base, gastoIds: [ga.id, ga.id] },
      { ...base, medio: 'CHEQUE' },
      { ...base, fecha: diaArgentina(1) },
      { ...base, monto: '100.00' },
    ])
      esProblema(await api.post(ruta, cuerpo, adm), 400, 'VALIDACION');
  });

  it('solo Administración reintegra (CA-4.1)', async () => {
    const { obra, d, fondoId, gasto } = await conFondo();
    const g = await gasto('100.00');
    const comprobanteId = await api.subirComprobante(obra.id);
    for (const s of [arq, d.sesion, await sesionComo(ctx, 'CONTRATISTA')])
      esProblema(
        await api.reintegrar(fondoId, obra.id, [g.id], { comprobanteId }, s),
        403,
        'SIN_PERMISO',
      );
  });

  it('dos reintegros simultáneos del mismo gasto dejan uno (plan §10)', async () => {
    const { obra, fondoId, gasto } = await conFondo();
    const g1 = await gasto('100.00');
    const g2 = await gasto('200.00');
    const [c1, c2] = await Promise.all([
      api.subirComprobante(obra.id),
      api.subirComprobante(obra.id),
    ]);
    const rs = await Promise.all([
      api.reintegrar(fondoId, obra.id, [g1.id, g2.id], { comprobanteId: c1 }),
      api.reintegrar(fondoId, obra.id, [g2.id, g1.id], { comprobanteId: c2 }),
    ]);
    expect(rs.map((x) => x.status).sort((a, b) => a - b)).toEqual([201, 409]);
    expect(rs.find((x) => x.status === 409)!.body.codigo).toBe(
      'TRANSICION_INVALIDA',
    );
    expect(
      await ctx.prisma.reintegroCajaChica.count({ where: { fondoId } }),
    ).toBe(1);
    expect((await api.rendicion(obra.id, adm)).body.resumen.reintegrado).toBe(
      '300.00',
    );
  });

  it('con la obra cancelada o cerrada se reintegra (CA-3.3); sin email si Administración es la responsable (H8)', async () => {
    for (const estado of [
      'CANCELADA',
      'CERRADA',
      'FINALIZADA',
      'EN_GARANTIA',
    ] as const) {
      const { obra, fondoId, gasto } = await conFondo();
      const g = await gasto('100.00');
      const comprobanteId = await api.subirComprobante(obra.id);
      await api.forzarEstado(obra.id, estado);
      const r = await api.reintegrar(fondoId, obra.id, [g.id], {
        comprobanteId,
      });
      expect(r.status, `${estado} ${JSON.stringify(r.body)}`).toBe(201);
    }

    const obra = await api.obraNueva();
    const f = await api.fondo({
      obraId: obra.id,
      responsableId: adm.usuarioId,
    });
    const g = await api.cargarGasto(f.fondo.id, obra.id, adm);
    expect((await api.aprobar(g.body.gasto.id)).status).toBe(200);
    const admEmail = (
      await ctx.prisma.usuario.findUniqueOrThrow({
        where: { id: adm.usuarioId },
      })
    ).email;
    const r = await api.reintegrar(f.fondo.id, obra.id, [g.body.gasto.id]);
    expect(r.status).toBe(201);
    await esperarA(async () =>
      ctx.publicados.find(
        (e) =>
          (e.payload as { reintegroId?: string }).reintegroId ===
          r.body.reintegro.id,
      ),
    );
    await new Promise((ok) => setTimeout(ok, 300));
    expect(
      ctx.dobles.notificador.de(admEmail, 'REINTEGRO_CAJA_CHICA_REGISTRADO'),
    ).toEqual([]);
  });
});
