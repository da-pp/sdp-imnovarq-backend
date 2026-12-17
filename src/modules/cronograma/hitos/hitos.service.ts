import { Injectable } from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { AccesoObras } from '../../obras/acceso.js';
import { aDiaONull } from '../dias.js';
import { aprobarHito } from './aprobar.js';

type Tx = Prisma.TransactionClient;

/** RF-9: hitos del cronograma y su vínculo con las cuotas (004). */
@Injectable()
export class HitosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: Outbox<Tx>,
    private readonly acceso: AccesoObras,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** CA-9.2: la Arquitecta aprueba; la cuota vinculada se habilita (cobros-hitos). */
  async aprobar(u: UsuarioActual, obraId: string, hitoId: string) {
    const obra = await this.acceso.obra(u, obraId);
    if (u.perfil !== 'ARQUITECTA') throw new ErrorNegocio('SIN_PERMISO');
    if (obra.estado !== 'EN_CURSO')
      throw new ErrorNegocio(
        'TRANSICION_INVALIDA',
        'Los hitos se aprueban con la obra en curso',
      );
    const hito = await this.prisma.$transaction(async (tx) => {
      // 007 S12: el hito de una tarea se aprueba al aprobar la tarea.
      const h = await tx.hito.findUnique({
        where: { id: hitoId },
        select: { tarea: { select: { estado: true } } },
      });
      if (
        h?.tarea &&
        h.tarea.estado !== 'APROBADA' &&
        h.tarea.estado !== 'PAGADA'
      )
        throw new ErrorNegocio(
          'TRANSICION_INVALIDA',
          'El hito de una tarea se aprueba al aprobar la tarea',
        );
      return (await aprobarHito(
        tx,
        { outbox: this.outbox, auditoria: this.auditoria },
        {
          hitoId,
          obraId,
          usuarioId: u.id,
          ahora: new Date(),
          siYaAprobado: 'error',
        },
      ))!;
    });
    this.outbox.notify();
    return {
      id: hito.id,
      nombre: hito.nombre,
      cuotaId: hito.cuotaId,
      aprobadoEn: hito.aprobadoEn?.toISOString() ?? null,
    };
  }

  /**
   * Cuotas por hito del cronograma con su fecha prevista (el fin planificado
   * de la tarea o la etapa), para Administración y la Arquitecta.
   */
  async deCobro(u: UsuarioActual, obraId: string) {
    const obra = await this.acceso.obra(u, obraId);
    if (u.perfil !== 'ARQUITECTA' && u.perfil !== 'ADMINISTRACION')
      throw new ErrorNegocio('SIN_PERMISO');
    const cuotas = await this.prisma.cuota.findMany({
      where: {
        presupuestoId: obra.presupuestoId,
        disparadorTipo: 'HITO_CRONOGRAMA',
      },
      orderBy: { numero: 'asc' },
      include: {
        hito: {
          include: {
            tarea: { select: { fin: true } },
            etapa: {
              select: { finManual: true, tareas: { select: { fin: true } } },
            },
          },
        },
      },
    });
    return cuotas.map((c) => {
      const h = c.hito;
      const finEtapa = h?.etapa
        ? (aDiaONull(h.etapa.finManual) ??
          h.etapa.tareas
            .map((t) => aDiaONull(t.fin))
            .filter((d): d is string => d !== null)
            .sort((x, y) => x.localeCompare(y))
            .at(-1) ??
          null)
        : null;
      return {
        cuotaId: c.id,
        numero: c.numero,
        concepto: c.concepto,
        monto: c.monto.toFixed(2),
        moneda: c.moneda,
        estado: c.estado,
        hito: h
          ? {
              id: h.id,
              nombre: h.nombre,
              aprobadoEn: h.aprobadoEn?.toISOString() ?? null,
            }
          : null,
        fechaPrevista: h ? (aDiaONull(h.tarea?.fin) ?? finEtapa) : null,
      };
    });
  }
}
