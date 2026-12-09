import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import type { EstadoCuota } from '../../../generated/prisma/client.js';

/**
 * Máquina de estados de la cuota (plan 004 §4; .sdd/base/estados.md):
 * Programada → Habilitada → En validación → Pagada, Vencida desde Habilitada
 * y vuelta a Habilitada al rechazar todos los comprobantes. `editar` no
 * cambia el estado: dice qué cuotas admite el plan en curso (RF-7).
 */
export const TRANSICIONES = {
  habilitar: { PROGRAMADA: 'HABILITADA' },
  subirComprobante: {
    HABILITADA: 'EN_VALIDACION',
    VENCIDA: 'EN_VALIDACION',
    EN_VALIDACION: 'EN_VALIDACION',
  },
  validar: { EN_VALIDACION: 'PAGADA' },
  rechazarTodo: { EN_VALIDACION: 'HABILITADA' },
  registrarPago: {
    HABILITADA: 'PAGADA',
    VENCIDA: 'PAGADA',
    EN_VALIDACION: 'PAGADA',
  },
  vencer: { HABILITADA: 'VENCIDA' },
  /** N-017: la obra se canceló; lo que no está pagado ni en validación no se cobra. */
  anular: {
    PROGRAMADA: 'ANULADA',
    HABILITADA: 'ANULADA',
    VENCIDA: 'ANULADA',
  },
  editar: {
    PROGRAMADA: 'PROGRAMADA',
    HABILITADA: 'HABILITADA',
    VENCIDA: 'VENCIDA',
  },
} as const satisfies Record<string, Partial<Record<EstadoCuota, EstadoCuota>>>;

export type AccionCuota = keyof typeof TRANSICIONES;

const destino = (estado: EstadoCuota, accion: AccionCuota) =>
  (TRANSICIONES[accion] as Partial<Record<EstadoCuota, EstadoCuota>>)[estado];

export const puede = (estado: EstadoCuota, accion: AccionCuota) =>
  destino(estado, accion) !== undefined;

/** Estado al que lleva la acción; si no se admite, el error de negocio que corresponde. */
export function siguiente(
  estado: EstadoCuota,
  accion: AccionCuota,
): EstadoCuota {
  const d = destino(estado, accion);
  if (d) return d;
  if (accion === 'editar') throw new ErrorNegocio('CUOTA_PAGADA_NO_EDITABLE');
  if (
    estado === 'PROGRAMADA' &&
    (accion === 'subirComprobante' || accion === 'registrarPago')
  )
    throw new ErrorNegocio('CUOTA_NO_HABILITADA');
  throw new ErrorNegocio('TRANSICION_INVALIDA');
}
