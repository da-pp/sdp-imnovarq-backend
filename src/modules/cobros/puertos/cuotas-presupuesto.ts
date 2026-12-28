import type { Prisma } from '../../../generated/prisma/client.js';
import type {
  DisparadorCuota,
  EstadoCuota,
  Moneda,
} from '../../../generated/prisma/enums.js';

/** Token de inyección del puerto (plan 014 §6.6). */
export const CUOTAS_PRESUPUESTO = 'CuotasPresupuestoPort';

export type MontoMoneda = { moneda: Moneda; monto: string };

export type CuotaDePresupuesto = {
  id: string;
  numero: number;
  concepto: string;
  monto: string;
  moneda: Moneda;
  estado: EstadoCuota;
  disparadorTipo: DisparadorCuota;
  /** El disparador en palabras, como lo ve el cliente (003). */
  disparador: string;
  /** Nombre del hito (HITO_EVENTO o HITO_CRONOGRAMA); null en los demás. */
  hito: string | null;
  fechaPrevista: string | null;
  version: number;
};

export type ResumenCuotas = {
  cuotas: CuotaDePresupuesto[];
  /** Suma de las cuotas sin ANULADA, por moneda. */
  total: MontoMoneda[];
  /** Suma de las cuotas PAGADA, por moneda. */
  cobrado: MontoMoneda[];
};

/**
 * Lo que cobros cumple para encargos (plan 014 §6.6, lección 013 T019): solo
 * lectura de las cuotas de un presupuesto; cobros sigue siendo el dueño.
 */
export interface CuotasPresupuestoPort {
  /** Acreditación de la seña pagada (pago de la cuota esSena); null si no está paga. */
  anticipo(
    presupuestoId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<{ cuotaId: string; fechaAcreditacion: string } | null>;
  /** Cuotas (sin ANULADA), total y cobrado por moneda: CA-2.3, CA-5.1 y CA-5.2. */
  resumen(presupuestoIds: string[]): Promise<Map<string, ResumenCuotas>>;
}
