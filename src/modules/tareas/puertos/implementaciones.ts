// Spec 007 (T027): implementaciones reales de los puertos que la 007 cumple
// para otras specs. Solo dependen de Prisma: TareasPuertosModule las exporta
// sin crear ciclos.
import { Injectable } from '@nestjs/common';
import type {
  TareaAbierta,
  TareasAbiertasPort,
} from '../../../common/puertos.js';
import type { Moneda } from '../../../generated/prisma/enums.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { hoyEnArgentina } from '../../cobros/disparadores/fechas.js';
import type { AvanceCertificadoPort } from '../../cobros/puertos/puertos.js';
import { aDia } from '../../cronograma/dias.js';
import type {
  Dia,
  EjecucionTareasPort,
  EstadoEjecucion,
} from '../../cronograma/puertos/puertos.js';
import type {
  ComprometidoPort,
  MontosObra,
} from '../../obras/puertos/puertos.js';
import { texto, sumar, CERO, dec } from '../../presupuestos/dominio/decimal.js';
import { avancePct, ejecutado } from '../dominio/avance.js';
import { ABIERTAS, ACEPTADAS } from '../dominio/estados.js';
import {
  leerTareasParaAvance,
  tareasParaAvance,
} from '../dominio/lector-avance.js';

const diaAR = (d: Date | null): Dia | null =>
  d ? aDia(hoyEnArgentina(d)) : null;

/** 006: estados reales, fechas reales, avance ponderado y aceptadas (CA-6.4, CA-11.1, S3). */
@Injectable()
export class EjecucionTareasReal implements EjecucionTareasPort {
  constructor(private readonly prisma: PrismaService) {}

  async estados(tareaIds: string[]): Promise<Map<string, EstadoEjecucion>> {
    const ts = await this.prisma.tarea.findMany({
      where: { id: { in: tareaIds } },
      select: { id: true, estado: true },
    });
    return new Map(ts.map((t) => [t.id, t.estado]));
  }

  /** CA-11.2: inicio real y aprobación, en día argentino. */
  async fechasReales(
    tareaIds: string[],
  ): Promise<Map<string, { inicio: Dia | null; fin: Dia | null }>> {
    const ts = await this.prisma.tarea.findMany({
      where: { id: { in: tareaIds } },
      select: { id: true, inicioReal: true, aprobadaEn: true },
    });
    return new Map(
      ts.map((t) => [
        t.id,
        { inicio: diaAR(t.inicioReal), fin: diaAR(t.aprobadaEn) },
      ]),
    );
  }

  async avance(tareaIds: string[]): Promise<string | null> {
    return avancePct(
      await leerTareasParaAvance(this.prisma, { id: { in: tareaIds } }),
    );
  }

  async aceptadas(tareaIds: string[]): Promise<Set<string>> {
    const ts = await this.prisma.tarea.findMany({
      where: {
        id: { in: tareaIds },
        estado: { in: [...ACEPTADAS] },
        // La que el contratista aceptó en su asignación vigente.
        asignacionVigente: { respuesta: 'ACEPTADA' },
      },
      select: { id: true },
    });
    return new Set(ts.map((t) => t.id));
  }
}

/** 004 CA-9.1: avance certificado de la obra del presupuesto. */
@Injectable()
export class AvanceCertificadoReal implements AvanceCertificadoPort {
  constructor(private readonly prisma: PrismaService) {}

  async avance(presupuestoId: string): Promise<string | null> {
    const obra = await this.prisma.obra.findUnique({
      where: { presupuestoId },
      select: { id: true },
    });
    if (!obra) return null;
    return avancePct(
      (await tareasParaAvance(this.prisma, [obra.id])).get(obra.id) ?? [],
    );
  }
}

/**
 * 005 CA-7.2 y CA-8.2: ejecutado según CA-11.4, en la base del total de
 * cuotas de esa moneda (la misma que el pagado), sin la cuota «Saldo por
 * cancelación» de la liquidación, que no es parte del total aceptado. Comprometido y gastos
 * siguen en cero hasta la 009 y la 014.
 */
@Injectable()
export class ComprometidoReal implements ComprometidoPort {
  constructor(private readonly prisma: PrismaService) {}

  async montos(obraId: string, moneda: Moneda): Promise<MontosObra> {
    const obra = await this.prisma.obra.findUnique({
      where: { id: obraId },
      select: { presupuestoId: true },
    });
    const saldos = (
      await this.prisma.liquidacionCancelacion.findMany({
        where: { obraId, cuotaId: { not: null } },
        select: { cuotaId: true },
      })
    ).map((l) => l.cuotaId as string);
    const cuotas = obra
      ? await this.prisma.cuota.findMany({
          where: {
            presupuestoId: obra.presupuestoId,
            moneda,
            id: { notIn: saldos },
          },
          select: { monto: true },
        })
      : [];
    const total = cuotas.reduce(
      (s, c) => sumar(s, dec(c.monto.toString())),
      CERO,
    );
    const tareas =
      (await tareasParaAvance(this.prisma, [obraId])).get(obraId) ?? [];
    return {
      ejecutado: ejecutado(tareas, texto(total)),
      comprometido: '0.00',
      gastos: '0.00',
    };
  }
}

/** 001: no se da de baja a un contratista con tareas abiertas. */
@Injectable()
export class TareasAbiertasReal implements TareasAbiertasPort {
  constructor(private readonly prisma: PrismaService) {}

  async deContratista(usuarioId: string): Promise<TareaAbierta[]> {
    const ts = await this.prisma.tarea.findMany({
      where: {
        contratistaPrevistoId: usuarioId,
        estado: { in: [...ABIERTAS] },
        asignacionVigente: { contratistaId: usuarioId },
      },
      select: { id: true, titulo: true, estado: true },
      orderBy: { titulo: 'asc' },
    });
    return ts;
  }
}
