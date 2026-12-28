import { Inject, Injectable } from '@nestjs/common';
import { OnOutboxMessage } from '@nestjs/outbox';
import { NOTIFICADOR, type NotificadorPort } from '../../../common/puertos.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { nombreCliente } from '../../cobros/vistas.js';
import { aDia } from '../../cronograma/dias.js';
import {
  EVENTOS_TERMINACIONES,
  type EventoComentario,
  type EventoSeleccion,
  type EventoVisita,
} from '../eventos.js';

const PERSONA = { id: true, email: true, nombre: true } as const;

/** La obra con su titular (ficha y usuario). */
export const OBRA_CON_TITULAR = {
  select: {
    id: true,
    nombre: true,
    cliente: {
      select: {
        nombre: true,
        apellido: true,
        razonSocial: true,
        email: true,
        usuario: { select: PERSONA },
      },
    },
  },
} as const;

type Titular = {
  nombre: string;
  email: string | null;
  usuario: { id: string; email: string | null; nombre: string } | null;
};

export type Destino = { id: string | null; email: string; nombre: string };

/** El titular de la ficha (H10): su usuario o, si no, el email de la ficha. */
export const destinoTitular = (t: Titular): Destino | null => {
  const email = t.usuario?.email ?? t.email;
  return email
    ? {
        id: t.usuario?.id ?? null,
        email,
        nombre: t.usuario?.nombre ?? t.nombre,
      }
    : null;
};

const SELECCION = {
  id: true,
  titulo: true,
  ubicacion: true,
  fechaLimite: true,
  opcionElegida: { select: { titulo: true } },
  elegidaPor: true,
  creador: { select: PERSONA },
  obra: OBRA_CON_TITULAR,
} satisfies Prisma.SeleccionSelect;

/**
 * Avisos de terminaciones (plan 013 §6.8, H10): consumidor
 * `terminaciones-avisos`, solo email hasta la 018 (regla 6). Al titular la
 * selección enviada, la reabierta y los comentarios de la Arquitecta; a la
 * Arquitecta que creó la selección, la elección y los comentarios del
 * cliente. Quien hizo la acción no recibe su propio aviso. Un registro que
 * ya no existe no se avisa (no traba el outbox).
 */
@Injectable()
export class AvisosTerminaciones {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(NOTIFICADOR) private readonly notificador: NotificadorPort,
  ) {}

  private seleccion(id: string) {
    return this.prisma.seleccion.findUnique({
      where: { id },
      select: SELECCION,
    });
  }

  /** CA-1.2: SELECCION_ENVIADA al titular. */
  @OnOutboxMessage(EVENTOS_TERMINACIONES.seleccionEnviada, {
    consumer: 'terminaciones-avisos',
  })
  async alEnviar({ seleccionId }: EventoSeleccion): Promise<void> {
    const s = await this.seleccion(seleccionId);
    const para = s && destinoTitular(s.obra.cliente);
    if (!s || !para) return;
    await this.notificador.enviar({
      tipo: 'SELECCION_ENVIADA',
      para: para.email,
      datos: {
        destinatario: para.nombre,
        seleccionId,
        titulo: s.titulo,
        ubicacion: s.ubicacion,
        fechaLimite: aDia(s.fechaLimite),
        obra: s.obra.nombre,
        obraId: s.obra.id,
      },
    });
  }

  /** CA-2.1: SELECCION_ELEGIDA a la Arquitecta que la creó. */
  @OnOutboxMessage(EVENTOS_TERMINACIONES.eleccion, {
    consumer: 'terminaciones-avisos',
  })
  async alElegir({ seleccionId }: EventoSeleccion): Promise<void> {
    const s = await this.seleccion(seleccionId);
    if (!s?.opcionElegida || s.creador.id === s.elegidaPor) return;
    await this.notificador.enviar({
      tipo: 'SELECCION_ELEGIDA',
      para: s.creador.email,
      datos: {
        destinatario: s.creador.nombre,
        seleccionId,
        titulo: s.titulo,
        opcion: s.opcionElegida.titulo,
        cliente: nombreCliente(s.obra.cliente),
        obra: s.obra.nombre,
        obraId: s.obra.id,
      },
    });
  }

  /** H5: SELECCION_REABIERTA al titular, con el motivo. */
  @OnOutboxMessage(EVENTOS_TERMINACIONES.seleccionReabierta, {
    consumer: 'terminaciones-avisos',
  })
  async alReabrir({ seleccionId }: EventoSeleccion): Promise<void> {
    const s = await this.seleccion(seleccionId);
    const para = s && destinoTitular(s.obra.cliente);
    if (!s || !para) return;
    const cambio = await this.prisma.cambioSeleccion.findFirst({
      where: { seleccionId, de: 'ELEGIDA', a: 'ABIERTA' },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { motivo: true },
    });
    await this.notificador.enviar({
      tipo: 'SELECCION_REABIERTA',
      para: para.email,
      datos: {
        destinatario: para.nombre,
        seleccionId,
        titulo: s.titulo,
        motivo: cambio?.motivo ?? null,
        obra: s.obra.nombre,
        obraId: s.obra.id,
      },
    });
  }

  /** H16: COMENTARIO_SELECCION a la otra parte. */
  @OnOutboxMessage(EVENTOS_TERMINACIONES.comentario, {
    consumer: 'terminaciones-avisos',
  })
  async alComentar({ comentarioId }: EventoComentario): Promise<void> {
    const c = await this.prisma.comentarioSeleccion.findUnique({
      where: { id: comentarioId },
      select: {
        texto: true,
        autor: { select: { id: true, nombre: true, perfil: true } },
        seleccion: { select: SELECCION },
      },
    });
    if (!c) return;
    const s = c.seleccion;
    const delEstudio = c.autor.perfil === 'ARQUITECTA';
    const para: Destino | null = delEstudio
      ? destinoTitular(s.obra.cliente)
      : s.creador;
    if (!para || para.id === c.autor.id) return;
    await this.notificador.enviar({
      tipo: 'COMENTARIO_SELECCION',
      para: para.email,
      datos: {
        destinatario: para.nombre,
        comentarioId,
        seleccionId: s.id,
        titulo: s.titulo,
        autor: c.autor.nombre,
        texto: c.texto,
        destino: delEstudio ? 'CLIENTE' : 'ESTUDIO',
        obra: s.obra.nombre,
        obraId: s.obra.id,
      },
    });
  }

  /** CA-5.1b: VISITA_COMPRAS_* al titular, con fecha, lugar y lista. */
  private async avisarVisita(
    visitaId: string,
    tipo:
      | 'VISITA_COMPRAS_AGENDADA'
      | 'VISITA_COMPRAS_MODIFICADA'
      | 'VISITA_COMPRAS_CANCELADA',
  ) {
    const v = await this.prisma.visitaCompras.findUnique({
      where: { id: visitaId },
      select: VISITA,
    });
    const para = v && destinoTitular(v.obra.cliente);
    if (!v || !para) return;
    await this.notificador.enviar({
      tipo,
      para: para.email,
      datos: datosVisita(v, para),
    });
  }

  @OnOutboxMessage(EVENTOS_TERMINACIONES.visitaAgendada, {
    consumer: 'terminaciones-avisos',
  })
  alAgendarVisita({ visitaId }: EventoVisita): Promise<void> {
    return this.avisarVisita(visitaId, 'VISITA_COMPRAS_AGENDADA');
  }

  @OnOutboxMessage(EVENTOS_TERMINACIONES.visitaModificada, {
    consumer: 'terminaciones-avisos',
  })
  alModificarVisita({ visitaId }: EventoVisita): Promise<void> {
    return this.avisarVisita(visitaId, 'VISITA_COMPRAS_MODIFICADA');
  }

  @OnOutboxMessage(EVENTOS_TERMINACIONES.visitaCancelada, {
    consumer: 'terminaciones-avisos',
  })
  alCancelarVisita({ visitaId }: EventoVisita): Promise<void> {
    return this.avisarVisita(visitaId, 'VISITA_COMPRAS_CANCELADA');
  }
}

/** La visita con su obra y el titular (avisos y barrido). */
export const VISITA = {
  id: true,
  inicio: true,
  lugar: true,
  lista: true,
  motivoCancelacion: true,
  obra: OBRA_CON_TITULAR,
} satisfies Prisma.VisitaComprasSelect;

/** Datos de los emails de la visita (las plantillas usan fecha, lugar y lista). */
export const datosVisita = (
  v: Prisma.VisitaComprasGetPayload<{ select: typeof VISITA }>,
  para: Destino,
) => ({
  destinatario: para.nombre,
  visitaId: v.id,
  inicio: v.inicio.toISOString(),
  lugar: v.lugar,
  lista: v.lista,
  motivo: v.motivoCancelacion,
  obra: v.obra.nombre,
  obraId: v.obra.id,
});
