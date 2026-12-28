// Spec 011 (plan §6.5, H16): CSV de la rendición en formato argentino, para
// abrir en un Excel en español: `;`, coma decimal sin separador de miles, BOM
// UTF-8 y CRLF. Las celdas de texto que empiezan con = + - @, tabulación o
// retorno de carro se neutralizan con `'` (inyección de fórmulas). Puro.
import {
  dec,
  restar,
  sumar,
  texto,
} from '../../presupuestos/dominio/decimal.js';
import { ESTADOS_GASTO, type EstadoGasto, type ResumenFondo } from './saldo.js';

export const CABECERA_CSV = [
  'Fecha',
  'Movimiento',
  'Concepto',
  'Proveedor',
  'Estado',
  'Motivo',
  'Monto',
  'Efecto en el saldo',
  'Saldo acumulado',
  'Cargado por',
  'Reintegro',
] as const;

export type TipoMovimiento =
  'ASIGNACION' | 'AMPLIACION' | 'GASTO' | 'REINTEGRO';

export type MovimientoCsv = {
  tipo: TipoMovimiento;
  /** Día del movimiento (YYYY-MM-DD). */
  fecha: string;
  /** Desempate dentro del día: el instante de creación (ISO). */
  orden: string;
  concepto: string | null;
  proveedor: string | null;
  estado: EstadoGasto | null;
  motivo: string | null;
  monto: string;
  /** Quién lo cargó o registró. */
  cargadoPor: string;
  /** Id del reintegro (del gasto reintegrado o del propio reintegro). */
  reintegro: string | null;
};

const MOVIMIENTO: Record<TipoMovimiento, string> = {
  ASIGNACION: 'Asignación',
  AMPLIACION: 'Ampliación',
  GASTO: 'Gasto',
  REINTEGRO: 'Reintegro',
};

export const ESTADO_TEXTO: Record<EstadoGasto, string> = {
  CARGADO: 'Cargado',
  APROBADO: 'Aprobado',
  RECHAZADO: 'Rechazado',
  REINTEGRADO: 'Reintegrado',
};

/** Celda de texto: neutraliza fórmulas y pone comillas cuando hace falta. */
export function celda(v: string | null | undefined): string {
  let s = v ?? '';
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** "1234.5" → "1234,50". */
export const numeroAr = (v: string) => texto(dec(v)).replace('.', ',');

/** "2031-03-05" → "05/03/2031". */
const diaAr = (d: string) => {
  const [a, m, dd] = d.split('-');
  return `${dd}/${m}/${a}`;
};

const linea = (cs: string[]) => `${cs.join(';')}\r\n`;

/** Fila de total: etiqueta en "Movimiento" y el valor en "Monto". */
const fila = (
  movimiento: string,
  monto: string,
  o: { estado?: string; saldo?: string } = {},
) =>
  linea([
    '',
    movimiento,
    '',
    '',
    o.estado ?? '',
    '',
    numeroAr(monto),
    '',
    o.saldo === undefined ? '' : numeroAr(o.saldo),
    '',
    '',
  ]);

export function rendicionCsv(
  movimientos: readonly MovimientoCsv[],
  r: ResumenFondo,
): string {
  const ordenados = [...movimientos].sort(
    (x, y) => x.fecha.localeCompare(y.fecha) || x.orden.localeCompare(y.orden),
  );
  let acumulado = dec('0');
  const cuerpo = ordenados.map((m) => {
    const monto = dec(m.monto);
    const efecto = m.tipo === 'GASTO' ? restar(dec('0'), monto) : monto;
    acumulado = sumar(acumulado, efecto);
    return linea([
      diaAr(m.fecha),
      MOVIMIENTO[m.tipo],
      celda(m.concepto),
      celda(m.proveedor),
      m.estado ? ESTADO_TEXTO[m.estado] : '',
      celda(m.motivo),
      numeroAr(texto(monto)),
      numeroAr(texto(efecto)),
      numeroAr(texto(acumulado)),
      celda(m.cargadoPor),
      celda(m.reintegro),
    ]);
  });
  const totales = [
    fila('Asignado', r.asignado),
    ...ESTADOS_GASTO.map((e) =>
      fila('Total gastado', r.gastado[e], { estado: ESTADO_TEXTO[e] }),
    ),
    fila('Total reintegrado', r.reintegrado),
    fila('Saldo', r.saldo, { saldo: r.saldo }),
  ];
  return `\uFEFF${linea([...CABECERA_CSV])}${cuerpo.join('')}${totales.join('')}`;
}
