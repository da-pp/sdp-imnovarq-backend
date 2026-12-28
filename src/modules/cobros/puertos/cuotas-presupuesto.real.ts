import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../../generated/prisma/client.js';
import type { Moneda } from '../../../generated/prisma/enums.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import {
  CERO,
  type Dec,
  dec,
  sumar,
  texto,
} from '../../presupuestos/dominio/decimal.js';
import { disparadorEnTexto } from '../../presupuestos/dominio/variables.js';
import type {
  CuotasPresupuestoPort,
  MontoMoneda,
  ResumenCuotas,
} from './cuotas-presupuesto.js';

const MONEDAS: readonly Moneda[] = ['ARS', 'USD'];

const dia = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

function porMoneda(montos: { moneda: Moneda; monto: Dec }[]): MontoMoneda[] {
  const m = new Map<Moneda, Dec>();
  for (const x of montos)
    m.set(x.moneda, sumar(m.get(x.moneda) ?? CERO, x.monto));
  return MONEDAS.filter((x) => m.has(x)).map((moneda) => ({
    moneda,
    monto: texto(m.get(moneda)!),
  }));
}

/** CUOTAS_PRESUPUESTO sobre `cuotas` y `pagos` (plan 014 §6.6), en decimal exacto. */
@Injectable()
export class CuotasPresupuestoReal implements CuotasPresupuestoPort {
  constructor(private readonly prisma: PrismaService) {}

  async anticipo(presupuestoId: string, tx?: Prisma.TransactionClient) {
    const c = await (tx ?? this.prisma).cuota.findFirst({
      where: { presupuestoId, esSena: true, estado: 'PAGADA' },
      select: { id: true, pagos: { select: { fechaAcreditacion: true } } },
    });
    const pago = c?.pagos[0];
    return c && pago
      ? { cuotaId: c.id, fechaAcreditacion: dia(pago.fechaAcreditacion)! }
      : null;
  }

  async resumen(presupuestoIds: string[]) {
    const ids = [...new Set(presupuestoIds)];
    const cuotas = ids.length
      ? await this.prisma.cuota.findMany({
          where: { presupuestoId: { in: ids }, estado: { not: 'ANULADA' } },
          orderBy: [{ presupuestoId: 'asc' }, { numero: 'asc' }],
        })
      : [];
    const r = new Map<string, ResumenCuotas>();
    for (const id of ids) {
      const propias = cuotas.filter((c) => c.presupuestoId === id);
      r.set(id, {
        cuotas: propias.map((c) => ({
          id: c.id,
          numero: c.numero,
          concepto: c.concepto,
          monto: texto(dec(c.monto.toString())),
          moneda: c.moneda,
          estado: c.estado,
          disparadorTipo: c.disparadorTipo,
          disparador: disparadorEnTexto(
            c.disparadorTipo,
            (c.disparadorValor ?? null) as Record<string, unknown> | null,
          ),
          hito: (c.disparadorValor as { hito?: string } | null)?.hito ?? null,
          fechaPrevista: dia(c.fechaPrevista),
          version: c.version,
        })),
        total: porMoneda(
          propias.map((c) => ({
            moneda: c.moneda,
            monto: dec(c.monto.toString()),
          })),
        ),
        cobrado: porMoneda(
          propias
            .filter((c) => c.estado === 'PAGADA')
            .map((c) => ({ moneda: c.moneda, monto: dec(c.monto.toString()) })),
        ),
      });
    }
    return r;
  }
}
