// Spec 011, T006: aprobación de gastos de caja chica (RF-3). Solo la
// Arquitecta aprueba o rechaza, con versión; rechazar exige motivo (H2) y avisa
// por email al responsable (H8); los finales no se mueven (CA-3.2); con la
// obra cancelada o cerrada se sigue aprobando y rechazando (CA-3.3).
import { randomUUID } from 'node:crypto';
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { apiCajaChica, type Gasto } from './apoyo/caja-chica.js';
import { crearUsuario } from './apoyo/datos.js';
import { iniciarSesion, type Sesion, sesionComo } from './apoyo/sesion.js';
import { EVENTOS_CAJA_CHICA } from '../../src/modules/caja-chica/eventos.js';

describe('Caja chica: aprobación de gastos (RF-3)', () => {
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

  /** Obra con fondo de un Diseñador responsable y un gasto Cargado. */
  const conGasto = async (monto = '1000.00') => {
    const obra = await api.obraNueva();
    const d = await disenador();
    const f = await api.fondo({ obraId: obra.id, responsableId: d.usuario.id });
    const g = await api.cargarGasto(f.fondo.id, obra.id, d.sesion, { monto });
    if (g.status !== 201) throw new Error(JSON.stringify(g.body));
    return { obra, d, fondoId: f.fondo.id, gasto: g.body.gasto as Gasto };
  };

  it('la Arquitecta aprueba con motivo opcional: Aprobado, quién y cuándo, auditado (CA-3.1, H2)', async () => {
    const { obra, d, gasto } = await conGasto();
    const r = await api.aprobar(gasto.id);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({
      id: gasto.id,
      estado: 'APROBADO',
      motivo: null,
      revisadoPor: { id: arq.usuarioId },
      version: 1,
    });
    expect(Date.parse(r.body.revisadoEn)).not.toBeNaN();
    expect(
      (await api.auditoria(gasto.id)).find(
        (a) => a.accion === 'CAJA_CHICA_GASTO_APROBADO',
      ),
    ).toMatchObject({
      usuarioId: arq.usuarioId,
      entidad: 'gasto-caja-chica',
      obraId: obra.id,
    });

    // Con motivo.
    const otro = await api.cargarGasto(
      (await api.rendicion(obra.id, arq)).body.fondo.id,
      obra.id,
      d.sesion,
    );
    const conMotivo = await api.aprobar(otro.body.gasto.id, arq, {
      motivo: 'Ok, era urgente',
    });
    expect(conMotivo.body).toMatchObject({
      estado: 'APROBADO',
      motivo: 'Ok, era urgente',
    });

    // Aprobado: por reintegrar en el resumen, sigue descontado del saldo.
    const rend = await api.rendicion(obra.id, adm);
    expect(rend.body.resumen).toMatchObject({
      porReintegrar: '2000.00',
      saldo: '8000.00',
    });
    // Administración lo ve en sus pendientes; la Arquitecta ya no.
    const pAdm = await api.get('/caja-chica/pendientes', adm);
    expect(
      (pAdm.body as { fondoId: string; gastos: { id: string }[] }[])
        .find((x) => x.fondoId === rend.body.fondo.id)
        ?.gastos.map((x) => x.id),
    ).toContain(gasto.id);
    const pArq = await api.get('/caja-chica/pendientes', arq);
    expect(
      (pArq.body as { fondoId: string }[]).find(
        (x) => x.fondoId === rend.body.fondo.id,
      ),
    ).toBeUndefined();
  });

  it('rechaza con motivo: Rechazado, sigue descontado, visible en la rendición y email al responsable (CA-3.1, CA-3.2, H8)', async () => {
    const { obra, d, gasto } = await conGasto('250.00');
    esProblema(await api.rechazar(gasto.id, undefined), 400, 'VALIDACION');
    esProblema(await api.rechazar(gasto.id, '   '), 400, 'VALIDACION');

    const r = await api.rechazar(gasto.id, 'El ticket es ilegible');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({
      estado: 'RECHAZADO',
      motivo: 'El ticket es ilegible',
      revisadoPor: { id: arq.usuarioId },
    });
    const rend = await api.rendicion(obra.id, d.sesion);
    expect(rend.body.gastos[0]).toMatchObject({
      estado: 'RECHAZADO',
      motivo: 'El ticket es ilegible',
    });
    expect(rend.body.resumen).toMatchObject({
      saldo: '9750.00',
      porReintegrar: '0.00',
      gastado: expect.objectContaining({ RECHAZADO: '250.00' }),
    });
    expect(
      (await api.auditoria(gasto.id)).find(
        (a) => a.accion === 'CAJA_CHICA_GASTO_RECHAZADO',
      ),
    ).toMatchObject({ usuarioId: arq.usuarioId, obraId: obra.id });

    // Evento con ids y email al responsable que lo cargó.
    const evento = await esperarA(async () =>
      ctx.publicados.find(
        (e) =>
          e.topic === EVENTOS_CAJA_CHICA.gastoRechazado &&
          (e.payload as { gastoId: string }).gastoId === gasto.id,
      ),
    );
    expect(evento.payload).toEqual({ gastoId: gasto.id });
    const mail = await esperarA(async () =>
      ctx.dobles.notificador
        .de(d.usuario.email, 'GASTO_CAJA_CHICA_RECHAZADO')
        .at(-1),
    );
    expect(mail.datos).toMatchObject({
      destinatario: d.usuario.nombre,
      obra: obra.nombre,
      obraId: obra.id,
      concepto: 'Tornillos',
      monto: '250.00',
      motivo: 'El ticket es ilegible',
    });

    // Final: no se aprueba, no se vuelve a rechazar (CA-3.2).
    esProblema(await api.aprobar(gasto.id), 409, 'TRANSICION_INVALIDA');
    esProblema(
      await api.rechazar(gasto.id, 'otra vez'),
      409,
      'TRANSICION_INVALIDA',
    );
  });

  it('sin email cuando la Arquitecta rechaza su propio gasto (H8, H10)', async () => {
    const obra = await api.obraNueva();
    const f = await api.fondo({
      obraId: obra.id,
      responsableId: arq.usuarioId,
    });
    const g = await api.cargarGasto(f.fondo.id, obra.id, arq);
    const arqEmail = (
      await ctx.prisma.usuario.findUniqueOrThrow({
        where: { id: arq.usuarioId },
      })
    ).email;
    const antes = ctx.dobles.notificador.de(
      arqEmail,
      'GASTO_CAJA_CHICA_RECHAZADO',
    ).length;
    expect((await api.rechazar(g.body.gasto.id, 'Me equivoqué')).status).toBe(
      200,
    );
    await esperarA(async () =>
      ctx.publicados.find(
        (e) =>
          e.topic === EVENTOS_CAJA_CHICA.gastoRechazado &&
          (e.payload as { gastoId: string }).gastoId === g.body.gasto.id,
      ),
    );
    await new Promise((ok) => setTimeout(ok, 300));
    expect(
      ctx.dobles.notificador.de(arqEmail, 'GASTO_CAJA_CHICA_RECHAZADO').length,
    ).toBe(antes);

    // La Arquitecta responsable también aprueba sus gastos (H10).
    const g2 = await api.cargarGasto(f.fondo.id, obra.id, arq);
    expect((await api.aprobar(g2.body.gasto.id)).status).toBe(200);
  });

  it('versión vieja 409 GASTO_MODIFICADO; Administración, el responsable y externos 403; inexistente 404 (CA-3.1)', async () => {
    const { d, gasto } = await conGasto();
    esProblema(
      await api.aprobar(gasto.id, arq, { version: 5 }),
      409,
      'GASTO_MODIFICADO',
    );
    esProblema(
      await api.rechazar(gasto.id, 'x', arq, 5),
      409,
      'GASTO_MODIFICADO',
    );
    const contratista = await sesionComo(ctx, 'CONTRATISTA');
    for (const s of [adm, d.sesion, contratista]) {
      esProblema(await api.aprobar(gasto.id, s), 403, 'SIN_PERMISO');
      esProblema(await api.rechazar(gasto.id, 'x', s), 403, 'SIN_PERMISO');
    }
    esProblema(
      await api.aprobar(randomUUID(), arq, { version: 0 }),
      404,
      'NO_ENCONTRADO',
    );
    esProblema(
      await api.post(
        `/caja-chica/gastos/${gasto.id}/aprobar`,
        { version: 0, extra: true },
        arq,
      ),
      400,
      'VALIDACION',
    );

    // Dos aprobaciones simultáneas con la misma versión: gana una.
    const rs = await Promise.all([
      api.aprobar(gasto.id, arq, { version: 0 }),
      api.aprobar(gasto.id, arq, { version: 0 }),
    ]);
    expect(rs.map((x) => x.status).sort((a, b) => a - b)).toEqual([200, 409]);
    expect(rs.find((x) => x.status === 409)!.body.codigo).toBe(
      'GASTO_MODIFICADO',
    );
  });

  it('con la obra cancelada o cerrada se sigue aprobando y rechazando (CA-3.3, H13)', async () => {
    for (const estado of [
      'CANCELADA',
      'CERRADA',
      'FINALIZADA',
      'EN_GARANTIA',
    ] as const) {
      const { obra, d, fondoId } = await conGasto();
      const g2 = await api.cargarGasto(fondoId, obra.id, d.sesion);
      const g1 = (await api.rendicion(obra.id, arq)).body.gastos[0] as Gasto;
      await api.forzarEstado(obra.id, estado);
      const a = await api.aprobar(g1.id);
      expect(a.status, `${estado} ${JSON.stringify(a.body)}`).toBe(200);
      const r = await api.rechazar(g2.body.gasto.id, 'No corresponde');
      expect(r.status, `${estado} ${JSON.stringify(r.body)}`).toBe(200);
    }
  });
});
