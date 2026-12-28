// Spec 012 (plan §4, H4, H5, CA-7.2): el saldo de la cuenta del cliente no se
// guarda, se calcula. Positivo es a favor del cliente; negativo, en contra.
// Todo en decimal exacto, sin float. Puro.
import type {
  EstadoGastoCliente,
  EstadoMovimientoCuenta,
  EstadoSolicitudGasto,
  TipoMovimientoCuenta,
} from '../../../generated/prisma/enums.js';
import {
  CERO,
  type Dec,
  comparar,
  dec,
  restar,
  sumar,
  texto,
} from '../../presupuestos/dominio/decimal.js';

/** Texto o Decimal de Prisma. */
type Monto = string | { toString(): string };

/** Los gastos que suman al saldo (CA-2.2, CA-2.3). */
export const ESTADOS_COMPUTABLES = [
  'CARGADO',
  'ACEPTADO',
  'PAGADO',
] as const satisfies readonly EstadoGastoCliente[];

export const esComputable = (estado: EstadoGastoCliente) =>
  (ESTADOS_COMPUTABLES as readonly string[]).includes(estado);

const total = (vs: readonly Monto[]) =>
  vs.reduce<Dec>((s, v) => sumar(s, dec(v.toString())), CERO);

export type Sentido = 'A_FAVOR' | 'EN_CONTRA' | 'CERO';

export type ResumenCuenta = {
  /** Pagos y depósitos validados (monto acreditado). */
  acreditado: string;
  /** Devoluciones del estudio (H8). */
  devuelto: string;
  /** Gastos CARGADO, ACEPTADO y PAGADO. */
  gastado: string;
  /** acreditado − devuelto − gastado. */
  saldo: string;
  sentido: Sentido;
  /** Gastos pendientes de aceptación. */
  porAceptar: number;
  /** Solicitudes por aprobar. */
  porAprobar: number;
  /** Comprobantes subidos sin revisar. */
  porValidar: number;
};

export type MovimientoParaSaldo = {
  tipo: TipoMovimientoCuenta;
  estado: EstadoMovimientoCuenta;
  /** Acreditado; nulo mientras no se valida. */
  monto: Monto | null;
};

export function resumen(e: {
  movimientos: readonly MovimientoParaSaldo[];
  gastos: readonly { estado: EstadoGastoCliente; monto: Monto }[];
  solicitudes: readonly { estado: EstadoSolicitudGasto }[];
}): ResumenCuenta {
  const validados = (tipos: readonly TipoMovimientoCuenta[]) =>
    total(
      e.movimientos
        .filter(
          (m) => m.estado === 'VALIDADO' && tipos.includes(m.tipo) && m.monto,
        )
        .map((m) => m.monto!),
    );
  const acreditado = validados(['PAGO_SALDO', 'DEPOSITO']);
  const devuelto = validados(['DEVOLUCION']);
  const gastado = total(
    e.gastos.filter((g) => esComputable(g.estado)).map((g) => g.monto),
  );
  const saldo = restar(restar(acreditado, devuelto), gastado);
  const signo = comparar(saldo, CERO);
  return {
    acreditado: texto(acreditado),
    devuelto: texto(devuelto),
    gastado: texto(gastado),
    saldo: texto(saldo),
    sentido: signo > 0 ? 'A_FAVOR' : signo < 0 ? 'EN_CONTRA' : 'CERO',
    porAceptar: e.gastos.filter((g) => g.estado === 'PENDIENTE_ACEPTACION')
      .length,
    porAprobar: e.solicitudes.filter((s) => s.estado === 'POR_APROBAR').length,
    porValidar: e.movimientos.filter((m) => m.estado === 'SUBIDO').length,
  };
}

export type GastoParaImputar = {
  id: string;
  monto: Monto;
  estado: EstadoGastoCliente;
  computableEn: Date | null;
};

/**
 * H4, H5: ids de los gastos que pasan a PAGADO con `creditosNetos`
 * (acreditado − devuelto). Los ya pagados consumen créditos primero; el resto
 * de los computables se recorre por `(computableEn, id)` y se marca mientras
 * el acumulado no supere los créditos, sin saltear. Monótona: más créditos
 * nunca pagan menos, y un PAGADO no vuelve atrás.
 */
export function imputar(
  creditosNetos: Monto,
  gastos: readonly GastoParaImputar[],
): string[] {
  let disponible = restar(
    dec(creditosNetos.toString()),
    total(gastos.filter((g) => g.estado === 'PAGADO').map((g) => g.monto)),
  );
  const porPagar = gastos
    .filter((g) => g.estado !== 'PAGADO' && esComputable(g.estado))
    .sort(
      (a, b) =>
        (a.computableEn?.getTime() ?? 0) - (b.computableEn?.getTime() ?? 0) ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
  const ids: string[] = [];
  for (const g of porPagar) {
    const monto = dec(g.monto.toString());
    if (comparar(monto, disponible) > 0) break;
    disponible = restar(disponible, monto);
    ids.push(g.id);
  }
  return ids;
}

/** CA-7.2: positivo suma a lo que el cliente paga; negativo, a lo que el estudio devuelve. */
export const aLiquidar = (saldo: Monto) =>
  texto(restar(CERO, dec(saldo.toString())));
