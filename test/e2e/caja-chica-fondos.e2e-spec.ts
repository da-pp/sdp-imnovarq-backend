// Spec 011, T004: fondos de caja chica (RF-1, regla 6, H3). Asignación con
// comprobante, responsables, un fondo por obra, ampliaciones, estados de la
// obra y cambio de responsable; lista, rendición y comprobantes (RF-5).
import { randomUUID } from 'node:crypto';
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { apiCajaChica, type Rendicion } from './apoyo/caja-chica.js';
import { crearUsuario } from './apoyo/datos.js';
import { diaArgentina } from './apoyo/legajos.js';
import { iniciarSesion, type Sesion, sesionComo } from './apoyo/sesion.js';

describe('Caja chica: fondos (RF-1)', () => {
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

  it('asigna el fondo con comprobante: rendición, auditoría e idempotencia (CA-1.1)', async () => {
    const obra = await api.obraNueva();
    const d = await disenador();
    const comprobanteId = await api.subirComprobante(obra.id);
    const cuerpo = api.cuerpoFondo({
      obraId: obra.id,
      responsableId: d.usuario.id,
      monto: '15000.5',
      comprobanteId,
    });

    const r = await api.post('/caja-chica/fondos', cuerpo, adm);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const body = r.body as Rendicion;
    expect(body.fondo).toEqual({
      id: cuerpo.id,
      version: 0,
      obra: { id: obra.id, nombre: obra.nombre, estado: 'PENDIENTE_DE_INICIO' },
      responsable: {
        id: d.usuario.id,
        nombre: d.usuario.nombre,
        apellido: d.usuario.apellido,
        perfil: 'DISENADOR',
      },
      montoInicial: '15000.50',
      fecha: diaArgentina(),
      tieneComprobante: true,
      asignadoPor: expect.objectContaining({ id: adm.usuarioId }),
    });
    expect(body.resumen).toMatchObject({
      inicial: '15000.50',
      ampliado: '0.00',
      asignado: '15000.50',
      reintegrado: '0.00',
      porReintegrar: '0.00',
      saldo: '15000.50',
    });
    expect(body.ampliaciones).toEqual([]);
    expect(body.gastos).toEqual([]);
    expect(body.reintegros).toEqual([]);
    expect(body.puedo).toEqual({
      cargarGasto: false,
      aprobar: false,
      reintegrar: true,
      ampliar: true,
      cambiarResponsable: true,
    });

    const [a] = await api.auditoria(cuerpo.id);
    expect(a).toMatchObject({
      accion: 'CAJA_CHICA_FONDO_ASIGNADO',
      entidad: 'fondo-caja-chica',
      usuarioId: adm.usuarioId,
      obraId: obra.id,
    });

    // Reintento con el mismo id y cuerpo: 200 con el mismo fondo; otro cuerpo: 409.
    const otra = await api.post('/caja-chica/fondos', cuerpo, adm);
    expect(otra.status).toBe(200);
    expect(otra.body.fondo.id).toBe(cuerpo.id);
    esProblema(
      await api.post(
        '/caja-chica/fondos',
        { ...cuerpo, monto: '20000.00' },
        adm,
      ),
      409,
      'ID_EN_USO',
    );
  });

  it('valida el alta: comprobante, fecha, monto y forma (CA-1.1, H7, regla 5)', async () => {
    const obra = await api.obraNueva();
    const otraObra = await api.obraNueva();
    const d = await disenador();
    const base = { obraId: obra.id, responsableId: d.usuario.id };

    const { comprobanteId: _c, ...sinComprobante } = api.cuerpoFondo({
      ...base,
      comprobanteId: randomUUID(),
    });
    esProblema(
      await api.post('/caja-chica/fondos', sinComprobante, adm),
      400,
      'VALIDACION',
    );
    esProblema(
      await api.asignar({
        ...base,
        comprobanteId: await api.subirComprobante(otraObra.id),
      }),
      422,
      'COMPROBANTE_INVALIDO',
    );
    esProblema(
      await api.asignar({ ...base, comprobanteId: randomUUID() }),
      422,
      'COMPROBANTE_INVALIDO',
    );
    esProblema(
      await api.asignar({ ...base, fecha: diaArgentina(1) }),
      400,
      'VALIDACION',
    );
    esProblema(await api.asignar({ ...base, monto: '0' }), 400, 'VALIDACION');
    esProblema(
      await api.asignar({ ...base, monto: '10.555' }),
      400,
      'VALIDACION',
    );
    esProblema(
      await api.post(
        '/caja-chica/fondos',
        {
          ...api.cuerpoFondo({ ...base, comprobanteId: randomUUID() }),
          moneda: 'USD',
        },
        adm,
      ),
      400,
      'VALIDACION',
    );
    esProblema(
      await api.asignar({
        obraId: randomUUID(),
        responsableId: d.usuario.id,
        comprobanteId: randomUUID(),
      }),
      404,
      'NO_ENCONTRADO',
    );

    // Un comprobante ya usado no sirve para otro fondo ni para una ampliación.
    const comprobanteId = await api.subirComprobante(obra.id);
    const f = await api.fondo({ ...base, comprobanteId });
    esProblema(
      await api.ampliar(f.fondo.id, obra.id, { comprobanteId }),
      422,
      'COMPROBANTE_INVALIDO',
    );
  });

  it('el responsable es Arquitecta, Administración o Diseñador con cuenta activa (regla 6)', async () => {
    const invalidos = await Promise.all([
      crearUsuario(ctx, { perfil: 'CONTRATISTA' }),
      crearUsuario(ctx, { perfil: 'CLIENTE' }),
      crearUsuario(ctx, { perfil: 'SISTEMA' }),
      crearUsuario(ctx, { perfil: 'DISENADOR', estado: 'BLOQUEADA' }),
      crearUsuario(ctx, { perfil: 'ADMINISTRACION', estado: 'BAJA' }),
    ]);
    const obra = await api.obraNueva();
    for (const u of [...invalidos, { id: randomUUID() }])
      esProblema(
        await api.asignar({ obraId: obra.id, responsableId: u.id }),
        422,
        'RESPONSABLE_INVALIDO',
      );

    // La Arquitecta y Administración pueden ser responsables.
    const r = await api.fondo({
      obraId: obra.id,
      responsableId: arq.usuarioId,
    });
    expect(r.fondo.responsable).toMatchObject({
      id: arq.usuarioId,
      perfil: 'ARQUITECTA',
    });
    const otra = await api.obraNueva();
    const r2 = await api.fondo({
      obraId: otra.id,
      responsableId: adm.usuarioId,
    });
    expect(r2.fondo.responsable.perfil).toBe('ADMINISTRACION');
    // Administración responsable carga gastos además de administrar.
    expect(r2.puedo).toMatchObject({ cargarGasto: true, ampliar: true });
  });

  it('responsables posibles: solo cuentas activas de Arquitecta, Administración o Diseñador (H17)', async () => {
    const d = await disenador();
    const bloqueado = await crearUsuario(ctx, {
      perfil: 'DISENADOR',
      estado: 'BLOQUEADA',
    });
    const contratista = await crearUsuario(ctx, { perfil: 'CONTRATISTA' });

    const r = await api.get('/caja-chica/responsables-posibles', adm);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const ids = (r.body as { id: string }[]).map((u) => u.id);
    expect(ids).toEqual(
      expect.arrayContaining([d.usuario.id, arq.usuarioId, adm.usuarioId]),
    );
    expect(ids).not.toContain(bloqueado.id);
    expect(ids).not.toContain(contratista.id);
    expect(
      (r.body as { id: string }[]).find((u) => u.id === d.usuario.id),
    ).toEqual({
      id: d.usuario.id,
      nombre: d.usuario.nombre,
      apellido: d.usuario.apellido,
      perfil: 'DISENADOR',
    });

    esProblema(
      await api.get('/caja-chica/responsables-posibles', arq),
      403,
      'SIN_PERMISO',
    );
    esProblema(
      await api.get('/caja-chica/responsables-posibles', d.sesion),
      403,
      'SIN_PERMISO',
    );
  });

  it('solo Administración asigna, amplía y cambia el responsable', async () => {
    const obra = await api.obraNueva();
    const d = await disenador();
    const comprobanteId = await api.subirComprobante(obra.id);
    for (const s of [arq, d.sesion])
      esProblema(
        await api.asignar(
          {
            obraId: obra.id,
            responsableId: d.usuario.id,
            comprobanteId,
          },
          s,
        ),
        403,
        'SIN_PERMISO',
      );
    const f = await api.fondo({
      obraId: obra.id,
      responsableId: d.usuario.id,
      comprobanteId,
    });
    for (const s of [arq, d.sesion]) {
      esProblema(
        await api.ampliar(
          f.fondo.id,
          obra.id,
          { comprobanteId: randomUUID() },
          s,
        ),
        403,
        'SIN_PERMISO',
      );
      esProblema(
        await api.cambiarResponsable(f.fondo.id, arq.usuarioId, s),
        403,
        'SIN_PERMISO',
      );
    }
    // La subida del comprobante también es solo de Administración.
    await expect(api.subirComprobante(obra.id, arq)).rejects.toThrow(/403/);
  });

  it('un fondo por obra: el segundo da 409 FONDO_EXISTENTE con el fondo para ampliar; dos altas simultáneas dejan uno (CA-1.3)', async () => {
    const obra = await api.obraNueva();
    const d = await disenador();
    const f = await api.fondo({ obraId: obra.id, responsableId: d.usuario.id });

    const r = await api.asignar({
      obraId: obra.id,
      responsableId: d.usuario.id,
    });
    esProblema(r, 409, 'FONDO_EXISTENTE');
    expect(r.body.detalle).toEqual({ fondoId: f.fondo.id });

    const otra = await api.obraNueva();
    const [c1, c2] = await Promise.all([
      api.subirComprobante(otra.id),
      api.subirComprobante(otra.id),
    ]);
    const rs = await Promise.all([
      api.asignar({
        obraId: otra.id,
        responsableId: d.usuario.id,
        comprobanteId: c1,
      }),
      api.asignar({
        obraId: otra.id,
        responsableId: d.usuario.id,
        comprobanteId: c2,
      }),
    ]);
    expect(rs.map((x) => x.status).sort((a, b) => a - b)).toEqual([201, 409]);
    expect(rs.find((x) => x.status === 409)!.body.codigo).toBe(
      'FONDO_EXISTENTE',
    );
    expect(
      await ctx.prisma.fondoCajaChica.count({ where: { obraId: otra.id } }),
    ).toBe(1);
  });

  it('amplía el fondo: cada ampliación queda en el historial y suma al asignado (CA-1.2)', async () => {
    const obra = await api.obraNueva();
    const d = await disenador();
    const f = await api.fondo({
      obraId: obra.id,
      responsableId: d.usuario.id,
      monto: '10000.00',
    });

    const id = randomUUID();
    const comprobanteId = await api.subirComprobante(obra.id);
    const a1 = await api.ampliar(f.fondo.id, obra.id, {
      id,
      monto: '2500.25',
      nota: 'Refuerzo de enero',
      comprobanteId,
    });
    expect(a1.status, JSON.stringify(a1.body)).toBe(201);
    expect(a1.body.ampliacion).toEqual({
      id,
      monto: '2500.25',
      fecha: diaArgentina(),
      nota: 'Refuerzo de enero',
      registradaPor: expect.objectContaining({ id: adm.usuarioId }),
      tieneComprobante: true,
    });
    expect(a1.body.resumen).toMatchObject({
      ampliado: '2500.25',
      asignado: '12500.25',
      saldo: '12500.25',
    });
    // Idempotente por id.
    const repetida = await api.ampliar(f.fondo.id, obra.id, {
      id,
      monto: '2500.25',
      nota: 'Refuerzo de enero',
      comprobanteId,
    });
    expect(repetida.status).toBe(200);
    expect(repetida.body.ampliacion.id).toBe(id);

    const a2 = await api.ampliar(f.fondo.id, obra.id, {
      monto: '500.00',
      fecha: diaArgentina(-1),
    });
    expect(a2.status, JSON.stringify(a2.body)).toBe(201);

    const r = await api.rendicion(obra.id, adm);
    expect(r.status).toBe(200);
    expect(r.body.ampliaciones.map((x: { id: string }) => x.id)).toEqual([
      a2.body.ampliacion.id,
      id,
    ]);
    expect(r.body.resumen).toMatchObject({
      inicial: '10000.00',
      ampliado: '3000.25',
      asignado: '13000.25',
      saldo: '13000.25',
    });
    expect((await api.auditoria(id))[0]).toMatchObject({
      accion: 'CAJA_CHICA_FONDO_AMPLIADO',
      obraId: obra.id,
    });

    esProblema(
      await api.ampliar(f.fondo.id, obra.id, { fecha: diaArgentina(1) }),
      400,
      'VALIDACION',
    );
    esProblema(await api.ampliar(randomUUID(), obra.id), 404, 'NO_ENCONTRADO');
  });

  it('asignar y ampliar solo con la obra Pendiente de inicio, En curso o Suspendida (CA-1.4, H13)', async () => {
    const d = await disenador();
    for (const estado of [
      'CANCELADA',
      'FINALIZADA',
      'EN_GARANTIA',
      'CERRADA',
    ] as const) {
      const obra = await api.obraNueva();
      const comprobanteId = await api.subirComprobante(obra.id);
      await api.forzarEstado(obra.id, estado);
      esProblema(
        await api.asignar({
          obraId: obra.id,
          responsableId: d.usuario.id,
          comprobanteId,
        }),
        409,
        'TRANSICION_INVALIDA',
      );
    }

    const suspendida = await api.obraNueva();
    await api.forzarEstado(suspendida.id, 'SUSPENDIDA');
    const f = await api.fondo({
      obraId: suspendida.id,
      responsableId: d.usuario.id,
    });
    expect(f.fondo.obra.estado).toBe('SUSPENDIDA');
    expect((await api.ampliar(f.fondo.id, suspendida.id)).status).toBe(201);

    const comprobanteId = await api.subirComprobante(suspendida.id);
    await api.forzarEstado(suspendida.id, 'CANCELADA');
    esProblema(
      await api.ampliar(f.fondo.id, suspendida.id, { comprobanteId }),
      409,
      'TRANSICION_INVALIDA',
    );
    const r = await api.rendicion(suspendida.id, adm);
    expect(r.body.puedo).toMatchObject({ ampliar: false, reintegrar: true });
  });

  it('cambia el responsable con la versión: el anterior deja de ver el fondo y el nuevo puede cargar (H3)', async () => {
    const obra = await api.obraNueva();
    const anterior = await disenador();
    const nuevo = await disenador();
    const f = await api.fondo({
      obraId: obra.id,
      responsableId: anterior.usuario.id,
    });

    const antes = await api.rendicion(obra.id, anterior.sesion);
    expect(antes.status).toBe(200);
    expect(antes.body.puedo).toEqual({
      cargarGasto: true,
      aprobar: false,
      reintegrar: false,
      ampliar: false,
      cambiarResponsable: false,
    });

    esProblema(
      await api.cambiarResponsable(
        f.fondo.id,
        (await crearUsuario(ctx, { perfil: 'CONTRATISTA' })).id,
      ),
      422,
      'RESPONSABLE_INVALIDO',
    );
    esProblema(
      await api.cambiarResponsable(f.fondo.id, nuevo.usuario.id, adm, 7),
      409,
      'FONDO_MODIFICADO',
    );

    // En cualquier estado de la obra.
    await api.forzarEstado(obra.id, 'CANCELADA');
    const r = await api.cambiarResponsable(f.fondo.id, nuevo.usuario.id);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.fondo).toMatchObject({
      version: 1,
      responsable: { id: nuevo.usuario.id, perfil: 'DISENADOR' },
    });
    const cambio = (await api.auditoria(f.fondo.id)).find(
      (x) => x.accion === 'CAJA_CHICA_RESPONSABLE_CAMBIADO',
    );
    expect(cambio).toMatchObject({
      usuarioId: adm.usuarioId,
      obraId: obra.id,
      detalle: {
        antes: { responsableId: anterior.usuario.id },
        despues: { responsableId: nuevo.usuario.id },
      },
    });

    esProblema(
      await api.rendicion(obra.id, anterior.sesion),
      404,
      'NO_ENCONTRADO',
    );
    expect((await api.get('/caja-chica', anterior.sesion)).body).toEqual([]);
    const ahora = await api.rendicion(obra.id, nuevo.sesion);
    expect(ahora.status).toBe(200);
    // Con la obra cancelada no se cargan gastos (CA-2.4).
    expect(ahora.body.puedo.cargarGasto).toBe(false);
    await api.forzarEstado(obra.id, 'EN_CURSO');
    expect(
      (await api.rendicion(obra.id, nuevo.sesion)).body.puedo.cargarGasto,
    ).toBe(true);
  });

  it('lista de fondos con saldo por obra: Arquitecta y Administración ven todos; el Diseñador, solo el suyo (CA-4.2, plan §6.7)', async () => {
    const obra = await api.obraNueva();
    const d = await disenador();
    const otro = await disenador();
    const f = await api.fondo({
      obraId: obra.id,
      responsableId: d.usuario.id,
      monto: '5000.00',
    });

    for (const s of [adm, arq]) {
      const r = await api.get('/caja-chica', s);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body).toContainEqual({
        id: f.fondo.id,
        obra: {
          id: obra.id,
          nombre: obra.nombre,
          estado: 'PENDIENTE_DE_INICIO',
        },
        responsable: {
          id: d.usuario.id,
          nombre: d.usuario.nombre,
          apellido: d.usuario.apellido,
          perfil: 'DISENADOR',
        },
        resumen: expect.objectContaining({
          asignado: '5000.00',
          saldo: '5000.00',
        }),
        pendientes: { porAprobar: 0, porReintegrar: 0 },
      });
    }
    const suya = await api.get('/caja-chica', d.sesion);
    expect(suya.body.map((x: { id: string }) => x.id)).toEqual([f.fondo.id]);
    expect((await api.get('/caja-chica', otro.sesion)).body).toEqual([]);

    // Detalle: otro Diseñador 404; obra sin fondo 404; perfiles sin acceso 403.
    esProblema(await api.rendicion(obra.id, otro.sesion), 404, 'NO_ENCONTRADO');
    esProblema(
      await api.rendicion((await api.obraNueva()).id, adm),
      404,
      'NO_ENCONTRADO',
    );
    const contratista = await sesionComo(ctx, 'CONTRATISTA');
    esProblema(await api.get('/caja-chica', contratista), 403, 'SIN_PERMISO');
    esProblema(await api.rendicion(obra.id, contratista), 403, 'SIN_PERMISO');
    const arqVe = await api.rendicion(obra.id, arq);
    expect(arqVe.body.puedo).toEqual({
      cargarGasto: false,
      aprobar: true,
      reintegrar: false,
      ampliar: false,
      cambiarResponsable: false,
    });
  });

  it('descarga los comprobantes de la asignación y de las ampliaciones con el alcance del fondo', async () => {
    const obra = await api.obraNueva();
    const d = await disenador();
    const otro = await disenador();
    const f = await api.fondo({ obraId: obra.id, responsableId: d.usuario.id });
    const a = await api.ampliar(f.fondo.id, obra.id);

    for (const ruta of [
      `/caja-chica/fondos/${f.fondo.id}/comprobante`,
      `/caja-chica/ampliaciones/${a.body.ampliacion.id}/comprobante`,
    ]) {
      for (const s of [adm, arq, d.sesion]) {
        const r = await api.get(ruta, s);
        expect(r.status).toBe(200);
        expect(r.headers['content-type']).toMatch(/^application\/pdf/);
      }
      esProblema(await api.get(ruta, otro.sesion), 404, 'NO_ENCONTRADO');
    }
    esProblema(
      await api.get(`/caja-chica/fondos/${randomUUID()}/comprobante`, adm),
      404,
      'NO_ENCONTRADO',
    );
  });

  it('exporta la rendición en CSV con BOM, cabecera y el saldo al final (CA-5.1)', async () => {
    const obra = await api.obraNueva();
    const d = await disenador();
    const f = await api.fondo({
      obraId: obra.id,
      responsableId: d.usuario.id,
      monto: '1234.50',
    });
    await api.ampliar(f.fondo.id, obra.id, { monto: '100.00' });

    const r = await api
      .get(`/obras/${obra.id}/caja-chica/rendicion.csv`, d.sesion)
      .buffer(true)
      .parse((res, cb) => {
        let t = '';
        res.setEncoding('utf8');
        res.on('data', (c: string) => (t += c));
        res.on('end', () => cb(null, t));
      });
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toMatch(/^text\/csv; charset=utf-8/);
    expect(r.headers['content-disposition']).toBe(
      `attachment; filename="caja-chica-${obra.id}-${diaArgentina()}.csv"`,
    );
    expect(r.headers['cache-control']).toBe('no-store');
    const texto = r.body as string;
    expect(texto.startsWith('﻿Fecha;Movimiento;')).toBe(true);
    const filas = texto.slice(1).trimEnd().split('\r\n');
    expect(filas[1]).toMatch(/^\d{2}\/\d{2}\/\d{4};Asignación;/);
    expect(filas.at(-1)).toBe(';Saldo;;;;;1334,50;;1334,50;;');

    const otro = await disenador();
    esProblema(
      await api.get(`/obras/${obra.id}/caja-chica/rendicion.csv`, otro.sesion),
      404,
      'NO_ENCONTRADO',
    );
  });
});
