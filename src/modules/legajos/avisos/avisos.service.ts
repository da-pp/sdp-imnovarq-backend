import { Inject, Injectable } from '@nestjs/common';
import { OnOutboxMessage } from '@nestjs/outbox';
import { enmascararCbu } from '../../../common/privacidad/enmascarar.js';
import {
  type Mensaje,
  NOTIFICADOR,
  type NotificadorPort,
  RELOJ,
  type RelojPort,
} from '../../../common/puertos.js';
import type { TipoDocumentoLegajo } from '../../../generated/prisma/enums.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { aDia, aDiaONull, aFecha } from '../../cronograma/dias.js';
import { ABIERTAS } from '../../tareas/dominio/estados.js';
import {
  EVENTOS_LEGAJOS,
  type EventoCbuResuelto,
  type EventoCbuSolicitado,
  type EventoVencimiento,
} from '../eventos.js';
import { hoyDe } from '../vistas.js';

type Para = { email: string; nombre: string };

const NOMBRE_DOCUMENTO: Record<TipoDocumentoLegajo, string> = {
  ART: 'ART',
  SEGURO_RC: 'Seguro de responsabilidad civil',
  ANTECEDENTES: 'Certificado de antecedentes',
};

const nombreDe = (u: { nombre: string; apellido: string }) =>
  `${u.nombre} ${u.apellido}`.trim();

const diasEntre = (desde: string, hasta: string) =>
  Math.round((aFecha(hasta).getTime() - aFecha(desde).getTime()) / 86_400_000);

/**
 * Avisos de legajos (plan 010 §6.6, regla 7): consumidor `legajos-avisos`,
 * solo email hasta la 018. Los `datos` de los emails no llevan DNI, CUIT, CBU
 * ni alias; el CBU nuevo va enmascarado (regla 5).
 */
@Injectable()
export class AvisosLegajos {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(NOTIFICADOR) private readonly notificador: NotificadorPort,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  /** Todas las Arquitectas activas (T033). */
  private arquitectas(): Promise<Para[]> {
    return this.prisma.usuario.findMany({
      where: { perfil: 'ARQUITECTA', estado: 'ACTIVA' },
      select: { email: true, nombre: true },
    });
  }

  private administracion(): Promise<Para[]> {
    return this.prisma.usuario.findMany({
      where: { perfil: 'ADMINISTRACION', estado: 'ACTIVA' },
      select: { email: true, nombre: true },
    });
  }

  private async enviar(
    para: Para | null,
    m: Omit<Mensaje, 'para' | 'datos'> & { datos: Record<string, unknown> },
  ) {
    if (!para) return;
    await this.notificador.enviar({
      ...m,
      para: para.email,
      datos: { ...m.datos, destinatario: para.nombre },
    });
  }

  /** CA-3.1 (D30, D15, DIA) y CA-3.2 (VENCIDO). */
  @OnOutboxMessage(EVENTOS_LEGAJOS.vencimiento, { consumer: 'legajos-avisos' })
  async alVencer(e: EventoVencimiento): Promise<void> {
    const d = await this.prisma.documentoLegajo.findUnique({
      where: { id: e.documentoId },
      select: {
        tipo: true,
        vencimiento: true,
        actual: true,
        legajoId: true,
        aviso30En: true,
        aviso15En: true,
        avisoDiaEn: true,
        avisoVencidoEn: true,
        ayudante: { select: { nombre: true } },
        legajo: {
          select: {
            usuarioId: true,
            usuario: { select: { nombre: true, apellido: true } },
          },
        },
      },
    });
    // Renovado mientras el aviso esperaba: ya no corresponde.
    if (!d?.actual) return;
    // El día del barrido que marcó el aviso, aunque el email salga después.
    const marca = {
      D30: d.aviso30En,
      D15: d.aviso15En,
      DIA: d.avisoDiaEn,
      VENCIDO: d.avisoVencidoEn,
    }[e.cuando];
    const hoy = hoyDe({ ahora: () => marca ?? this.reloj.ahora() });
    const vencimiento = aDia(d.vencimiento);
    const documento = NOMBRE_DOCUMENTO[d.tipo];
    const persona = d.ayudante?.nombre ?? nombreDe(d.legajo.usuario);
    const base = { documento, persona, vencimiento, legajoId: d.legajoId };

    if (e.cuando === 'VENCIDO') {
      // El ayudante vencido no genera email (H16).
      if (d.ayudante) return;
      const tareas = await this.tareasFuturas(d.legajo.usuarioId, hoy);
      if (!tareas.length) return;
      for (const para of await this.arquitectas())
        await this.enviar(para, {
          tipo: 'CONTRATISTA_NO_HABILITADO',
          datos: {
            contratista: persona,
            documento,
            legajoId: d.legajoId,
            tareas,
          },
        });
      return;
    }
    const destinatarios = [
      ...(await this.administracion()),
      ...(await this.arquitectas()),
    ];
    for (const para of destinatarios)
      await this.enviar(
        para,
        e.cuando === 'DIA'
          ? { tipo: 'DOCUMENTO_VENCE_HOY', datos: base }
          : {
              tipo: 'DOCUMENTO_POR_VENCER',
              datos: { ...base, dias: diasEntre(hoy, vencimiento) },
            },
      );
  }

  /**
   * Tareas abiertas del contratista con turno hoy o después (CA-3.2): obra,
   * tarea e inicio (el previsto, o su primer turno pendiente si no lo tiene).
   */
  private async tareasFuturas(usuarioId: string, hoy: string) {
    const ts = await this.prisma.tarea.findMany({
      where: {
        contratistaPrevistoId: usuarioId,
        estado: { in: [...ABIERTAS] },
        // T033: con turno desde hoy, o con inicio previsto desde hoy aunque
        // todavía no tenga turnos calculados.
        OR: [
          { ocupaciones: { some: { fecha: { gte: aFecha(hoy) } } } },
          { inicio: { gte: aFecha(hoy) } },
        ],
      },
      select: {
        titulo: true,
        inicio: true,
        obra: { select: { nombre: true } },
        ocupaciones: {
          where: { fecha: { gte: aFecha(hoy) } },
          orderBy: { fecha: 'asc' },
          take: 1,
          select: { fecha: true },
        },
      },
    });
    return ts
      .map((t) => ({
        obra: t.obra.nombre,
        tarea: t.titulo,
        inicio: aDiaONull(t.inicio) ?? aDia(t.ocupaciones[0]!.fecha),
      }))
      .sort((a, b) => a.inicio.localeCompare(b.inicio));
  }

  /** H17: a Administración, con la cuenta nueva enmascarada. */
  @OnOutboxMessage(EVENTOS_LEGAJOS.cbuSolicitado, {
    consumer: 'legajos-avisos',
  })
  async alSolicitarCbu(e: EventoCbuSolicitado): Promise<void> {
    const c = await this.prisma.cambioCbu.findUnique({
      where: { id: e.cambioId },
      select: {
        cbuNuevo: true,
        aliasNuevo: true,
        legajo: {
          select: { usuario: { select: { nombre: true, apellido: true } } },
        },
      },
    });
    if (!c) return;
    for (const para of await this.administracion())
      await this.enviar(para, {
        tipo: 'CAMBIO_CBU_PENDIENTE',
        datos: {
          titular: nombreDe(c.legajo.usuario),
          cuentaNueva: enmascararCbu(c.cbuNuevo ?? c.aliasNuevo),
          legajoId: e.legajoId,
          cambioId: e.cambioId,
        },
      });
  }

  /** H17: el resultado, al titular (con el motivo si se rechazó). */
  @OnOutboxMessage(EVENTOS_LEGAJOS.cbuResuelto, { consumer: 'legajos-avisos' })
  async alResolverCbu(e: EventoCbuResuelto): Promise<void> {
    const c = await this.prisma.cambioCbu.findUnique({
      where: { id: e.cambioId },
      select: {
        motivoRechazo: true,
        legajo: {
          select: {
            usuario: { select: { email: true, nombre: true } },
          },
        },
      },
    });
    if (!c) return;
    const datos = { legajoId: e.legajoId, cambioId: e.cambioId };
    await this.enviar(
      c.legajo.usuario,
      e.resultado === 'CONFIRMADO'
        ? { tipo: 'CAMBIO_CBU_CONFIRMADO', datos }
        : {
            tipo: 'CAMBIO_CBU_RECHAZADO',
            datos: { ...datos, motivo: c.motivoRechazo },
          },
    );
  }
}
