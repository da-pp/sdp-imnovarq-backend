import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';
import { RELOJ, type RelojPort } from '../../../common/puertos.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { ActivacionEncargos } from './activacion.service.js';

export const COLA_ENCARGOS = 'encargos';
const TRABAJO = 'reconciliar-encargos';

/** Ventana de las señas que se revisan (fallos transitorios recientes, no la historia). */
const VENTANA_MS = 30 * 24 * 3_600_000;
/** Las señas recién pagadas las activa el consumidor normal: no se compite con él. */
const ESPERA_MS = 10 * 60_000;
/**
 * Máximo por pasada: cada activación publica `encargos.activado` y el
 * cronograma puede recalcular la obra; un lote grande satura el outbox.
 */
const LOTE = 20;

/**
 * T019 (R1): la activación no lanza errores (N-031) y un fallo transitorio
 * daría el mensaje por consumido sin encargo. Cada hora se buscan los
 * presupuestos ENCARGO con la seña pagada (en los últimos 30 días y hace más
 * de 10 minutos) y sin encargo, de a LOTE, y se llama a `activar()`, que es
 * idempotente y deja en el log lo que no aplica (obra cancelada, de otro
 * cliente o inexistente). La obra es
 * la que nació del presupuesto (principal) o `presupuestos.obra_id` (adicional).
 */
@Injectable()
export class ReconciliacionEncargos implements OnModuleInit {
  private readonly log = new Logger(ReconciliacionEncargos.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly activacion: ActivacionEncargos,
    @Inject(RELOJ) private readonly reloj: RelojPort,
    @InjectQueue(COLA_ENCARGOS) private readonly cola: Queue,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.cola.upsertJobScheduler(
      TRABAJO,
      { pattern: '40 * * * *', tz: 'America/Argentina/Buenos_Aires' },
      { name: TRABAJO, opts: { removeOnComplete: true, removeOnFail: 100 } },
    );
  }

  /** Cantidad de encargos creados. */
  async reconciliar(): Promise<number> {
    const ahora = this.reloj.ahora().getTime();
    const desde = new Date(ahora - VENTANA_MS);
    const hasta = new Date(ahora - ESPERA_MS);
    const pendientes = await this.prisma.presupuesto.findMany({
      where: {
        tipo: 'ENCARGO',
        encargo: { is: null },
        cuotasCobro: {
          some: {
            esSena: true,
            estado: 'PAGADA',
            updatedAt: { gte: desde, lte: hasta },
          },
        },
        // Sin los que `activar()` descarta siempre (el principal sin obra
        // todavía, que lo crea `obra.creada`, o con la obra cancelada): no
        // ocupan el lote en cada pasada.
        OR: [
          { obraCreada: { is: { estado: { not: 'CANCELADA' } } } },
          { obraCreada: { is: null }, obraId: { not: null } },
        ],
      },
      select: {
        id: true,
        obraId: true,
        obraCreada: { select: { id: true } },
      },
      // Los más nuevos primero: los que `activar()` descarta igual (p. ej. un
      // adicional de obra cancelada) quedan atrás y no tapan a los nuevos.
      orderBy: { id: 'desc' },
      take: LOTE,
    });
    let creados = 0;
    for (const p of pendientes) {
      const obraId = p.obraCreada?.id ?? p.obraId;
      // El principal sin obra todavía: lo crea `obra.creada`.
      if (!obraId) continue;
      try {
        if (await this.activacion.activar(p.id, obraId, !p.obraCreada))
          creados++;
      } catch (e) {
        this.log.error(
          `Reconciliación: no se pudo activar el encargo del presupuesto ${p.id}`,
          e instanceof Error ? e.stack : String(e),
        );
      }
    }
    if (creados) {
      this.activacion.notificar();
      this.log.warn(`Reconciliación: ${creados} encargo(s) activado(s) tarde`);
    }
    return creados;
  }
}

@Processor(COLA_ENCARGOS)
export class TrabajosEncargos extends WorkerHost {
  constructor(private readonly reconciliacion: ReconciliacionEncargos) {
    super();
  }

  async process(job: Job): Promise<void> {
    if (job.name === TRABAJO) await this.reconciliacion.reconciliar();
  }
}
