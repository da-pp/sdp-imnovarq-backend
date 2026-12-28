// Spec 011 (plan §6.4): proyecciones de caja chica. Copian los campos: nunca
// se devuelven modelos de Prisma ni Decimal (regla de serializadores, D-015).
// De la obra solo van id, nombre y estado, para cualquier perfil (H11).
import type { EstadoObra } from '../../generated/prisma/enums.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { UsuarioActual } from '../auth/sesion-actual.js';
import { aDia } from '../cronograma/dias.js';
import { dec, texto } from '../presupuestos/dominio/decimal.js';
import { esResponsable } from './acceso.js';
import { admiteCarga } from './dominio/obra.js';
import { resumen, superaSaldo } from './dominio/saldo.js';

/** Decimal de Prisma (o texto) a pesos con dos decimales, sin pasar por float. */
export const pesos = (v: { toString(): string }) => texto(dec(v.toString()));

const PERSONA = { select: { id: true, nombre: true, apellido: true } } as const;
const RESPONSABLE = {
  select: { id: true, nombre: true, apellido: true, perfil: true },
} as const;
const OBRA = { select: { id: true, nombre: true, estado: true } } as const;
const POR_FECHA = [{ fecha: 'asc' }, { createdAt: 'asc' }] as const;

type Persona = { id: string; nombre: string; apellido: string };

export const persona = (p: Persona) => ({
  id: p.id,
  nombre: p.nombre,
  apellido: p.apellido,
});
export const personaONull = (p: Persona | null) => (p ? persona(p) : null);
export const responsableRef = (p: Persona & { perfil: string }) => ({
  ...persona(p),
  perfil: p.perfil,
});
export const obraRef = (o: {
  id: string;
  nombre: string;
  estado: EstadoObra;
}) => ({
  id: o.id,
  nombre: o.nombre,
  estado: o.estado,
});

// ── Gasto ─────────────────────────────────────────────────────────────────────

export const INCLUDE_GASTO = {
  cargador: PERSONA,
  revisor: PERSONA,
} satisfies Prisma.GastoCajaChicaInclude;

export type GastoConDetalle = Prisma.GastoCajaChicaGetPayload<{
  include: typeof INCLUDE_GASTO;
}>;

export const gastoVista = (g: GastoConDetalle) => ({
  id: g.id,
  concepto: g.concepto,
  monto: pesos(g.monto),
  fecha: aDia(g.fecha),
  proveedor: g.proveedor,
  estado: g.estado,
  superaSaldo: superaSaldo(g.saldoTrasCarga),
  saldoTrasCarga: pesos(g.saldoTrasCarga),
  motivo: g.motivo,
  cargadoPor: persona(g.cargador),
  revisadoPor: personaONull(g.revisor),
  revisadoEn: g.revisadoEn?.toISOString() ?? null,
  reintegroId: g.reintegroId,
  tieneRecibo: true,
  version: g.version,
});

// ── Ampliación y reintegro ───────────────────────────────────────────────────

export const INCLUDE_AMPLIACION = {
  registrador: PERSONA,
} satisfies Prisma.AmpliacionCajaChicaInclude;

export type AmpliacionConDetalle = Prisma.AmpliacionCajaChicaGetPayload<{
  include: typeof INCLUDE_AMPLIACION;
}>;

export const ampliacionVista = (a: AmpliacionConDetalle) => ({
  id: a.id,
  monto: pesos(a.monto),
  fecha: aDia(a.fecha),
  nota: a.nota,
  registradaPor: persona(a.registrador),
  tieneComprobante: true,
});

export const INCLUDE_REINTEGRO = {
  registrador: PERSONA,
  gastos: { select: { id: true }, orderBy: { id: 'asc' } },
} satisfies Prisma.ReintegroCajaChicaInclude;

export type ReintegroConDetalle = Prisma.ReintegroCajaChicaGetPayload<{
  include: typeof INCLUDE_REINTEGRO;
}>;

export const reintegroVista = (r: ReintegroConDetalle) => ({
  id: r.id,
  monto: pesos(r.monto),
  medio: r.medio,
  fecha: aDia(r.fecha),
  gastoIds: r.gastos.map((g) => g.id),
  registradoPor: persona(r.registrador),
  tieneComprobante: true,
});

// ── Fondo, resumen y rendición ───────────────────────────────────────────────

/** Movimientos que entran en el saldo (regla 4). */
export const INCLUDE_MOVIMIENTOS = {
  ampliaciones: { select: { monto: true } },
  reintegros: { select: { monto: true } },
  gastos: { select: { monto: true, estado: true } },
} satisfies Prisma.FondoCajaChicaInclude;

export const resumenDe = (f: {
  montoInicial: { toString(): string };
  ampliaciones: readonly { monto: { toString(): string } }[];
  reintegros: readonly { monto: { toString(): string } }[];
  gastos: readonly {
    monto: { toString(): string };
    estado: Parameters<typeof resumen>[0]['gastos'][number]['estado'];
  }[];
}) =>
  resumen({
    inicial: f.montoInicial,
    ampliaciones: f.ampliaciones.map((a) => a.monto),
    reintegros: f.reintegros.map((r) => r.monto),
    gastos: f.gastos,
  });

export const INCLUDE_LISTA = {
  obra: OBRA,
  responsable: RESPONSABLE,
  ...INCLUDE_MOVIMIENTOS,
} satisfies Prisma.FondoCajaChicaInclude;

export type FondoDeLista = Prisma.FondoCajaChicaGetPayload<{
  include: typeof INCLUDE_LISTA;
}>;

/** Fila de GET /caja-chica (CA-4.2): saldo por obra y pendientes. */
export const fondoDeListaVista = (f: FondoDeLista) => ({
  id: f.id,
  obra: obraRef(f.obra),
  responsable: responsableRef(f.responsable),
  resumen: resumenDe(f),
  pendientes: {
    porAprobar: f.gastos.filter((g) => g.estado === 'CARGADO').length,
    porReintegrar: f.gastos.filter((g) => g.estado === 'APROBADO').length,
  },
});

export const INCLUDE_RENDICION = {
  obra: OBRA,
  responsable: RESPONSABLE,
  asignador: PERSONA,
  ampliaciones: { include: INCLUDE_AMPLIACION, orderBy: [...POR_FECHA] },
  gastos: { include: INCLUDE_GASTO, orderBy: [...POR_FECHA] },
  reintegros: { include: INCLUDE_REINTEGRO, orderBy: [...POR_FECHA] },
} satisfies Prisma.FondoCajaChicaInclude;

export type FondoConRendicion = Prisma.FondoCajaChicaGetPayload<{
  include: typeof INCLUDE_RENDICION;
}>;

/** Acciones que la web muestra; el backend decide (Constitución II). */
export function puedo(
  u: UsuarioActual,
  f: { responsableId: string; obra: { estado: EstadoObra } },
) {
  const abierta = admiteCarga(f.obra.estado);
  const adm = u.perfil === 'ADMINISTRACION';
  return {
    cargarGasto: esResponsable(u, f) && abierta,
    aprobar: u.perfil === 'ARQUITECTA',
    reintegrar: adm,
    ampliar: adm && abierta,
    cambiarResponsable: adm,
  };
}

/** GET /obras/:obraId/caja-chica (CA-5.1, CA-5.2). */
export const rendicionVista = (f: FondoConRendicion, u: UsuarioActual) => ({
  fondo: {
    id: f.id,
    version: f.version,
    obra: obraRef(f.obra),
    responsable: responsableRef(f.responsable),
    montoInicial: pesos(f.montoInicial),
    fecha: aDia(f.fecha),
    tieneComprobante: true,
    asignadoPor: persona(f.asignador),
  },
  resumen: resumenDe(f),
  ampliaciones: f.ampliaciones.map(ampliacionVista),
  gastos: f.gastos.map(gastoVista),
  reintegros: f.reintegros.map(reintegroVista),
  puedo: puedo(u, f),
});
