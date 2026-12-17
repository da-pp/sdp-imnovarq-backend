import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';
import {
  NOTIFICADOR,
  type NotificadorPort,
  RELOJ,
  type RelojPort,
} from '../../../common/puertos.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { RecalculosExternos } from '../../cronograma/cambios/recalculos.js';
import { COLA_TAREAS } from '../eventos.js';
import { ParametrosTareas } from '../parametros.js';

const nombreDe = (u: { nombre: string; apellido?: string | null }) =>
  [u.nombre, u.apellido].filter(Boolean).join(' ');

/**
 * Barrido horario (plan §6): recordatorio de 24 h (CA-3.4) y horas de los
 * bloqueos que siguen abiertos (CA-8.4). Idempotente: se puede correr de más.
 */
@Injectable()
export class BarridoTareas implements OnModuleInit {
  private readonly log = new Logger(BarridoTareas.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly parametros: ParametrosTareas,
    private readonly recalculos: RecalculosExternos,
    @Inject(NOTIFICADOR) private readonly notificador: NotificadorPort,
    @Inject(RELOJ) private readonly reloj: RelojPort,
    @InjectQueue(COLA_TAREAS) private readonly cola: Queue,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.cola.upsertJobScheduler(
      'barrido-tareas',
      { pattern: '5 * * * *', tz: 'America/Argentina/Buenos_Aires' },
      {
        name: 'barrido-tareas',
        opts: { removeOnComplete: true, removeOnFail: 100 },
      },
    );
  }

  async correr(): Promise<void> {
    await this.recordatorios();
    await this.bloqueos();
  }

  /**
   * CA-3.4: una sola vez por asignación (marca condicional), al contratista y
   * a la Arquitecta. Una reasignación abre otra asignación y vuelve a contar.
   */
  async recordatorios(): Promise<number> {
    const ahora = this.reloj.ahora();
    const limite = new Date(
      ahora.getTime() - this.parametros.horasRecordatorio * 3_600_000,
    );
    const pendientes = await this.prisma.asignacionTarea.findMany({
      where: {
        respuesta: null,
        cerradaEn: null,
        recordatorioEnviadoEn: null,
        enviadaEn: { lte: limite },
        vigenteDe: { estado: 'ASIGNADA' },
      },
      include: {
        contratista: {
          select: { email: true, nombre: true, apellido: true, estado: true },
        },
        tarea: {
          select: {
            id: true,
            titulo: true,
            obra: { select: { id: true, nombre: true } },
          },
        },
      },
    });
    const arq = await this.prisma.usuario.findFirst({
      where: { perfil: 'ARQUITECTA', estado: 'ACTIVA' },
      select: { email: true },
    });
    let enviados = 0;
    for (const a of pendientes) {
      const { count } = await this.prisma.asignacionTarea.updateMany({
        where: { id: a.id, recordatorioEnviadoEn: null },
        data: { recordatorioEnviadoEn: ahora },
      });
      if (!count) continue;
      enviados++;
      const datos = {
        tareaId: a.tarea.id,
        tarea: a.tarea.titulo,
        obra: a.tarea.obra.nombre,
        obraId: a.tarea.obra.id,
      };
      if (a.contratista.estado === 'ACTIVA')
        await this.notificador.enviar({
          tipo: 'TAREA_RECORDATORIO',
          para: a.contratista.email,
          datos: { ...datos, destinatario: nombreDe(a.contratista) },
        });
      if (arq)
        await this.notificador.enviar({
          tipo: 'TAREA_SIN_RESPUESTA',
          para: arq.email,
          datos: { ...datos, contratista: nombreDe(a.contratista) },
        });
    }
    return enviados;
  }

  /** CA-8.4: obras con bloqueos abiertos; cada recálculo suma lo que falte. */
  async bloqueos(): Promise<void> {
    const obras = await this.prisma.tarea.findMany({
      where: { bloqueos: { some: { desbloqueadaEn: null } } },
      select: { obraId: true },
      distinct: ['obraId'],
    });
    for (const { obraId } of obras)
      await this.recalculos
        .porBloqueos(obraId)
        .catch((e: unknown) =>
          this.log.warn(
            `Bloqueos de la obra ${obraId}: ${(e as Error).message}`,
          ),
        );
  }
}

@Processor(COLA_TAREAS)
export class TrabajosTareas extends WorkerHost {
  constructor(private readonly barrido: BarridoTareas) {
    super();
  }

  async process(job: Job): Promise<void> {
    if (job.name === 'barrido-tareas') await this.barrido.correr();
  }
}
