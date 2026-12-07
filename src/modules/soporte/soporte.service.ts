import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import {
  NOTIFICADOR,
  type NotificadorPort,
  RELOJ,
  type RelojPort,
} from '../../common/puertos.js';
import type { SolicitudSoporte } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infraestructura/prisma.service.js';
import { TokensService } from '../auth/tokens.service.js';

export const DURACION_SOPORTE_MS = 60 * 60_000; // CA-11.2

const vista = (s: SolicitudSoporte) => ({
  id: s.id,
  usuarioId: s.usuarioId,
  solicitanteId: s.solicitanteId,
  motivo: s.motivo,
  estado: s.estado,
  inicio: s.inicio,
  fin: s.fin,
  createdAt: s.createdAt,
});

/** RF-11: acceso de soporte con consentimiento, solo lectura y 60 minutos. */
@Injectable()
export class SoporteService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokensService,
    @Inject(NOTIFICADOR) private readonly notificador: NotificadorPort,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  async solicitar(usuarioId: string, motivo: string, solicitanteId: string) {
    const usuario = await this.prisma.usuario.findUnique({
      where: { id: usuarioId },
    });
    if (!usuario || usuario.estado !== 'ACTIVA')
      throw new ErrorNegocio('NO_ENCONTRADO');
    const solicitud = await this.prisma.solicitudSoporte.create({
      data: { usuarioId, motivo, solicitanteId },
    });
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
    const actualizada = await this.prisma.solicitudSoporte.update({
      where: { id },
      data: acepta
        ? {
            estado: 'ACEPTADA',
            inicio: ahora,
            fin: new Date(ahora.getTime() + DURACION_SOPORTE_MS),
          }
        : { estado: 'RECHAZADA' },
    });
    return vista(actualizada);
  }

  /** Token de solo lectura que vence con la solicitud; sin renovación (CA-11.2). */
  async token(id: string, actorId: string) {
    const solicitud = await this.buscar(id);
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
