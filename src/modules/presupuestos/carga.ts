import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import type { Prisma } from '../../generated/prisma/client.js';
import {
  calcular,
  type EntradaCalculo,
  type ResultadoCalculo,
} from './dominio/calculadora.js';
import { dec, texto } from './dominio/decimal.js';

/** Todo lo que necesitan las vistas, en el orden de presentación. */
export const COMPLETO = {
  ambientes: {
    orderBy: [{ orden: 'asc' }, { createdAt: 'asc' }],
    include: { items: { orderBy: [{ orden: 'asc' }, { createdAt: 'asc' }] } },
  },
  partidas: { orderBy: { numero: 'asc' } },
  cuotas: { orderBy: { numero: 'asc' } },
  clausulas: { orderBy: { orden: 'asc' } },
  siguiente: { select: { id: true } },
} satisfies Prisma.PresupuestoInclude;

export type PresupuestoCompleto = Prisma.PresupuestoGetPayload<{
  include: typeof COMPLETO;
}>;

type Cliente = Prisma.TransactionClient;

/** IVA general (D-004): solo se discrimina con el parámetro del presupuesto. */
export const IVA_PORCENTAJE = '21';
/** Vigencia por defecto (CA-5.3, MVP §16). */
export const VIGENCIA_DIAS = 7;

export const fijo = (
  v: Prisma.Decimal | string | null | undefined,
  escala = 2,
) => (v == null ? null : texto(dec(v.toString()), escala));

export async function cargar(
  db: Cliente,
  id: string,
): Promise<PresupuestoCompleto> {
  const p = await db.presupuesto.findUnique({
    where: { id },
    include: COMPLETO,
  });
  if (!p) throw new ErrorNegocio('NO_ENCONTRADO');
  return p;
}

/** Entrada de la calculadora; `partidasIncluidas` para la aceptación parcial. */
export function entradaCalculo(
  p: PresupuestoCompleto,
  partidasIncluidas?: string[],
): EntradaCalculo {
  return {
    tipo: p.tipo,
    pctImprevistos: p.pctImprevistos.toString(),
    iva: p.discriminaIva ? { porcentaje: IVA_PORCENTAJE } : null,
    ambientes: p.ambientes.map((a) => ({
      id: a.id,
      items: a.items.map((i) => ({
        rubroId: i.rubroId,
        cantidad: i.cantidad.toString(),
        costoMo: i.costoMo.toString(),
        precioMo: i.precioMo.toString(),
        costoMat: i.costoMat.toString(),
        precioMat: i.precioMat.toString(),
        matACargoCliente: i.matACargoCliente,
      })),
    })),
    partidas: p.partidas.map((x) => ({
      id: x.id,
      costo: x.costo.toString(),
      precio: x.precio.toString(),
    })),
    partidasIncluidas,
  };
}

export const totalesDe = (
  p: PresupuestoCompleto,
  partidasIncluidas?: string[],
): ResultadoCalculo => calcular(entradaCalculo(p, partidasIncluidas));

/** `PRE-2026-0001 v2` (CA-5.4). */
export const codigoDe = (p: { numero: string; version: number }) =>
  `${p.numero} v${p.version}`;

/**
 * Siguiente número del año, en la transacción del alta: sin huecos ni
 * repetidos aunque se creen varios a la vez (plan §4, CA-5.4).
 */
export async function siguienteNumero(tx: Cliente, anio: number) {
  const [fila] = await tx.$queryRaw<{ ultimo: number }[]>`
    INSERT INTO numeracion_presupuestos (anio, ultimo) VALUES (${anio}, 1)
    ON CONFLICT (anio) DO UPDATE SET ultimo = numeracion_presupuestos.ultimo + 1
    RETURNING ultimo`;
  return `PRE-${anio}-${String(fila.ultimo).padStart(4, '0')}`;
}

/**
 * Toma el borrador para editarlo (CA-12.3, plan §4.5): bloquea la fila, exige
 * Borrador y, si llega, que `actualizadoEn` sea el último que vio quien edita.
 * Marca el cambio, así cualquier edición del contenido mueve `actualizadoEn`.
 */
export async function tomarBorrador(
  tx: Cliente,
  id: string,
  actualizadoEn?: string,
) {
  const [fila] = await tx.$queryRaw<
    { estado: string; tipo: 'OBRA' | 'ENCARGO'; updated_at: Date }[]
  >`SELECT estado::text, tipo::text, updated_at FROM presupuestos
    WHERE id = ${id}::uuid FOR UPDATE`;
  if (!fila) throw new ErrorNegocio('NO_ENCONTRADO');
  if (fila.estado !== 'BORRADOR')
    throw new ErrorNegocio('PRESUPUESTO_NO_EDITABLE');
  if (
    actualizadoEn &&
    new Date(actualizadoEn).getTime() !== fila.updated_at.getTime()
  )
    throw new ErrorNegocio('PRESUPUESTO_MODIFICADO');
  await tx.presupuesto.update({
    where: { id },
    data: { updatedAt: new Date() },
  });
  return { tipo: fila.tipo };
}

export function exigirTipo(tipo: 'OBRA' | 'ENCARGO', esperado: string) {
  if (tipo !== esperado) throw new ErrorNegocio('TIPO_INCOMPATIBLE');
}
