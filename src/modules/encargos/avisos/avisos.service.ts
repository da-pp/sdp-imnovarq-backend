import { Inject, Injectable } from '@nestjs/common';
import { OnOutboxMessage } from '@nestjs/outbox';
import {
  NOTIFICADOR,
  type NotificadorPort,
  type TipoMensaje,
} from '../../../common/puertos.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { aDiaONull } from '../../cronograma/dias.js';
import {
  EVENTOS_ENCARGOS,
  type EventoEncargo,
  type EventoEntregaReprogramada,
} from '../eventos.js';
import { contratistasDe, tareasDeInstalacion } from '../instalaciones.js';

type Destino = 'CLIENTE' | 'ESTUDIO' | 'CONTRATISTA';
type Destinatario = {
  usuarioId: string | null;
  email: string;
  nombre: string;
  destino: Destino;
};

const SELECT_ENCARGO = {
  id: true,
  presupuestoId: true,
  titulo: true,
  fechaEstimada: true,
  entregadoDia: true,
  obra: {
    select: {
      id: true,
      nombre: true,
      cliente: {
        select: {
          nombre: true,
          email: true,
          usuario: { select: { id: true, email: true, nombre: true } },
        },
      },
    },
  },
} as const;

/**
 * Avisos de encargos (plan 014 §6.9, H12): consumidor `encargos-avisos`, solo
 * email hasta la 018. Nunca llevan el proveedor. Quien hizo la acción no
 * recibe su propio aviso. Un encargo que ya no existe o un destinatario sin
 * email no se avisa (no traba el outbox).
 */
@Injectable()
export class AvisosEncargos {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(NOTIFICADOR) private readonly notificador: NotificadorPort,
  ) {}

  private encargo(encargoId: string) {
    return this.prisma.encargo.findUnique({
      where: { id: encargoId },
      select: SELECT_ENCARGO,
    });
  }

  private titular(
    e: NonNullable<Awaited<ReturnType<AvisosEncargos['encargo']>>>,
  ): Destinatario | null {
    const c = e.obra.cliente;
    const email = c.usuario?.email ?? c.email;
    return email
      ? {
          usuarioId: c.usuario?.id ?? null,
          email,
          nombre: c.usuario?.nombre ?? c.nombre,
          destino: 'CLIENTE',
        }
      : null;
  }

  /** Arquitecta y Administración activas, según los perfiles pedidos. */
  private async estudio(
    perfiles: ('ARQUITECTA' | 'ADMINISTRACION')[],
  ): Promise<Destinatario[]> {
    const us = await this.prisma.usuario.findMany({
      where: { perfil: { in: perfiles }, estado: 'ACTIVA' },
      select: { id: true, email: true, nombre: true },
    });
    return us.map((u) => ({
      usuarioId: u.id,
      email: u.email,
      nombre: u.nombre,
      destino: 'ESTUDIO',
    }));
  }

  /** Contratistas con la asignación vigente de una tarea de instalación. */
  private async contratistas(
    e: NonNullable<Awaited<ReturnType<AvisosEncargos['encargo']>>>,
  ): Promise<Destinatario[]> {
    const tareas = await tareasDeInstalacion(this.prisma, [e]);
    const cs = await contratistasDe(this.prisma, tareas.get(e.id) ?? []);
    return cs.map((c) => ({
      usuarioId: c.id,
      email: c.email,
      nombre: c.nombre,
      destino: 'CONTRATISTA',
    }));
  }

  /** Un email por destinatario (sin repetir ni autoaviso). */
  private async enviar(
    tipo: TipoMensaje,
    para: Destinatario[],
    actorId: string | null,
    datos: Record<string, unknown>,
  ) {
    const vistos = new Set<string>();
    for (const d of para) {
      if (actorId && d.usuarioId === actorId) continue;
      if (vistos.has(d.email)) continue;
      vistos.add(d.email);
      await this.notificador.enviar({
        tipo,
        para: d.email,
        datos: { ...datos, destinatario: d.nombre, destino: d.destino },
      });
    }
  }

  /** CA-2.2: ENCARGO_EN_FABRICACION al titular, con la fecha estimada o "a confirmar". */
  @OnOutboxMessage(EVENTOS_ENCARGOS.activado, { consumer: 'encargos-avisos' })
  async alActivar({ encargoId }: EventoEncargo): Promise<void> {
    const e = await this.encargo(encargoId);
    const titular = e && this.titular(e);
    if (!e || !titular) return;
    await this.enviar('ENCARGO_EN_FABRICACION', [titular], null, {
      encargoId,
      obraId: e.obra.id,
      obra: e.obra.nombre,
      titulo: e.titulo,
      fechaEstimada: aDiaONull(e.fechaEstimada),
    });
  }

  /**
   * CA-3.4, H12: ENTREGA_ENCARGO_REPROGRAMADA al titular, a los contratistas
   * de la instalación y a la Arquitecta y Administración, con la fecha
   * anterior, la nueva y el motivo.
   */
  @OnOutboxMessage(EVENTOS_ENCARGOS.entregaReprogramada, {
    consumer: 'encargos-avisos',
  })
  async alReprogramar(ev: EventoEntregaReprogramada): Promise<void> {
    const e = await this.encargo(ev.encargoId);
    if (!e) return;
    const cambio = await this.prisma.cambioEncargo.findFirst({
      where: {
        encargoId: ev.encargoId,
        usuarioId: ev.usuarioId,
        fechaNueva: new Date(`${ev.fechaNueva}T00:00:00Z`),
        a: 'EN_FABRICACION',
      },
      orderBy: { createdAt: 'desc' },
      select: { motivo: true },
    });
    const titular = this.titular(e);
    await this.enviar(
      'ENTREGA_ENCARGO_REPROGRAMADA',
      [
        ...(titular ? [titular] : []),
        ...(await this.contratistas(e)),
        ...(await this.estudio(['ARQUITECTA', 'ADMINISTRACION'])),
      ],
      ev.usuarioId,
      {
        encargoId: ev.encargoId,
        obraId: e.obra.id,
        obra: e.obra.nombre,
        titulo: e.titulo,
        fechaAnterior: ev.fechaAnterior,
        fechaNueva: ev.fechaNueva,
        motivo: cambio?.motivo ?? null,
      },
    );
  }

  /** H12: ENCARGO_ENTREGADO a la Arquitecta y a los contratistas de la instalación. */
  @OnOutboxMessage(EVENTOS_ENCARGOS.entregaRecibida, {
    consumer: 'encargos-avisos',
  })
  async alRecibir(ev: EventoEncargo): Promise<void> {
    const e = await this.encargo(ev.encargoId);
    if (!e) return;
    await this.enviar(
      'ENCARGO_ENTREGADO',
      [
        ...(await this.estudio(['ARQUITECTA'])),
        ...(await this.contratistas(e)),
      ],
      ev.usuarioId,
      {
        encargoId: ev.encargoId,
        obraId: e.obra.id,
        obra: e.obra.nombre,
        titulo: e.titulo,
        fecha: aDiaONull(e.entregadoDia),
      },
    );
  }
}
