import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { OnOutboxMessage } from '@nestjs/outbox';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import type {
  Prisma,
  TipoLineaBase,
} from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { hoyEnArgentina } from '../../cobros/disparadores/fechas.js';
import { AccesoObras } from '../../obras/acceso.js';
import { EVENTOS_OBRAS, type EventoObra } from '../../obras/eventos.js';
import {
  CambiosCronograma,
  MOTIVOS_CLIENTE,
} from '../cambios/cambios.service.js';
import { aDia, aDiaONull, aFecha } from '../dias.js';
import type { Dia } from '../motor/calendario.js';
import { diasHabilesEntre, sumarDiasHabiles } from '../motor/dias-habiles.js';

type Tx = Prisma.TransactionClient;

/** Texto que ve el cliente por tipo de línea base (plan S4). */
export const MOTIVO_CLIENTE_LINEA: Record<TipoLineaBase, string> = {
  INICIO: 'Planificación al iniciar la obra.',
  SUSPENSION: MOTIVOS_CLIENTE.SUSPENSION,
  ADICIONAL: MOTIVOS_CLIENTE.ADICIONAL,
};

/**
 * RF-7: línea base congelada al iniciar; nuevas al reanudar tras una
 * suspensión (corriendo las pendientes) o a mano por un adicional. Los
 * consumidores son idempotentes por `origen` (único).
 */
@Injectable()
export class LineaBaseService {
  private readonly log = new Logger(LineaBaseService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly acceso: AccesoObras,
    private readonly cambios: CambiosCronograma,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** CA-7.1: ancla en el día de inicio, recalcula y congela la 1. */
  @OnOutboxMessage(EVENTOS_OBRAS.iniciada, { consumer: 'cronograma' })
  async alIniciar({ obraId }: EventoObra): Promise<void> {
    if (
      await this.prisma.lineaBase.findUnique({
        where: { origen: `INICIO:${obraId}` },
      })
    )
      return;
    const calculo = await this.cambios.recalcular(
      obraId,
      MOTIVOS_CLIENTE.AJUSTE,
      async (tx) => {
        const obra = await tx.obra.findUniqueOrThrow({
          where: { id: obraId },
          select: { fechaInicio: true },
        });
        if (obra.fechaInicio)
          await tx.cronograma.update({
            where: { obraId },
            data: { inicioPrevisto: hoyEnArgentina(obra.fechaInicio) },
          });
      },
    );
    if (!calculo) return;
    await this.congelar(
      obraId,
      'INICIO',
      'Inicio de la obra',
      `INICIO:${obraId}`,
      null,
    );
  }

  /** El corrimiento se hace al reanudar, cuando se sabe cuánto duró. */
  @OnOutboxMessage(EVENTOS_OBRAS.suspendida, { consumer: 'cronograma' })
  alSuspender(): Promise<void> {
    return Promise.resolve();
  }

  /** CA-7.2: corre las pendientes tantos días hábiles como duró y congela una nueva. */
  @OnOutboxMessage(EVENTOS_OBRAS.reanudada, { consumer: 'cronograma' })
  async alReanudar({ obraId, motivo }: EventoObra): Promise<void> {
    const [reanudacion] = await this.prisma.cambioEstadoObra.findMany({
      where: { obraId, de: 'SUSPENDIDA', a: 'EN_CURSO' },
      orderBy: { fecha: 'desc' },
      take: 1,
    });
    if (!reanudacion) return;
    const origen = `REANUDACION:${reanudacion.id}`;
    if (await this.prisma.lineaBase.findUnique({ where: { origen } })) return;
    const [suspension] = await this.prisma.cambioEstadoObra.findMany({
      where: { obraId, a: 'SUSPENDIDA', fecha: { lte: reanudacion.fecha } },
      orderBy: { fecha: 'desc' },
      take: 1,
    });
    const calculo = await this.cambios.recalcular(
      obraId,
      MOTIVOS_CLIENTE.SUSPENSION,
      async (tx) => {
        if (!suspension) return;
        await this.correrPendientes(
          tx,
          obraId,
          aDia(suspension.fecha),
          aDia(reanudacion.fecha),
        );
      },
    );
    if (!calculo) return;
    await this.congelar(
      obraId,
      'SUSPENSION',
      motivo?.trim() || reanudacion.motivo || 'Reanudación tras una suspensión',
      origen,
      reanudacion.usuarioId,
    );
  }

  /** Libera a los contratistas: sin turnos futuros (RF-5). */
  @OnOutboxMessage(EVENTOS_OBRAS.cancelada, { consumer: 'cronograma' })
  async alCancelar({ obraId }: EventoObra): Promise<void> {
    await this.prisma.ocupacionTarea.deleteMany({
      where: { obraId, fecha: { gte: aFecha(this.cambios.hoy()) } },
    });
  }

  /** CA-7.2: alta manual por un adicional aprobado, con motivo. */
  async alta(u: UsuarioActual, obraId: string, motivo: string) {
    const obra = await this.acceso.obra(u, obraId);
    if (u.perfil !== 'ARQUITECTA') throw new ErrorNegocio('SIN_PERMISO');
    if (obra.estado !== 'EN_CURSO')
      throw new ErrorNegocio(
        'TRANSICION_INVALIDA',
        'Solo con la obra en curso',
      );
    if (!(await this.prisma.cronograma.findUnique({ where: { obraId } })))
      throw new ErrorNegocio(
        'NO_ENCONTRADO',
        'La obra todavía no tiene cronograma',
      );
    await this.congelar(
      obraId,
      'ADICIONAL',
      motivo,
      `MANUAL:${randomUUID()}`,
      u.id,
    );
    return this.historial(u, obraId);
  }

  async historial(u: UsuarioActual, obraId: string) {
    await this.acceso.obra(u, obraId);
    if (u.perfil !== 'ARQUITECTA') throw new ErrorNegocio('SIN_PERMISO');
    const lineas = await this.prisma.lineaBase.findMany({
      where: { obraId },
      orderBy: { numero: 'desc' },
    });
    return lineas.map((l) => ({
      id: l.id,
      numero: l.numero,
      tipo: l.tipo,
      motivo: l.motivo,
      motivoCliente: MOTIVO_CLIENTE_LINEA[l.tipo],
      fecha: l.fecha.toISOString(),
      finEstimado: aDiaONull(l.finEstimado),
    }));
  }

  /**
   * Las tareas que no empezaron antes de la suspensión se corren N días
   * hábiles (N = días de obra suspendidos); las que estaban en curso solo
   * saltan el tramo bloqueado.
   */
  private async correrPendientes(
    tx: Tx,
    obraId: string,
    desde: Dia,
    hasta: Dia,
  ) {
    const feriados = new Set(
      (
        await tx.feriado.findMany({
          where: { fecha: { gte: aFecha(desde) } },
          select: { fecha: true },
        })
      ).map((f) => aDia(f.fecha)),
    );
    const cal = { feriados, permitidas: null, ruido: null };
    const n = diasHabilesEntre(desde, hasta, cal);
    if (n <= 0) return;
    const pendientes = await tx.tarea.findMany({
      where: { obraId, inicio: { gte: aFecha(desde) } },
      select: { id: true, inicio: true, noAntesDe: true },
    });
    for (const t of pendientes) {
      const nuevo = sumarDiasHabiles(aDia(t.inicio as Date), n, cal);
      const actual = aDiaONull(t.noAntesDe);
      if (!actual || nuevo > actual)
        await tx.tarea.update({
          where: { id: t.id },
          data: { noAntesDe: aFecha(nuevo) },
        });
    }
  }

  /** Foto de las fechas vigentes; el número sigue al último. */
  private async congelar(
    obraId: string,
    tipo: TipoLineaBase,
    motivo: string,
    origen: string,
    usuarioId: string | null,
  ) {
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`linea-base-${obraId}`}))`;
        const tareas = await tx.tarea.findMany({
          where: { obraId },
          orderBy: [{ orden: 'asc' }, { id: 'asc' }],
          select: {
            id: true,
            titulo: true,
            inicio: true,
            fin: true,
            duracionHoras: true,
            etapaId: true,
          },
        });
        const etapas = await tx.etapa.findMany({
          where: { obraId },
          orderBy: { orden: 'asc' },
        });
        const obra = await tx.obra.findUniqueOrThrow({
          where: { id: obraId },
          select: { fechaFinEstimada: true },
        });
        const ultima = await tx.lineaBase.aggregate({
          where: { obraId },
          _max: { numero: true },
        });
        const fechas = (id: string) =>
          tareas
            .filter((t) => t.etapaId === id)
            .flatMap((t) => [aDiaONull(t.inicio), aDiaONull(t.fin)])
            .filter((d): d is string => d !== null)
            .sort((x, y) => x.localeCompare(y));
        const linea = await tx.lineaBase.create({
          data: {
            obraId,
            numero: (ultima._max.numero ?? 0) + 1,
            tipo,
            motivo,
            origen,
            usuarioId,
            finEstimado: obra.fechaFinEstimada,
            snapshot: {
              tareas: tareas.map((t) => ({
                id: t.id,
                titulo: t.titulo,
                inicio: aDiaONull(t.inicio),
                fin: aDiaONull(t.fin),
                horas: t.duracionHoras?.toFixed(2) ?? null,
              })),
              etapas: etapas.map((e) => ({
                id: e.id,
                nombre: e.nombre,
                inicio: aDiaONull(e.inicioManual) ?? fechas(e.id)[0] ?? null,
                fin: aDiaONull(e.finManual) ?? fechas(e.id).at(-1) ?? null,
              })),
            },
          },
        });
        // Plan §3-IV: cada línea base queda auditada (T044).
        await this.auditoria.registrar(
          {
            accion: 'LINEA_BASE_CREADA',
            usuarioId,
            entidad: 'linea-base',
            entidadId: linea.id,
            obraId,
            detalle: { numero: linea.numero, tipo, motivo },
          },
          tx,
        );
      });
    } catch (e) {
      // Un reintento del mismo origen: ya está.
      if ((e as { code?: string }).code === 'P2002') {
        this.log.debug(`Línea base ${origen} ya existía`);
        return;
      }
      throw e;
    }
  }
}
