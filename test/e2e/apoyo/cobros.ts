import type { Contexto } from './app-de-prueba.js';
import { esperarA } from './app-de-prueba.js';
import { crearClienteConCuenta } from './datos.js';
import { apiPresupuestos } from './presupuestos.js';
import { iniciarSesion, type Sesion } from './sesion.js';

const API = '/api/v1';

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
  async function aceptada(plan?: object[]) {
    const { usuario, ficha } = await crearClienteConCuenta(ctx);
    const cliente = await iniciarSesion(ctx, usuario.email);
    const p = await api.obraLista({ clienteId: ficha.id });
    if (plan) {
      const r = await api.plan(p.id, plan);
      if (r.status !== 200) throw new Error(JSON.stringify(r.body));
    }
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

  return { ...api, cuotasDe, esperarCuotas, aceptada, como };
}
