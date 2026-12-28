// Spec 012 (plan §6.7): proyecciones de la cuenta del cliente. Copian los
// campos: nunca se devuelven modelos de Prisma ni Decimal (regla de
// serializadores, D-015). Al cliente no le llegan ids de usuarios internos ni
// datos de la compra de la 009 (compra, pedidos, tareas, contratistas): por eso
// ninguna proyección los trae, para ningún perfil.
import type { Prisma } from '../../generated/prisma/client.js';
import type {
  EstadoObra,
  Moneda,
  ModalidadCuentaCliente,
} from '../../generated/prisma/enums.js';
import type { UsuarioActual } from '../auth/sesion-actual.js';
import { aDia, aDiaONull } from '../cronograma/dias.js';
import { nombreCliente } from '../cobros/vistas.js';
import {
  comparar,
  dec,
  restar,
  texto,
} from '../presupuestos/dominio/decimal.js';
import { admiteDevolucion, admiteMovimiento } from './dominio/obra.js';
import { minimoDe, umbralDe } from './dominio/parametros.js';
import { type ResumenCuenta, resumen } from './dominio/saldo.js';

/** Decimal de Prisma (o texto) con dos decimales, sin pasar por float. */
export const monto = (v: { toString(): string }) => texto(dec(v.toString()));
export const montoONull = (v: { toString(): string } | null) =>
  v === null ? null : monto(v);
const instante = (d: Date | null) => d?.toISOString() ?? null;

/** Valores globales que la cuenta usa cuando no tiene los suyos (regla 6, H7). */
export type Globales = {
  umbralPorDefecto: (moneda: Moneda) => string;
  reposicionPct: number;
};

// ── Saldo ────────────────────────────────────────────────────────────────────

/** Lo que entra en el saldo, el mínimo y la imputación. */
export const INCLUDE_SALDO = {
  movimientos: {
    select: {
      tipo: true,
      estado: true,
      monto: true,
      revisadoEn: true,
      createdAt: true,
    },
  },
  gastos: {
    select: { id: true, estado: true, monto: true, computableEn: true },
  },
  solicitudes: { select: { estado: true } },
} satisfies Prisma.CuentaClienteInclude;

export type CuentaConSaldo = Prisma.CuentaClienteGetPayload<{
  include: typeof INCLUDE_SALDO;
}>;

export type ResumenVista = ResumenCuenta & {
  /** Mínimo del fondo (solo FONDO_ANTICIPADO); null en cuenta corriente. */
  minimo: string | null;
  bajoMinimo: boolean;
};

/** Último depósito validado del fondo (H7), o null. */
export function ultimoDeposito(c: Pick<CuentaConSaldo, 'movimientos'>) {
  const ds = c.movimientos
    .filter((m) => m.tipo === 'DEPOSITO' && m.estado === 'VALIDADO' && m.monto)
    .sort(
      (a, b) =>
        (b.revisadoEn ?? b.createdAt).getTime() -
        (a.revisadoEn ?? a.createdAt).getTime(),
    );
  return ds[0]?.monto ?? null;
}

/** Mínimo efectivo de la cuenta: el propio o el % del último depósito (H7). */
export const minimoEfectivo = (
  c: CuentaConSaldo & { minimoReposicion: { toString(): string } | null },
  pct: number,
) => minimoDe(c, ultimoDeposito(c), pct);

export function resumenDe(
  c: CuentaConSaldo & {
    modalidad: ModalidadCuentaCliente;
    minimoReposicion: { toString(): string } | null;
  },
  pct: number,
): ResumenVista {
  const r = resumen(c);
  if (c.modalidad !== 'FONDO_ANTICIPADO')
    return { ...r, minimo: null, bajoMinimo: false };
  const minimo = minimoEfectivo(c, pct);
  return {
    ...r,
    minimo,
    bajoMinimo: comparar(dec(r.saldo), dec(minimo)) < 0,
  };
}

/** Créditos netos (acreditado − devuelto) para la imputación (H4). */
export const creditosNetos = (r: ResumenCuenta) =>
  texto(restar(dec(r.acreditado), dec(r.devuelto)));

// ── Cuenta ───────────────────────────────────────────────────────────────────

export type CuentaParaVista = CuentaConSaldo & {
  id: string;
  version: number;
  moneda: Moneda;
  modalidad: ModalidadCuentaCliente;
  umbral: { toString(): string } | null;
  minimoReposicion: { toString(): string } | null;
};

/** Cuenta con el umbral y el mínimo efectivos (plan §12, T004–T007). */
export function cuentaVista(c: CuentaParaVista, g: Globales) {
  const r = resumenDe(c, g.reposicionPct);
  return {
    id: c.id,
    version: c.version,
    moneda: c.moneda,
    modalidad: c.modalidad,
    umbral: umbralDe(c, g.umbralPorDefecto(c.moneda)),
    umbralPorDefecto: c.umbral === null,
    minimoReposicion: minimoEfectivo(c, g.reposicionPct),
    minimoPorDefecto: c.minimoReposicion === null,
    bajoMinimo: r.bajoMinimo,
    resumen: r,
  };
}

/** H9: saldo cero, sin comprobantes por validar ni gastos por aceptar. */
export const liquidadaDe = (rs: readonly ResumenCuenta[]) =>
  rs.every(
    (r) => r.sentido === 'CERO' && r.porValidar === 0 && r.porAceptar === 0,
  );

// ── Solicitud, gasto, movimiento e historial ─────────────────────────────────

export const INCLUDE_SOLICITUD = {
  gasto: { select: { id: true } },
} satisfies Prisma.SolicitudGastoClienteInclude;

export type SolicitudConDetalle = Prisma.SolicitudGastoClienteGetPayload<{
  include: typeof INCLUDE_SOLICITUD;
}>;

export const solicitudVista = (s: SolicitudConDetalle) => ({
  id: s.id,
  cuentaId: s.cuentaId,
  concepto: s.concepto,
  proveedor: s.proveedor,
  montoEstimado: monto(s.montoEstimado),
  nota: s.nota,
  estado: s.estado,
  motivo: s.motivo,
  respondidaEn: instante(s.respondidaEn),
  gastoId: s.gasto?.id ?? null,
  version: s.version,
});

export const INCLUDE_GASTO = {
  solicitud: { select: { montoEstimado: true } },
  compra: { select: { comprobanteArchivoId: true } },
} satisfies Prisma.GastoClienteInclude;

export type GastoConDetalle = Prisma.GastoClienteGetPayload<{
  include: typeof INCLUDE_GASTO;
}>;

/** Archivo del ticket: el propio o, si es de una compra, su comprobante vigente (H14). */
export const ticketDe = (g: GastoConDetalle) =>
  g.ticketArchivoId ?? g.compra?.comprobanteArchivoId ?? null;

export const gastoVista = (g: GastoConDetalle) => ({
  id: g.id,
  cuentaId: g.cuentaId,
  origen: g.origen,
  concepto: g.concepto,
  proveedor: g.proveedor,
  monto: monto(g.monto),
  montoEstimado: g.solicitud ? monto(g.solicitud.montoEstimado) : null,
  fecha: aDia(g.fecha),
  aNombreDe: g.aNombreDe,
  estado: g.estado,
  tieneTicket: ticketDe(g) !== null,
  motivo: g.motivoRechazo,
  aceptadoEn: instante(g.aceptadoEn),
  rechazadoEn: instante(g.rechazadoEn),
  pagadoEn: instante(g.pagadoEn),
  cargadoEn: g.createdAt.toISOString(),
  version: g.version,
});

type MovimientoBase = Prisma.MovimientoCuentaClienteGetPayload<object>;

export const movimientoVista = (m: MovimientoBase) => ({
  id: m.id,
  cuentaId: m.cuentaId,
  tipo: m.tipo,
  estado: m.estado,
  montoDeclarado: monto(m.montoDeclarado),
  monto: montoONull(m.monto),
  fecha: aDia(m.fecha),
  fechaAcreditacion: aDiaONull(m.fechaAcreditacion),
  medio: m.medio,
  motivo: m.motivoRechazo,
  recibo:
    m.reciboNumero !== null
      ? {
          numero: m.reciboNumero,
          emitidoEn: instante(
            m.reciboEmitidoEn ?? m.revisadoEn ?? m.createdAt,
          )!,
        }
      : null,
  tieneComprobante: true,
  version: m.version,
});

type CambioBase = Prisma.CambioCuentaClienteGetPayload<object>;

/** Historial de la cuenta (CA-1.2), sin el id de quien cambió (Const. II). */
export const cambioVista = (c: CambioBase) => ({
  id: c.id,
  cuentaId: c.cuentaId,
  detalle: JSON.parse(JSON.stringify(c.detalle)) as Record<string, unknown>,
  fecha: c.createdAt.toISOString(),
});

// ── Vista por obra ───────────────────────────────────────────────────────────

const POR_ALTA = [{ createdAt: 'asc' }, { id: 'asc' }] as const;

export const INCLUDE_VISTA = {
  ...INCLUDE_SALDO,
  cambios: { orderBy: [...POR_ALTA] },
} satisfies Prisma.CuentaClienteInclude;

export type CuentaDeVista = Prisma.CuentaClienteGetPayload<{
  include: typeof INCLUDE_VISTA;
}>;

/** Acciones que la web muestra; el backend decide (Constitución II). */
export function puedo(
  u: UsuarioActual,
  obra: { estado: EstadoObra },
  o: { hayCuentas: boolean; decide: boolean },
) {
  const abierta = admiteMovimiento(obra.estado);
  const arq = u.perfil === 'ARQUITECTA';
  const adm = u.perfil === 'ADMINISTRACION';
  return {
    configurar: arq && abierta,
    solicitar: arq && abierta && o.hayCuentas,
    cargarGasto: arq && abierta && o.hayCuentas,
    decidir: o.decide && abierta && o.hayCuentas,
    pagar: o.decide && abierta && o.hayCuentas,
    validar: adm,
    registrarPago: adm && abierta && o.hayCuentas,
    devolver: adm && admiteDevolucion(obra.estado) && o.hayCuentas,
  };
}

export const obraRef = (o: {
  id: string;
  nombre: string;
  estado: EstadoObra;
}) => ({ id: o.id, nombre: o.nombre, estado: o.estado });

/** GET /obras/:obraId/cuenta-cliente (CA-4.1). */
export function vistaObra(e: {
  obra: { id: string; nombre: string; estado: EstadoObra };
  cuentas: readonly CuentaDeVista[];
  solicitudes: readonly SolicitudConDetalle[];
  gastos: readonly GastoConDetalle[];
  movimientos: readonly MovimientoBase[];
  globales: Globales;
  puedo: ReturnType<typeof puedo>;
}) {
  const cuentas = e.cuentas.map((c) => cuentaVista(c, e.globales));
  return {
    obra: obraRef(e.obra),
    cuentas,
    solicitudes: e.solicitudes.map(solicitudVista),
    gastos: e.gastos.map(gastoVista),
    movimientos: e.movimientos.map(movimientoVista),
    historial: e.cuentas.flatMap((c) => c.cambios.map(cambioVista)),
    liquidada: liquidadaDe(cuentas.map((c) => c.resumen)),
    puedo: e.puedo,
  };
}

// ── Lista del estudio ────────────────────────────────────────────────────────

export const INCLUDE_LISTA = {
  ...INCLUDE_SALDO,
  obra: {
    select: {
      id: true,
      nombre: true,
      estado: true,
      cliente: {
        select: { nombre: true, apellido: true, razonSocial: true },
      },
    },
  },
} satisfies Prisma.CuentaClienteInclude;

export type CuentaDeLista = Prisma.CuentaClienteGetPayload<{
  include: typeof INCLUDE_LISTA;
}>;

/** Fila de GET /gastos-cliente/cuentas (plan §6.1). */
export const cuentaDeListaVista = (c: CuentaDeLista, pct: number) => ({
  id: c.id,
  obra: obraRef(c.obra),
  cliente: { nombre: nombreCliente(c.obra.cliente) },
  moneda: c.moneda,
  modalidad: c.modalidad,
  resumen: resumenDe(c, pct),
});
