import { Inject, Injectable } from '@nestjs/common';
import { OnOutboxMessage } from '@nestjs/outbox';
import {
  type Mensaje,
  NOTIFICADOR,
  type NotificadorPort,
} from '../../../common/puertos.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import {
  DOCUMENTOS,
  type DocumentosPort,
} from '../../obras/puertos/puertos.js';
import {
  EVENTOS_DISENO,
  type EventoAmbiente,
  type EventoDisenoObra,
  type EventoObservacion,
  type EventoVersion,
} from '../eventos.js';
import { CHAT_DISENO, type ChatDisenoPort } from '../puertos/puertos.js';
import { nombreDe, rotulo } from '../vistas.js';

type Para = { email: string; nombre: string };

/**
 * Avisos de la 008 (plan §6.3): consumidor `diseno-avisos` de cada tópico
 * `diseno.*`. Solo email hasta la 018; las respuestas en los hilos no avisan.
 * Ningún aviso al cliente lleva lo interno (devoluciones, marcadores I-n).
 */
@Injectable()
export class AvisosDiseno {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(NOTIFICADOR) private readonly notificador: NotificadorPort,
  ) {}

  private async obra(obraId: string) {
    const o = await this.prisma.obra.findUniqueOrThrow({
      where: { id: obraId },
      select: {
        id: true,
        nombre: true,
        cliente: {
          select: {
            nombre: true,
            email: true,
            usuario: { select: { email: true } },
          },
        },
        disenador: {
          select: { email: true, nombre: true, apellido: true, estado: true },
        },
      },
    });
    const emailCliente = o.cliente.usuario?.email ?? o.cliente.email;
    return {
      id: o.id,
      nombre: o.nombre,
      cliente: emailCliente
        ? { email: emailCliente, nombre: o.cliente.nombre }
        : null,
      disenador:
        o.disenador?.estado === 'ACTIVA'
          ? { email: o.disenador.email, nombre: nombreDe(o.disenador) }
          : null,
    };
  }

  private arquitecta(): Promise<Para | null> {
    return this.prisma.usuario.findFirst({
      where: { perfil: 'ARQUITECTA', estado: 'ACTIVA' },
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

  private async version(e: { obraId: string; versionId: string }) {
    const [o, v] = await Promise.all([
      this.obra(e.obraId),
      this.prisma.versionDiseno.findUniqueOrThrow({
        where: { id: e.versionId },
        include: { ambiente: { select: { nombre: true } } },
      }),
    ]);
    return {
      o,
      datos: {
        obra: o.nombre,
        obraId: o.id,
        ambiente: v.ambiente.nombre,
        numero: v.numero,
      },
    };
  }

  @OnOutboxMessage(EVENTOS_DISENO.porLiberar, { consumer: 'diseno-avisos' })
  async alPorLiberar(e: EventoVersion): Promise<void> {
    const { datos } = await this.version(e);
    await this.enviar(await this.arquitecta(), {
      tipo: 'DISENO_POR_LIBERAR',
      datos,
    });
  }

  @OnOutboxMessage(EVENTOS_DISENO.devuelta, { consumer: 'diseno-avisos' })
  async alDevolver(e: EventoVersion): Promise<void> {
    const { o, datos } = await this.version(e);
    await this.enviar(o.disenador, {
      tipo: 'DISENO_DEVUELTO',
      datos: { ...datos, comentario: e.comentario ?? '' },
    });
  }

  @OnOutboxMessage(EVENTOS_DISENO.publicada, { consumer: 'diseno-avisos' })
  async alPublicar(e: EventoVersion): Promise<void> {
    const { o, datos } = await this.version(e);
    await this.enviar(o.cliente, { tipo: 'DISENO_PUBLICADO', datos });
  }

  @OnOutboxMessage(EVENTOS_DISENO.listaParaAprobar, {
    consumer: 'diseno-avisos',
  })
  async alListaParaAprobar(e: EventoVersion): Promise<void> {
    const { o, datos } = await this.version(e);
    await this.enviar(o.cliente, { tipo: 'DISENO_LISTO_PARA_APROBAR', datos });
  }

  private async observacion(e: EventoObservacion) {
    const [{ o, datos }, m] = await Promise.all([
      this.version(e),
      this.prisma.marcadorDiseno.findUniqueOrThrow({
        where: { id: e.marcadorId },
      }),
    ]);
    return { o, datos: { ...datos, marcador: rotulo(m) } };
  }

  @OnOutboxMessage(EVENTOS_DISENO.observacionCreada, {
    consumer: 'diseno-avisos',
  })
  async alObservar(e: EventoObservacion): Promise<void> {
    const { o, datos } = await this.observacion(e);
    await this.enviar(o.disenador, { tipo: 'DISENO_OBSERVACION', datos });
  }

  @OnOutboxMessage(EVENTOS_DISENO.observacionDevuelta, {
    consumer: 'diseno-avisos',
  })
  async alDevolverObservacion(e: EventoObservacion): Promise<void> {
    const { o, datos } = await this.observacion(e);
    await this.enviar(o.disenador, {
      tipo: 'DISENO_OBSERVACION_DEVUELTA',
      datos: { ...datos, comentario: e.comentario ?? '' },
    });
  }

  @OnOutboxMessage(EVENTOS_DISENO.ambienteAprobado, {
    consumer: 'diseno-avisos',
  })
  async alAprobar(e: EventoAmbiente): Promise<void> {
    if (!e.versionId) return;
    const { o, datos } = await this.version({ ...e, versionId: e.versionId });
    const m = { tipo: 'DISENO_AMBIENTE_APROBADO' as const, datos };
    await this.enviar(await this.arquitecta(), m);
    await this.enviar(o.disenador, m);
  }

  /** CA-8.1: al Diseñador y al cliente, sin datos del adicional. */
  @OnOutboxMessage(EVENTOS_DISENO.ambienteReabierto, {
    consumer: 'diseno-avisos',
  })
  async alReabrir(e: EventoAmbiente): Promise<void> {
    const [o, a] = await Promise.all([
      this.obra(e.obraId),
      this.prisma.ambienteDiseno.findUniqueOrThrow({
        where: { id: e.ambienteId },
      }),
    ]);
    const datos = { obra: o.nombre, obraId: o.id, ambiente: a.nombre };
    await this.enviar(o.disenador, { tipo: 'DISENO_REABIERTO', datos });
    await this.enviar(o.cliente, {
      tipo: 'DISENO_REABIERTO',
      datos: { ...datos, paraCliente: true },
    });
  }

  @OnOutboxMessage(EVENTOS_DISENO.cerrado, { consumer: 'diseno-avisos' })
  async alCerrar(e: EventoDisenoObra): Promise<void> {
    const o = await this.obra(e.obraId);
    const m = {
      tipo: 'DISENO_CERRADO' as const,
      datos: { obra: o.nombre, obraId: o.id },
    };
    await this.enviar(await this.arquitecta(), m);
    await this.enviar(o.disenador, m);
  }
}

/** CA-6.4: los archivos del ambiente aprobado pasan a Documentos (017). */
@Injectable()
export class DocumentosDiseno {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(DOCUMENTOS) private readonly documentos: DocumentosPort,
  ) {}

  @OnOutboxMessage(EVENTOS_DISENO.ambienteAprobado, {
    consumer: 'diseno-documentos',
  })
  async alAprobar(e: EventoAmbiente): Promise<void> {
    if (!e.versionId) return;
    const archivos = await this.prisma.archivoVersionDiseno.findMany({
      where: { versionId: e.versionId },
      orderBy: { orden: 'asc' },
      select: { archivoId: true },
    });
    await this.documentos.alAprobarDiseno({
      obraId: e.obraId,
      ambienteId: e.ambienteId,
      versionId: e.versionId,
      archivoIds: archivos.map((a) => a.archivoId),
    });
  }
}

/** CA-7.1 a 7.3, CA-8.1: el chat del Diseñador con el cliente (016). */
@Injectable()
export class ChatDiseno {
  constructor(@Inject(CHAT_DISENO) private readonly chat: ChatDisenoPort) {}

  @OnOutboxMessage(EVENTOS_DISENO.cerrado, { consumer: 'diseno-chat' })
  alCerrar(e: EventoDisenoObra): Promise<void> {
    return this.chat.alCerrar(e.obraId);
  }

  @OnOutboxMessage(EVENTOS_DISENO.reabierto, { consumer: 'diseno-chat' })
  alReabrir(e: EventoDisenoObra): Promise<void> {
    return this.chat.alReabrir(e.obraId);
  }
}
