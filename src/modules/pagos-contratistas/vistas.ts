// Spec 010: proyecciones de pagos y anticipos por perfil (plan §6.5). La
// Arquitecta no recibe la cuenta de destino: la clave no se manda.
import type { Prisma } from '../../generated/prisma/client.js';
import { aDia } from '../cronograma/dias.js';
import {
  CERO,
  type Dec,
  dec,
  sumar,
  texto,
} from '../presupuestos/dominio/decimal.js';
import type { MiradaPago } from './acceso.js';

/** Decimal de Prisma (o texto) a pesos con dos decimales, sin pasar por float. */
export const pesos = (v: { toString(): string }) => texto(dec(v.toString()));

export const sumarPesos = (vs: readonly { toString(): string }[]) =>
  texto(vs.reduce<Dec>((s, v) => sumar(s, dec(v.toString())), CERO));

const PERSONA = { select: { id: true, nombre: true, apellido: true } } as const;
const OBRA = { select: { id: true, nombre: true } } as const;

export const INCLUDE_PAGO = {
  contratista: PERSONA,
  tareas: {
    include: {
      tarea: {
        select: { id: true, titulo: true, aprobadaEn: true, obra: OBRA },
      },
    },
  },
  descuentos: true,
} satisfies Prisma.PagoContratistaInclude;

export type PagoConDetalle = Prisma.PagoContratistaGetPayload<{
  include: typeof INCLUDE_PAGO;
}>;

const porTexto = (x: string, y: string) => (x < y ? -1 : x > y ? 1 : 0);

export function pagoVista(p: PagoConDetalle, mirada: MiradaPago) {
  const tareas = [...p.tareas].sort(
    (x, y) =>
      (x.tarea.aprobadaEn?.getTime() ?? 0) -
        (y.tarea.aprobadaEn?.getTime() ?? 0) || porTexto(x.tareaId, y.tareaId),
  );
  const descuentos = [...p.descuentos].sort(
    (x, y) =>
      porTexto(x.anticipoId, y.anticipoId) || porTexto(x.tareaId, y.tareaId),
  );
  return {
    id: p.id,
    contratista: p.contratista,
    totalTareas: pesos(p.totalTareas),
    totalDescontado: pesos(p.totalDescontado),
    monto: pesos(p.monto),
    medio: p.medio,
    fecha: aDia(p.fecha),
    tieneComprobante: p.comprobanteArchivoId !== null,
    ...(mirada === 'ADM' && {
      cuentaDestino:
        p.cbuDestino || p.aliasDestino
          ? { cbu: p.cbuDestino, alias: p.aliasDestino }
          : null,
    }),
    registradoPor: p.registradoPor,
    registradoEn: p.createdAt.toISOString(),
    tareas: tareas.map((t) => ({
      tareaId: t.tareaId,
      titulo: t.tarea.titulo,
      obra: t.tarea.obra,
      monto: pesos(t.monto),
      descontado: sumarPesos(
        p.descuentos.filter((d) => d.tareaId === t.tareaId).map((d) => d.monto),
      ),
    })),
    descuentos: descuentos.map((d) => ({
      anticipoId: d.anticipoId,
      tareaId: d.tareaId,
      monto: pesos(d.monto),
    })),
  };
}

export const INCLUDE_ANTICIPO = {
  contratista: PERSONA,
  obra: OBRA,
  tarea: { select: { id: true, titulo: true } },
} satisfies Prisma.AnticipoInclude;

export type AnticipoConDetalle = Prisma.AnticipoGetPayload<{
  include: typeof INCLUDE_ANTICIPO;
}>;

export function anticipoVista(a: AnticipoConDetalle) {
  return {
    id: a.id,
    contratista: a.contratista,
    obra: a.obra,
    tarea: a.tarea,
    monto: pesos(a.monto),
    saldo: pesos(a.saldo),
    medio: a.medio,
    fecha: aDia(a.fecha),
    nota: a.nota,
    tieneComprobante: true,
    registradoPor: a.registradoPor,
    registradoEn: a.createdAt.toISOString(),
  };
}

/** Anticipo con saldo, para a pagar y mis cobros. */
export const anticipoPendienteVista = (a: AnticipoConDetalle) => ({
  id: a.id,
  obra: a.obra,
  tarea: a.tarea,
  monto: pesos(a.monto),
  saldo: pesos(a.saldo),
  fecha: aDia(a.fecha),
});
