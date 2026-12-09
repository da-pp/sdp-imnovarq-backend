import { Injectable } from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import type { Cuota, Prisma } from '../../../generated/prisma/client.js';
import { EVENTOS_COBROS } from '../eventos.js';

type Tx = Prisma.TransactionClient;

export type SenaValidada = { presupuestoId: string; cuotaId: string };
export type AdicionalValidado = SenaValidada & { obraId: string };

/** "2026-12-08" + 25 días → 2027-01-02 (fechas sin hora, en UTC). */
export const sumarDias = (fecha: string, dias: number) => {
  const d = new Date(`${fecha}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d;
};

/**
 * RF-3: la seña pagada por su total (la validación y el pago manual ya lo
 * exigen) es el único disparador de la obra (Constitución I). Corre en la
 * transacción del pago, así el evento sale una sola vez.
 */
@Injectable()
export class Sena {
  constructor(private readonly outbox: Outbox<Tx>) {}

  /**
   * Keys propias por evento: el outbox retiene los mensajes de una key
   * mientras uno anterior reintenta, y la 005 recién consume estos.
   */
  async alPagar(tx: Tx, cuota: Cuota, fechaAcreditacion: string) {
    if (!cuota.esSena) return;
    await this.fijarRelativas(tx, cuota.presupuestoId, fechaAcreditacion);
    if (cuota.obraId)
      await this.outbox.add(tx, {
        topic: EVENTOS_COBROS.adicionalValidado,
        key: `adicional-${cuota.presupuestoId}`,
        payload: {
          presupuestoId: cuota.presupuestoId,
          obraId: cuota.obraId,
          cuotaId: cuota.id,
        } satisfies AdicionalValidado,
      });
    else
      await this.outbox.add(tx, {
        topic: EVENTOS_COBROS.senaValidada,
        key: `sena-${cuota.presupuestoId}`,
        payload: {
          presupuestoId: cuota.presupuestoId,
          cuotaId: cuota.id,
        } satisfies SenaValidada,
      });
  }

  /**
   * CA-3.4: las cuotas "a N días del anticipo" toman fecha desde la
   * acreditación de la seña (N-004). Llevarlas al cronograma es de la 006.
   */
  private async fijarRelativas(
    tx: Tx,
    presupuestoId: string,
    fechaAcreditacion: string,
  ) {
    const relativas = await tx.cuota.findMany({
      where: {
        presupuestoId,
        disparadorTipo: 'RELATIVO',
        estado: { not: 'PAGADA' },
      },
    });
    for (const c of relativas) {
      const dias = Number(
        (c.disparadorValor as { dias?: number } | null)?.dias,
      );
      if (!Number.isInteger(dias)) continue;
      await tx.cuota.update({
        where: { id: c.id },
        data: {
          fechaPrevista: sumarDias(fechaAcreditacion, dias),
          version: { increment: 1 },
        },
      });
    }
  }
}
