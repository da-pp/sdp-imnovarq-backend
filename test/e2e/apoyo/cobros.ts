import type { Contexto } from './app-de-prueba.js';
import { esperarA } from './app-de-prueba.js';
import { crearClienteConCuenta } from './datos.js';
import { apiPresupuestos } from './presupuestos.js';
import { iniciarSesion, type Sesion } from './sesion.js';

const API = '/api/v1';

export const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

/** Plan de cuotas con todos los disparadores sobre la obra de $1.000. */
export const PLAN_COMPLETO = [
  { numero: 1, porcentaje: '40', disparadorTipo: 'AL_ACEPTAR' },
  {
    numero: 2,
    monto: '200.00',
    disparadorTipo: 'FECHA',
    disparadorValor: { fecha: '2031-03-01' },
  },
  {
    numero: 3,
    monto: '100.00',
    disparadorTipo: 'HITO_CRONOGRAMA',
    disparadorValor: { hito: 'Fin de instalaciones' },
  },
  {
    numero: 4,
    monto: '100.00',
    disparadorTipo: 'HITO_EVENTO',
    disparadorValor: { hito: 'Fin de fabricación' },
  },
  {
    numero: 5,
    porcentaje: '20',
    disparadorTipo: 'RELATIVO',
    disparadorValor: { dias: 25, desde: 'ANTICIPO' },
  },
];

/** Ayudas de la spec 004 sobre las de la 003: presupuestos aceptados con sus cuotas. */
export function apiCobros(ctx: Contexto, arq: Sesion) {
  const api = apiPresupuestos(ctx, arq);

  const cuotasDe = (presupuestoId: string) =>
    ctx.prisma.cuota.findMany({
      where: { presupuestoId },
      orderBy: { numero: 'asc' },
    });

  /** Espera a que el evento de aceptación materialice las cuotas. */
  const esperarCuotas = (presupuestoId: string, cantidad = 1) =>
    esperarA(async () => {
      const c = await cuotasDe(presupuestoId);
      return c.length >= cantidad ? c : null;
    });

  /** Obra de $1.000 con el plan dado, enviada y aceptada por un cliente con cuenta. */
  async function aceptada(
    plan?: object[],
    antesDeEnviar?: (presupuestoId: string) => Promise<unknown>,
  ) {
    const { usuario, ficha } = await crearClienteConCuenta(ctx);
    const cliente = await iniciarSesion(ctx, usuario.email);
    const p = await api.obraLista({ clienteId: ficha.id });
    if (plan) {
      const r = await api.plan(p.id, plan);
      if (r.status !== 200) throw new Error(JSON.stringify(r.body));
    }
    await antesDeEnviar?.(p.id);
    const { token } = await api.enviar(p.id);
    const r = await api.publico.aceptar(
      token,
      { aceptaTerminos: true },
      cliente.auth,
    );
    if (r.status !== 200) throw new Error(JSON.stringify(r.body));
    const cuotas = await esperarCuotas(p.id, plan?.length ?? 1);
    return { p, cliente, usuario, ficha, token, cuotas };
  }

  const como = (s: Sesion) => ({
    get: (ruta: string) => ctx.http().get(`${API}${ruta}`).set(s.auth),
    post: (ruta: string, datos: object = {}) =>
      ctx.http().post(`${API}${ruta}`).set(s.auth).send(datos),
    put: (ruta: string, datos: object = {}) =>
      ctx.http().put(`${API}${ruta}`).set(s.auth).send(datos),
  });

  /** El cliente sube un comprobante (PNG) por el monto dado. */
  async function subirComprobante(s: Sesion, cuotaId: string, monto: string) {
    const r = await ctx
      .http()
      .post(`${API}/cuotas/${cuotaId}/comprobantes`)
      .set(s.auth)
      .field('monto', monto)
      .field('fecha', '2026-12-07')
      .attach('archivo', PNG, { filename: 't.png', contentType: 'image/png' });
    if (r.status !== 201) throw new Error(JSON.stringify(r.body));
    return r.body as { id: string };
  }

  /** Administración valida la cuota con la versión actual. */
  async function validarCuota(
    adm: Sesion,
    cuotaId: string,
    datos: Record<string, unknown>,
  ) {
    const { version } = await ctx.prisma.cuota.findUniqueOrThrow({
      where: { id: cuotaId },
    });
    return como(adm).post(`/cuotas/${cuotaId}/validar`, {
      fechaAcreditacion: '2026-12-08',
      version,
      ...datos,
    });
  }

  /** Cuota pagada de punta a punta: comprobante por el total y validación. */
  async function pagar(
    adm: Sesion,
    cliente: Sesion,
    cuota: { id: string; monto: { toFixed(n: number): string } },
    fechaAcreditacion = '2026-12-08',
  ) {
    const monto = cuota.monto.toFixed(2);
    const comp = await subirComprobante(cliente, cuota.id, monto);
    const r = await validarCuota(adm, cuota.id, {
      montoRecibido: monto,
      comprobantes: [comp.id],
      fechaAcreditacion,
    });
    if (r.status !== 201) throw new Error(JSON.stringify(r.body));
    return r.body as Record<string, any>;
  }

  return {
    ...api,
    cuotasDe,
    esperarCuotas,
    aceptada,
    como,
    subirComprobante,
    validarCuota,
    pagar,
  };
}
