import { Inject, Injectable, Logger } from '@nestjs/common';
import { OnOutboxMessage, Outbox } from '@nestjs/outbox';
import {
  NOTIFICADOR,
  type NotificadorPort,
  RELOJ,
  type RelojPort,
} from '../../../common/puertos.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { disparadorEnTexto } from '../../presupuestos/dominio/variables.js';
import { EVENTOS_PRESUPUESTO } from '../../presupuestos/eventos.js';
import { EVENTOS_COBROS, type EventoCuota } from '../eventos.js';
import { puede } from './estados.js';

type Tx = Prisma.TransactionClient;

/** Payload de presupuesto.aceptado (spec 003). */
type Aceptado = { presupuestoId: string; planPendiente?: boolean };

/** La fecha fija del disparador FECHA es el vencimiento (YYYY-MM-DD). */
const fechaFija = (tipo: string, valor: unknown) => {
  const f = (valor as { fecha?: string } | null)?.fecha;
  return tipo === 'FECHA' && f ? new Date(`${f}T00:00:00Z`) : null;
};

/**
 * Cuotas a cobrar (plan 004 §4): se materializan desde el plan del presupuesto
 * aceptado, o desde el plan confirmado tras una aceptación parcial (CA-10.4).
 * La seña (cuota 1, al aceptar) queda habilitada; el resto, programadas
 * hasta su disparador.
 */
@Injectable()
export class CuotasService {
  private readonly log = new Logger(CuotasService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: Outbox<Tx>,
    @Inject(RELOJ) private readonly reloj: RelojPort,
    @Inject(NOTIFICADOR) private readonly notificador: NotificadorPort,
  ) {}

  @OnOutboxMessage(EVENTOS_PRESUPUESTO.aceptado, { consumer: 'cobros' })
  async alAceptar(e: Aceptado): Promise<void> {
    // Aceptado en parte: el plan repartido espera la confirmación.
    if (e.planPendiente) return;
    await this.materializar(e.presupuestoId);
  }

  @OnOutboxMessage(EVENTOS_PRESUPUESTO.planConfirmado, { consumer: 'cobros' })
  async alConfirmarPlan(e: { presupuestoId: string }): Promise<void> {
    await this.materializar(e.presupuestoId);
  }

  /**
   * Crea las cuotas del plan; idempotente. Si ya existen (partidas pendientes
   * aceptadas después, CA-19.1), alinea con el plan nuevo las que todavía se
   * pueden editar y deja como están las pagadas y en validación (N-005).
   */
  async materializar(presupuestoId: string): Promise<void> {
    const habilitadas = await this.prisma.$transaction(async (tx) => {
      const [p] = await tx.$queryRaw<
        { moneda: 'ARS' | 'USD'; obra_id: string | null }[]
      >`SELECT moneda::text AS moneda, obra_id FROM presupuestos
        WHERE id = ${presupuestoId}::uuid AND estado = 'ACEPTADO' FOR UPDATE`;
      if (!p) return [];
      const plan = await tx.cuotaPlan.findMany({
        where: { presupuestoId },
        orderBy: { numero: 'asc' },
      });
      const actuales = await tx.cuota.findMany({ where: { presupuestoId } });
      const ahora = this.reloj.ahora();
      const nuevas: string[] = [];
      for (const c of plan) {
        const datos = {
          concepto: disparadorEnTexto(
            c.disparadorTipo,
            c.disparadorValor as Record<string, unknown> | null,
          ),
          monto: c.monto,
          disparadorTipo: c.disparadorTipo,
          disparadorValor: c.disparadorValor ?? undefined,
          fechaPrevista: fechaFija(c.disparadorTipo, c.disparadorValor),
        };
        const actual = actuales.find((x) => x.numero === c.numero);
        if (actual) {
          if (puede(actual.estado, 'editar'))
            await tx.cuota.update({
              where: { id: actual.id },
              data: { ...datos, version: { increment: 1 } },
            });
          continue;
        }
        const sena = c.numero === 1 && c.disparadorTipo === 'AL_ACEPTAR';
        const cuota = await tx.cuota.create({
          data: {
            ...datos,
            presupuestoId,
            obraId: p.obra_id,
            numero: c.numero,
            moneda: p.moneda,
            esSena: sena,
            estado: sena ? 'HABILITADA' : 'PROGRAMADA',
            habilitadaEn: sena ? ahora : null,
          },
        });
        if (sena) nuevas.push(cuota.id);
      }
      // Cuotas que el plan nuevo ya no tiene: se van si nadie las pagó.
      const sobrantes = actuales.filter(
        (x) =>
          !plan.some((c) => c.numero === x.numero) && puede(x.estado, 'editar'),
      );
      if (sobrantes.length)
        await tx.cuota.deleteMany({
          where: { id: { in: sobrantes.map((x) => x.id) } },
        });
      for (const cuotaId of nuevas)
        await this.outbox.add(tx, {
          topic: EVENTOS_COBROS.cuotaHabilitada,
          key: cuotaId,
          payload: { cuotaId } satisfies EventoCuota,
        });
      return nuevas;
    });
    if (habilitadas.length) this.outbox.notify();
  }

  /** CA-6.3: al habilitarse una cuota se avisa al cliente. */
  @OnOutboxMessage(EVENTOS_COBROS.cuotaHabilitada, {
    consumer: 'cobros-avisos',
  })
  async avisarHabilitada({ cuotaId }: EventoCuota): Promise<void> {
    const c = await this.prisma.cuota.findUnique({
      where: { id: cuotaId },
      include: {
        presupuesto: {
          select: {
            numero: true,
            version: true,
            objeto: true,
            cliente: {
              select: {
                nombre: true,
                email: true,
                usuario: { select: { email: true } },
              },
            },
          },
        },
      },
    });
    if (!c || c.estado !== 'HABILITADA') return;
    const cliente = c.presupuesto.cliente;
    const para = cliente.usuario?.email ?? cliente.email;
    if (!para) {
      this.log.warn(`Cuota ${cuotaId} habilitada sin email del cliente`);
      return;
    }
    await this.notificador.enviar({
      tipo: 'CUOTA_HABILITADA',
      para,
      datos: {
        cuotaId,
        presupuestoId: c.presupuestoId,
        nombre: cliente.nombre,
        objeto: c.presupuesto.objeto,
        numero: c.numero,
        concepto: c.concepto,
        monto: c.monto.toFixed(2),
        moneda: c.moneda,
        venceEn: c.fechaPrevista?.toISOString().slice(0, 10),
      },
    });
  }
}
