import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import type { ContextoPeticion } from '../../common/contexto.js';
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import { altaIdempotente, mismoCuerpo } from '../../common/idempotencia.js';
import { NOTIFICADOR, type NotificadorPort } from '../../common/puertos.js';
import type { Cita, Cliente, Prisma } from '../../generated/prisma/client.js';
import type { EstadoCita, MotivoCita } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../infraestructura/prisma.service.js';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import { exigirClienteVigente } from '../clientes/vigente.js';
import {
  type Bloque,
  EVENTOS_CITA,
  OCUPADOS,
  type OcupadosPort,
} from './eventos.js';

type Tx = Prisma.TransactionClient;
const MINUTO = 60_000;

export const fin = (c: Pick<Cita, 'inicio' | 'duracionMin'>) =>
  new Date(c.inicio.getTime() + c.duracionMin * MINUTO);

export function citaPublica(c: Cita) {
  return {
    id: c.id,
    clienteId: c.clienteId,
    inicio: c.inicio,
    fin: fin(c),
    duracionMin: c.duracionMin,
    lugar: c.lugar,
    link: c.link,
    motivo: c.motivo,
    estado: c.estado,
    motivoCancelacion: c.motivoCancelacion,
    citaAnteriorId: c.citaAnteriorId,
    createdAt: c.createdAt,
    actualizadoEn: c.updatedAt,
  };
}

export type DatosCita = {
  id?: string;
  clienteId: string;
  inicio: Date;
  duracionMin: number;
  lugar?: string;
  link?: string;
  motivo: MotivoCita;
  enviarConfirmacion: boolean;
};

/** Citas de la agenda de la Arquitecta (RF-4), con la máquina de estados de estados.md. */
@Injectable()
export class CitasService {
  private readonly logger = new Logger(CitasService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
    private readonly outbox: Outbox<Tx>,
    @Inject(NOTIFICADOR) private readonly notificador: NotificadorPort,
    @Optional() @Inject(OCUPADOS) private readonly ocupados?: OcupadosPort,
  ) {}

  /** CA-4.2: otras citas Agendadas y bloques ocupados de Google que se pisan con el horario. */
  private async superposiciones(
    inicio: Date,
    duracionMin: number,
    usuarioId: string,
    excluir: string,
  ) {
    const hasta = new Date(inicio.getTime() + duracionMin * MINUTO);
    const citas = await this.prisma.$queryRaw<
      { id: string; inicio: Date; duracion_min: number }[]
    >`
      SELECT id, inicio, duracion_min FROM citas
      WHERE estado = 'AGENDADA' AND id <> ${excluir}::uuid
        AND inicio < ${hasta}
        AND inicio + make_interval(mins => duracion_min) > ${inicio}
      ORDER BY inicio`;
    const ocupados = await this.bloquesOcupados(usuarioId, inicio, hasta);
    return [
      ...citas.map((c) => ({
        tipo: 'CITA' as const,
        citaId: c.id,
        inicio: c.inicio,
        fin: new Date(c.inicio.getTime() + c.duracion_min * MINUTO),
      })),
      ...ocupados.map((b) => ({ tipo: 'OCUPADO' as const, ...b })),
    ];
  }

  private async bloquesOcupados(
    usuarioId: string,
    desde: Date,
    hasta: Date,
  ): Promise<Bloque[]> {
    if (!this.ocupados) return [];
    return this.ocupados.de(usuarioId, desde, hasta);
  }

  /** Los campos del alta que se guardan, para comparar un reintento (T033). */
  private static huella(
    c: Pick<Cita, 'clienteId' | 'inicio' | 'duracionMin' | 'motivo'> & {
      lugar?: string | null;
      link?: string | null;
    },
  ) {
    return {
      clienteId: c.clienteId,
      inicio: c.inicio,
      duracionMin: c.duracionMin,
      lugar: c.lugar,
      link: c.link,
      motivo: c.motivo,
    };
  }

  /**
   * CA-4.1 a CA-4.3, idempotente con el id del cliente (T033). El reintento
   * devuelve la cita existente sin volver a enviar la confirmación ni repetir
   * la auditoría, con `confirmacionEnviada` en false porque no envió nada
   * (H20); `enviarConfirmacion` no se guarda y no se compara.
   */
  agendar(datos: DatosCita, actorId: string, contexto?: ContextoPeticion) {
    return altaIdempotente({
      id: datos.id,
      buscar: (id) =>
        this.prisma.cita.findUnique({
          where: { id },
          include: { cliente: true },
        }),
      igual: (c) =>
        mismoCuerpo(CitasService.huella(datos), CitasService.huella(c)),
      publicar: (c) => this.conAvisos(c, c.cliente, false, actorId),
      crear: () => this.crear(datos, actorId, contexto),
    });
  }

  private async crear(
    datos: DatosCita,
    actorId: string,
    contexto?: ContextoPeticion,
  ) {
    const cliente = await this.prisma.cliente.findUnique({
      where: { id: datos.clienteId },
    });
    if (!cliente) throw new ErrorNegocio('NO_ENCONTRADO');

    const cita = await this.prisma.$transaction(async (tx) => {
      await exigirClienteVigente(tx, datos.clienteId);
      const c = await tx.cita.create({
        data: {
          id: datos.id,
          clienteId: datos.clienteId,
          inicio: datos.inicio,
          duracionMin: datos.duracionMin,
          lugar: datos.lugar ?? null,
          link: datos.link ?? null,
          motivo: datos.motivo,
        },
      });
      await this.auditoria.registrar(
        {
          accion: 'CITA_AGENDADA',
          usuarioId: actorId,
          contexto,
          entidad: 'cita',
          entidadId: c.id,
          detalle: {
            clienteId: c.clienteId,
            inicio: c.inicio.toISOString(),
            motivo: c.motivo,
          },
        },
        tx,
      );
      await this.outbox.add(tx, {
        topic: EVENTOS_CITA.agendada,
        key: c.clienteId,
        payload: { citaId: c.id },
      });
      return c;
    });
    this.outbox.notify();
    return this.conAvisos(cita, cliente, datos.enviarConfirmacion, actorId);
  }

  /**
   * CA-4.2 y CA-4.3, al agendar y al reprogramar: superposiciones (sin
   * bloquear) y la confirmación por email si se pide y el cliente tiene email.
   */
  private async conAvisos(
    cita: Cita,
    cliente: Pick<Cliente, 'email' | 'nombre'>,
    enviarConfirmacion: boolean,
    actorId: string,
  ) {
    const confirmacionEnviada =
      enviarConfirmacion && cliente.email
        ? await this.confirmar(cita, cliente.email, cliente.nombre)
        : false;
    return {
      ...citaPublica(cita),
      superposiciones: await this.superposiciones(
        cita.inicio,
        cita.duracionMin,
        actorId,
        cita.id,
      ),
      confirmacionEnviada,
    };
  }

  /**
   * La cita ya está guardada: si el email falla, la operación sigue bien y
   * responde `confirmacionEnviada` en false (H20). El log no lleva datos
   * personales (ni el email, ni el nombre, ni el mensaje del error).
   */
  private async confirmar(
    cita: Cita,
    email: string,
    nombre: string,
  ): Promise<boolean> {
    try {
      await this.notificador.enviar({
        tipo: 'CITA_CONFIRMACION',
        para: email,
        datos: {
          citaId: cita.id,
          inicio: cita.inicio.toISOString(),
          lugar: cita.lugar,
          link: cita.link,
          nombre,
        },
      });
      return true;
    } catch {
      this.logger.warn(
        `No se pudo enviar la confirmación de la cita ${cita.id}; la cita quedó guardada`,
      );
      return false;
    }
  }

  /**
   * Sale de Agendada solo si sigue Agendada: si otra operación la cambió
   * mientras tanto, la actualización no toca filas y es 409 (estados finales).
   */
  private async salirDeAgendada(
    tx: Tx,
    id: string,
    estado: EstadoCita,
    datos: Prisma.CitaUpdateManyMutationInput = {},
  ): Promise<Cita> {
    const { count } = await tx.cita.updateMany({
      where: { id, estado: 'AGENDADA' },
      data: { ...datos, estado },
    });
    if (count !== 1) {
      const existe = await tx.cita.count({ where: { id } });
      throw new ErrorNegocio(existe ? 'TRANSICION_INVALIDA' : 'NO_ENCONTRADO');
    }
    return tx.cita.findUniqueOrThrow({ where: { id } });
  }

  private async terminar(
    id: string,
    estado: 'REALIZADA' | 'CANCELADA',
    actorId: string,
    contexto: ContextoPeticion | undefined,
    motivo?: string,
  ) {
    const cita = await this.prisma.$transaction(async (tx) => {
      const c = await this.salirDeAgendada(
        tx,
        id,
        estado,
        motivo ? { motivoCancelacion: motivo } : {},
      );
      await this.auditoria.registrar(
        {
          accion: estado === 'REALIZADA' ? 'CITA_REALIZADA' : 'CITA_CANCELADA',
          usuarioId: actorId,
          contexto,
          entidad: 'cita',
          entidadId: id,
          detalle: { antes: 'AGENDADA', despues: estado },
        },
        tx,
      );
      await this.outbox.add(tx, {
        topic:
          estado === 'REALIZADA'
            ? EVENTOS_CITA.realizada
            : EVENTOS_CITA.cancelada,
        key: c.clienteId,
        payload: { citaId: id },
      });
      return c;
    });
    this.outbox.notify();
    return citaPublica(cita);
  }

  realizar(id: string, actorId: string, contexto?: ContextoPeticion) {
    return this.terminar(id, 'REALIZADA', actorId, contexto);
  }

  cancelar(
    id: string,
    motivo: string,
    actorId: string,
    contexto?: ContextoPeticion,
  ) {
    return this.terminar(id, 'CANCELADA', actorId, contexto, motivo);
  }

  /**
   * CA-4.4: la original queda Reprogramada y nace otra Agendada enlazada, en
   * una transacción. Como el alta, avisa superposiciones y puede confirmar (H6).
   */
  async reprogramar(
    id: string,
    cambios: {
      inicio: Date;
      duracionMin?: number;
      lugar?: string;
      link?: string;
      enviarConfirmacion?: boolean;
    },
    actorId: string,
    contexto?: ContextoPeticion,
  ) {
    const nueva = await this.prisma.$transaction(async (tx) => {
      const original = await this.salirDeAgendada(tx, id, 'REPROGRAMADA');
      // La cita nueva es una cita más: no para un cliente Inactivo (H15).
      await exigirClienteVigente(tx, original.clienteId);
      const virtual = cambios.link !== undefined && cambios.lugar === undefined;
      const n = await tx.cita.create({
        data: {
          clienteId: original.clienteId,
          inicio: cambios.inicio,
          duracionMin: cambios.duracionMin ?? original.duracionMin,
          lugar: virtual ? null : (cambios.lugar ?? original.lugar),
          link: cambios.link ?? (cambios.lugar ? null : original.link),
          motivo: original.motivo,
          citaAnteriorId: original.id,
        },
      });
      await this.auditoria.registrar(
        {
          accion: 'CITA_REPROGRAMADA',
          usuarioId: actorId,
          contexto,
          entidad: 'cita',
          entidadId: id,
          detalle: {
            antes: 'AGENDADA',
            despues: 'REPROGRAMADA',
            nuevaCitaId: n.id,
            inicio: n.inicio.toISOString(),
          },
        },
        tx,
      );
      await this.outbox.add(tx, {
        topic: EVENTOS_CITA.reprogramada,
        key: original.clienteId,
        payload: { citaId: id, nuevaCitaId: n.id },
      });
      return n;
    });
    this.outbox.notify();
    const cliente = await this.prisma.cliente.findUniqueOrThrow({
      where: { id: nueva.clienteId },
    });
    return this.conAvisos(
      nueva,
      cliente,
      cambios.enviarConfirmacion ?? false,
      actorId,
    );
  }

  /** CA-4.5: citas del rango (sin reprogramadas ni canceladas) y ocupados de Google (CA-4.7). */
  async agenda(desde: Date, hasta: Date, usuarioId: string) {
    const citas = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT id FROM citas
      WHERE estado IN ('AGENDADA', 'REALIZADA')
        AND inicio < ${hasta}
        AND inicio + make_interval(mins => duracion_min) > ${desde}
      ORDER BY inicio`;
    const filas = await this.prisma.cita.findMany({
      where: { id: { in: citas.map((c) => c.id) } },
      orderBy: { inicio: 'asc' },
    });
    return {
      citas: filas.map(citaPublica),
      ocupados: await this.bloquesOcupados(usuarioId, desde, hasta),
    };
  }
}
