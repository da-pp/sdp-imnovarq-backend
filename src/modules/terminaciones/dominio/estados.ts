// Spec 013 (plan §4, §14 para estados.md): máquinas de la selección, del
// estado de compra de la elección y de la visita de compras, con quién puede
// cada acción. Pura, como gastos-cliente/dominio/estados.ts.
import type {
  EstadoCompraEleccion,
  EstadoSeleccion,
  EstadoVisitaCompras,
  ViaCompraEleccion,
} from '../../../generated/prisma/enums.js';

/** Rol en la obra (acceso.ts): Arquitecta, Diseñador o cliente que decide. */
export type RolTerminaciones = 'ARQ' | 'DIS' | 'CLI';

type Regla<E> = {
  desde: readonly E[];
  a: E;
  roles: readonly RolTerminaciones[];
};

export type Resultado<E> =
  | { ok: true; a: E }
  | { ok: false; error: 'TRANSICION_INVALIDA' | 'SIN_PERMISO' };

function aplicar<E>(
  r: Regla<E>,
  estado: E,
  rol: RolTerminaciones,
): Resultado<E> {
  if (!r.roles.includes(rol)) return { ok: false, error: 'SIN_PERMISO' };
  if (!r.desde.includes(estado))
    return { ok: false, error: 'TRANSICION_INVALIDA' };
  return { ok: true, a: r.a };
}

export const ACCIONES_SELECCION = {
  /** CA-2.1: el cliente o el contacto Completo; también vencida (H4). */
  ELEGIR: { desde: ['ABIERTA'], a: 'ELEGIDA', roles: ['CLI'] },
  /** H3: con motivo; final. */
  CANCELAR: { desde: ['ABIERTA'], a: 'CANCELADA', roles: ['ARQ'] },
  /** H5: con motivo, solo con la compra POR_COMPRAR (la venta la mira el puerto). */
  REABRIR: { desde: ['ELEGIDA'], a: 'ABIERTA', roles: ['ARQ'] },
} as const satisfies Record<string, Regla<EstadoSeleccion>>;
export type AccionSeleccion = keyof typeof ACCIONES_SELECCION;

export const FINALES_SELECCION: readonly EstadoSeleccion[] = ['CANCELADA'];

export function transicionSeleccion(
  estado: EstadoSeleccion,
  accion: AccionSeleccion,
  rol: RolTerminaciones,
  { estadoCompra = null }: { estadoCompra?: EstadoCompraEleccion | null } = {},
): Resultado<EstadoSeleccion> {
  const r = aplicar<EstadoSeleccion>(ACCIONES_SELECCION[accion], estado, rol);
  if (r.ok && accion === 'REABRIR' && estadoCompra !== 'POR_COMPRAR')
    return { ok: false, error: 'TRANSICION_INVALIDA' };
  return r;
}

const ORDEN_COMPRA: readonly EstadoCompraEleccion[] = [
  'POR_COMPRAR',
  'COMPRADO',
  'ENTREGADO',
];

/** CA-2.3, H9: la Arquitecta marca la compra solo hacia adelante, con salto permitido. */
export function transicionCompra(
  actual: EstadoCompraEleccion,
  nuevo: Exclude<EstadoCompraEleccion, 'POR_COMPRAR'>,
  rol: RolTerminaciones,
): Resultado<EstadoCompraEleccion> {
  if (rol !== 'ARQ') return { ok: false, error: 'SIN_PERMISO' };
  if (ORDEN_COMPRA.indexOf(nuevo) <= ORDEN_COMPRA.indexOf(actual))
    return { ok: false, error: 'TRANSICION_INVALIDA' };
  return { ok: true, a: nuevo };
}

/**
 * CA-2.4: la vía al marcar la compra. Del catálogo, siempre CATALOGO. Libre,
 * ESTUDIO, CUENTA_CLIENTE o COMPRA_DIRECTA: obligatoria al salir de
 * POR_COMPRAR; después conserva la que tenía si no se manda otra.
 */
export function viaDeCompra(p: {
  delCatalogo: boolean;
  viaActual?: ViaCompraEleccion | null;
  via?: ViaCompraEleccion | null;
}): { ok: true; via: ViaCompraEleccion } | { ok: false; error: 'VALIDACION' } {
  if (p.delCatalogo)
    return !p.via || p.via === 'CATALOGO'
      ? { ok: true, via: 'CATALOGO' }
      : { ok: false, error: 'VALIDACION' };
  const via = p.via ?? p.viaActual ?? null;
  if (!via || via === 'CATALOGO') return { ok: false, error: 'VALIDACION' };
  return { ok: true, via };
}

export const ACCIONES_VISITA = {
  /** Renueva `programada_en` y rearma el recordatorio. */
  MODIFICAR: { desde: ['AGENDADA'], a: 'AGENDADA', roles: ['ARQ'] },
  /** Con motivo; final. */
  CANCELAR: { desde: ['AGENDADA'], a: 'CANCELADA', roles: ['ARQ'] },
} as const satisfies Record<string, Regla<EstadoVisitaCompras>>;
export type AccionVisita = keyof typeof ACCIONES_VISITA;

export const FINALES_VISITA: readonly EstadoVisitaCompras[] = ['CANCELADA'];

export const transicionVisita = (
  estado: EstadoVisitaCompras,
  accion: AccionVisita,
  rol: RolTerminaciones,
) => aplicar<EstadoVisitaCompras>(ACCIONES_VISITA[accion], estado, rol);
