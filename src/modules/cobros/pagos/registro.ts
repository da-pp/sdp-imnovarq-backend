import { Injectable } from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import type {
  MedioPago,
  Pago,
  Prisma,
  Recibo,
} from '../../../generated/prisma/client.js';
import { siguienteNumeroDe } from '../../numeracion/numeracion.js';
import { EVENTOS_COBROS } from '../eventos.js';
import { hoyEnArgentina } from '../disparadores/fechas.js';
import { Sena } from '../sena/sena.js';

type Tx = Prisma.TransactionClient;

export type EventoPago = { cuotaId: string; pagoId: string };
export type EventoRecibo = { reciboId: string };

/**
 * Lo común a validar un comprobante (RF-2) y a registrar un pago manual
 * (RF-4): el pago, la cuota pagada y su recibo numerado (RF-5), en la
 * transacción de quien llama, con la cuota ya bloqueada y su transición
 * comprobada.
 */
@Injectable()
export class RegistroPagos {
  constructor(
    private readonly outbox: Outbox<Tx>,
    private readonly sena: Sena,
  ) {}

  async registrar(
    tx: Tx,
    p: {
      id?: string;
      cuotaId: string;
      monto: string;
      moneda: 'ARS' | 'USD';
      medio: MedioPago;
      fechaAcreditacion: string;
      comprobanteIds?: string[];
      adjuntoId?: string | null;
      registradoPorId: string;
      ahora: Date;
    },
  ): Promise<{ pago: Pago; recibo: Recibo }> {
    const pago = await tx.pago.create({
      data: {
        id: p.id,
        cuotaId: p.cuotaId,
        monto: p.monto,
        moneda: p.moneda,
        medio: p.medio,
        fechaAcreditacion: new Date(`${p.fechaAcreditacion}T00:00:00Z`),
        comprobanteIds: p.comprobanteIds ?? [],
        adjuntoId: p.adjuntoId ?? null,
        registradoPorId: p.registradoPorId,
      },
    });
    const cuota = await tx.cuota.update({
      where: { id: p.cuotaId },
      data: { estado: 'PAGADA', pagadaEn: p.ahora, version: { increment: 1 } },
    });
    // Los comprobantes que siguen subidos ya no tienen qué validar: se cierran
    // para que no queden en el panel ni se rechacen después de pagada (T033).
    await tx.comprobante.updateMany({
      where: {
        cuotaId: p.cuotaId,
        estado: 'SUBIDO',
        id: { notIn: p.comprobanteIds ?? [] },
      },
      data: {
        estado: 'RECHAZADO',
        motivoRechazo: 'La cuota ya quedó pagada con otro pago',
        revisadoPorId: p.registradoPorId,
        revisadoEn: p.ahora,
      },
    });
    await this.sena.alPagar(tx, cuota, p.fechaAcreditacion);
    const recibo = await this.emitirRecibo(tx, {
      pagoId: pago.id,
      emitidoPorId: p.registradoPorId,
      ahora: p.ahora,
    });
    await this.outbox.add(tx, {
      topic: EVENTOS_COBROS.cuotaPagada,
      key: p.cuotaId,
      payload: { cuotaId: p.cuotaId, pagoId: pago.id } satisfies EventoPago,
    });
    return { pago, recibo };
  }

  /** CA-5.1: número correlativo del año; el PDF lo arma el worker (reciboEmitido). */
  async emitirRecibo(
    tx: Tx,
    r: { pagoId: string; emitidoPorId: string; ahora: Date },
  ): Promise<Recibo> {
    const recibo = await tx.recibo.create({
      data: {
        // Año en hora argentina: un pago del 31/12 a la noche es de ese año.
        numero: await siguienteNumeroDe(
          tx,
          'REC',
          hoyEnArgentina(r.ahora).getUTCFullYear(),
        ),
        pagoId: r.pagoId,
        emitidoPorId: r.emitidoPorId,
      },
    });
    await this.outbox.add(tx, {
      topic: EVENTOS_COBROS.reciboEmitido,
      key: recibo.id,
      payload: { reciboId: recibo.id } satisfies EventoRecibo,
    });
    return recibo;
  }
}
