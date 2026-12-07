import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import {
  NOTIFICADOR,
  type NotificadorPort,
  RELOJ,
  type RelojPort,
} from '../../common/puertos.js';
import type {
  SolicitudSoporte,
  Usuario,
} from '../../generated/prisma/client.js';
import type { Perfil } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../infraestructura/prisma.service.js';
import { protegerContacto } from '../../common/privacidad/enmascarar.js';
import { TokensService } from '../auth/tokens.service.js';

export const DURACION_SOPORTE_MS = 60 * 60_000; // CA-11.2

const vista = (
  s: SolicitudSoporte & {
    usuario?: Pick<Usuario, 'id' | 'nombre' | 'apellido' | 'email' | 'perfil'>;
  },
  lector?: { id: string; perfil: Perfil },
) => ({
  id: s.id,
  usuarioId: s.usuarioId,
  solicitanteId: s.solicitanteId,
  motivo: s.motivo,
  estado: s.estado,
  inicio: s.inicio,
  fin: s.fin,
  createdAt: s.createdAt,
  ...(s.usuario ? { usuario: usuarioDeSolicitud(s.usuario, lector) } : {}),
});

/** CA-1.5: Sis ve enmascarado el email de clientes y contactos; el destinatario, el suyo. */
function usuarioDeSolicitud(
  u: Pick<Usuario, 'id' | 'nombre' | 'apellido' | 'email' | 'perfil'>,
  lector?: { id: string; perfil: Perfil },
) {
  const visible =
    lector && lector.id !== u.id ? protegerContacto(u, lector) : u;
  return {
    id: visible.id,
    nombre: visible.nombre,
    apellido: visible.apellido,
    email: visible.email,
  };
}

const DATOS_USUARIO = {
  select: { id: true, nombre: true, apellido: true, email: true, perfil: true },
} as const;

/** RF-11: acceso de soporte con consentimiento, solo lectura y 60 minutos. */
@Injectable()
export class SoporteService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokensService,
    @Inject(NOTIFICADOR) private readonly notificador: NotificadorPort,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  /** Sis ve todas; cualquier otro usuario, solo las dirigidas a él. */
  async listar(q: {
    verTodas: boolean;
    usuarioId: string;
    lector: { id: string; perfil: Perfil };
    limit: number;
    cursor?: string;
  }) {
    await this.expirarVencidas();
    const filas = await this.prisma.solicitudSoporte.findMany({
      where: {
        ...(q.verTodas ? {} : { usuarioId: q.usuarioId }),
        ...(q.cursor ? { id: { lt: q.cursor } } : {}),
      },
      include: { usuario: DATOS_USUARIO },
      orderBy: { id: 'desc' },
      take: q.limit + 1,
    });
    const items = filas.slice(0, q.limit);
    return {
      items: items.map((s) => vista(s, q.lector)),
      siguienteCursor:
        filas.length > q.limit ? items[items.length - 1].id : null,
    };
  }

  async obtener(
    id: string,
    q: {
      verTodas: boolean;
      usuarioId: string;
      lector: { id: string; perfil: Perfil };
    },
  ) {
    await this.expirarVencidas();
    const s = z.uuid().safeParse(id).success
      ? await this.prisma.solicitudSoporte.findUnique({
          where: { id },
          include: { usuario: DATOS_USUARIO },
        })
      : null;
    // Una solicitud ajena responde igual que una inexistente.
    if (!s || (!q.verTodas && s.usuarioId !== q.usuarioId))
      throw new ErrorNegocio('NO_ENCONTRADO');
    return vista(s, q.lector);
  }

  /** Las aceptadas cuyo plazo terminó pasan a Expirada (CA-11.2). */
  private async expirarVencidas(): Promise<void> {
    await this.prisma.solicitudSoporte.updateMany({
      where: { estado: 'ACEPTADA', fin: { lte: this.reloj.ahora() } },
      data: { estado: 'EXPIRADA' },
    });
  }

  async solicitar(usuarioId: string, motivo: string, solicitanteId: string) {
    if (!z.uuid().safeParse(usuarioId).success)
      throw new ErrorNegocio('NO_ENCONTRADO');
    // T063: la fila del usuario queda tomada hasta crear la solicitud, así un
    // bloqueo simultáneo espera y la rechaza, o este pedido ve la cuenta bloqueada.
    const { usuario, solicitud } = await this.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM usuarios WHERE id = ${usuarioId}::uuid FOR UPDATE`;
        const usuario = await tx.usuario.findUnique({
          where: { id: usuarioId },
        });
        if (!usuario || usuario.estado !== 'ACTIVA')
          throw new ErrorNegocio('NO_ENCONTRADO');
        const solicitud = await tx.solicitudSoporte.create({
          data: { usuarioId, motivo, solicitanteId },
        });
        return { usuario, solicitud };
      },
    );
    await this.notificador.enviar({
      tipo: 'SOLICITUD_SOPORTE',
      para: usuario.email,
      datos: { solicitudId: solicitud.id, motivo },
    });
    return vista(solicitud);
  }

  /** CA-11.1: solo el destinatario acepta o rechaza, y solo una vez. */
  async responder(id: string, usuarioId: string, acepta: boolean) {
    const solicitud = await this.buscar(id);
    if (solicitud.usuarioId !== usuarioId)
      throw new ErrorNegocio('SIN_PERMISO');
    if (solicitud.estado !== 'PENDIENTE')
      throw new ErrorNegocio('TRANSICION_INVALIDA');
    const ahora = this.reloj.ahora();
    // T063: solo desde Pendiente, aunque otra operación la haya cambiado recién.
    const { count } = await this.prisma.solicitudSoporte.updateMany({
      where: { id, estado: 'PENDIENTE' },
      data: acepta
        ? {
            estado: 'ACEPTADA',
            inicio: ahora,
            fin: new Date(ahora.getTime() + DURACION_SOPORTE_MS),
          }
        : { estado: 'RECHAZADA' },
    });
    if (count !== 1) throw new ErrorNegocio('TRANSICION_INVALIDA');
    const actualizada = await this.prisma.solicitudSoporte.findUniqueOrThrow({
      where: { id },
    });
    return vista(actualizada);
  }

  /** Token de solo lectura que vence con la solicitud; sin renovación (CA-11.2). */
  async token(id: string, actorId: string) {
    const solicitud = await this.buscar(id);
    // T051: solo quien pidió el acceso; para otro Sis es como si no existiera.
    if (solicitud.solicitanteId !== actorId)
      throw new ErrorNegocio('NO_ENCONTRADO');
    const ahora = this.reloj.ahora();
    if (
      solicitud.estado === 'ACEPTADA' &&
      solicitud.fin &&
      solicitud.fin <= ahora
    ) {
      await this.prisma.solicitudSoporte.update({
        where: { id },
        data: { estado: 'EXPIRADA' },
      });
      throw new ErrorNegocio(
        'TRANSICION_INVALIDA',
        'El acceso venció: hace falta un nuevo consentimiento',
      );
    }
    if (solicitud.estado !== 'ACEPTADA' || !solicitud.fin) {
      throw new ErrorNegocio(
        'TRANSICION_INVALIDA',
        'El usuario no aceptó la solicitud',
      );
    }
    const segundos = (solicitud.fin.getTime() - ahora.getTime()) / 1000;
    return {
      token: await this.tokens.firmarSoporte(
        { sub: solicitud.usuarioId, sol: solicitud.id, actor: actorId },
        segundos,
      ),
      expiraEn: Math.floor(segundos),
    };
  }

  private async buscar(id: string): Promise<SolicitudSoporte> {
    const s = z.uuid().safeParse(id).success
      ? await this.prisma.solicitudSoporte.findUnique({ where: { id } })
      : null;
    if (!s) throw new ErrorNegocio('NO_ENCONTRADO');
    return s;
  }
}
