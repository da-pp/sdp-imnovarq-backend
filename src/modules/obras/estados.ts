import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import type { EstadoObra } from '../../generated/prisma/enums.js';

/**
 * Máquina de estados de la obra (.sdd/base/estados.md; plan 005 §4). Las
 * guardas (condiciones de inicio, saldo al finalizar) van en cada servicio;
 * acá solo qué transición existe. finalizar, entrarEnGarantia y cerrar son de
 * la spec 019.
 */
export const TRANSICIONES_OBRA = {
  iniciar: { PENDIENTE_DE_INICIO: 'EN_CURSO' },
  suspender: { EN_CURSO: 'SUSPENDIDA' },
  reanudar: { SUSPENDIDA: 'EN_CURSO' },
  cancelar: {
    PENDIENTE_DE_INICIO: 'CANCELADA',
    EN_CURSO: 'CANCELADA',
    SUSPENDIDA: 'CANCELADA',
  },
  finalizar: { EN_CURSO: 'FINALIZADA' },
  entrarEnGarantia: { FINALIZADA: 'EN_GARANTIA' },
  cerrar: { EN_GARANTIA: 'CERRADA' },
} as const satisfies Record<string, Partial<Record<EstadoObra, EstadoObra>>>;

export type AccionObra = keyof typeof TRANSICIONES_OBRA;

const CON_MOTIVO: readonly AccionObra[] = ['suspender', 'reanudar', 'cancelar'];

/** CA-6.1, CA-6.3, CA-7.1: el motivo es obligatorio. */
export const exigeMotivo = (accion: AccionObra) => CON_MOTIVO.includes(accion);

const destino = (estado: EstadoObra, accion: AccionObra) =>
  (TRANSICIONES_OBRA[accion] as Partial<Record<EstadoObra, EstadoObra>>)[
    estado
  ];

export const puede = (estado: EstadoObra, accion: AccionObra) =>
  destino(estado, accion) !== undefined;

/** Estado al que lleva la acción, o TRANSICION_INVALIDA (409). */
export function siguiente(estado: EstadoObra, accion: AccionObra): EstadoObra {
  const d = destino(estado, accion);
  if (!d)
    throw new ErrorNegocio(
      'TRANSICION_INVALIDA',
      `Una obra ${estado.toLowerCase().replaceAll('_', ' ')} no admite ${accion}`,
    );
  return d;
}
