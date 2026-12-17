import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import {
  CondicionesSimulables,
  type CronogramaArmadoPort,
  type TareasAsignadasPort,
} from '../../obras/puertos/puertos.js';
import { ConfigService } from '@nestjs/config';
import { ACEPTADAS } from '../../tareas/dominio/estados.js';
import { cancelarTareasDeObra } from '../../tareas/cancelacion.js';
import type { HitosPort } from '../../cobros/puertos/puertos.js';

/**
 * CA-1.8 y 005 CA-5.1: el cronograma está armado si hay tareas y todas
 * tienen duración e inicio. OBRAS_SIMULAR_CONDICIONES (solo desarrollo)
 * lo sigue dando por cumplido.
 */
@Injectable()
export class CronogramaArmadoReal
  extends CondicionesSimulables
  implements CronogramaArmadoPort
{
  constructor(
    config: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    super(config);
  }

  async armado(obraId: string): Promise<boolean> {
    if (this.simular) return true;
    const tareas = await this.prisma.tarea.count({ where: { obraId } });
    if (!tareas) return false;
    const incompletas = await this.prisma.tarea.count({
      where: { obraId, OR: [{ duracionHoras: null }, { inicio: null }] },
    });
    return incompletas === 0;
  }
}

/**
 * El equipo y los avisos de la obra incluyen a los contratistas previstos
 * del cronograma; la obra se les abre al aceptar una tarea (007 CA-3.5).
 */
@Injectable()
export class TareasAsignadasCompuesto
  extends CondicionesSimulables
  implements TareasAsignadasPort
{
  constructor(
    config: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    super(config);
  }

  /** 005 CA-5.1 y 007: hay tareas y ninguna está sin aceptar (Planificada, Asignada o Rechazada). */
  async todasAsignadasYAceptadas(obraId: string): Promise<boolean> {
    if (this.simular) return true;
    const [total, sinAceptar] = await Promise.all([
      this.prisma.tarea.count({
        where: { obraId, estado: { not: 'CANCELADA' } },
      }),
      this.prisma.tarea.count({
        where: { obraId, estado: { notIn: [...ACEPTADAS, 'CANCELADA'] } },
      }),
    ]);
    return total > 0 && sinAceptar === 0;
  }

  /** 005 RF-8: idempotente (007, estados.md). */
  cancelarAbiertas(obraId: string): Promise<number> {
    return cancelarTareasDeObra(this.prisma, obraId);
  }

  async contratistas(obraId: string): Promise<string[]> {
    const filas = await this.prisma.tarea.findMany({
      where: { obraId, contratistaPrevistoId: { not: null } },
      select: { contratistaPrevistoId: true },
      distinct: ['contratistaPrevistoId'],
    });
    return filas.map((f) => f.contratistaPrevistoId as string);
  }

  /** 007 CA-3.5: obras donde tiene una tarea aceptada o posterior (su asignación vigente). */
  async obrasDeContratista(contratistaId: string): Promise<string[]> {
    const filas = await this.prisma.tarea.findMany({
      where: {
        contratistaPrevistoId: contratistaId,
        estado: { in: [...ACEPTADAS] },
        asignacionVigente: { contratistaId },
      },
      select: { obraId: true },
      distinct: ['obraId'],
    });
    return filas.map((f) => f.obraId);
  }
}

/** 004 CA-6.1: la cuota se habilita cuando su hito está aprobado (barrido de respaldo). */
@Injectable()
export class HitosReales implements HitosPort {
  constructor(private readonly prisma: PrismaService) {}

  async aprobado(cuotaId: string): Promise<boolean> {
    const h = await this.prisma.hito.findUnique({
      where: { cuotaId },
      select: { aprobadoEn: true },
    });
    return Boolean(h?.aprobadoEn);
  }
}
