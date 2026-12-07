import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import type { Request } from 'express';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import { RELOJ, type RelojPort } from '../../common/puertos.js';
import { tipar } from '../../config/configuracion.module.js';
import { PrismaService } from '../../infraestructura/prisma.service.js';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import type { UsuarioActual } from './sesion-actual.js';
import type { PayloadAcceso, PayloadSoporte } from './tokens.service.js';

const LECTURA = new Set(['GET', 'HEAD']);

/**
 * Valida el Bearer. Con access token exige que la sesión siga viva y la cuenta
 * activa, así un bloqueo corta el acceso al instante (CA-6.1). Con token de
 * soporte exige la solicitud aceptada y vigente, audita cada request y rechaza
 * las escrituras (RF-11).
 */
@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, 'jwt') {
  constructor(
    config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      secretOrKey: tipar(config).get('JWT_ACCESS_SECRET', { infer: true }),
      passReqToCallback: true,
    });
  }

  async validate(
    req: Request,
    payload: PayloadAcceso | PayloadSoporte,
  ): Promise<UsuarioActual> {
    if (payload.tipo === 'acceso') {
      const sesion = await this.prisma.sesion.findUnique({
        where: { id: payload.sid },
        include: { usuario: true },
      });
      if (
        !sesion ||
        sesion.revocadaAt ||
        sesion.expiraAt <= this.reloj.ahora() ||
        sesion.usuario.estado !== 'ACTIVA'
      ) {
        throw new ErrorNegocio('NO_AUTENTICADO');
      }
      const u = sesion.usuario;
      return {
        id: u.id,
        perfil: u.perfil,
        email: u.email,
        sesionId: sesion.id,
      };
    }

    if (payload.tipo === 'soporte') {
      const solicitud = await this.prisma.solicitudSoporte.findUnique({
        where: { id: payload.sol },
        include: { usuario: true },
      });
      const ahora = this.reloj.ahora();
      // T051: el usuario observado y el Sis que actúa tienen que seguir activos.
      const actor = solicitud
        ? await this.prisma.usuario.findUnique({
            where: { id: payload.actor },
            select: { estado: true },
          })
        : null;
      if (
        !solicitud ||
        solicitud.solicitanteId !== payload.actor ||
        solicitud.estado !== 'ACEPTADA' ||
        !solicitud.fin
      ) {
        throw new ErrorNegocio('NO_AUTENTICADO');
      }
      if (solicitud.fin <= ahora) {
        // Vencimiento a los 60 minutos (CA-11.2).
        await this.prisma.solicitudSoporte.updateMany({
          where: { id: solicitud.id, estado: 'ACEPTADA' },
          data: { estado: 'EXPIRADA' },
        });
        throw new ErrorNegocio('NO_AUTENTICADO');
      }
      if (solicitud.usuario.estado !== 'ACTIVA' || actor?.estado !== 'ACTIVA') {
        // T057: expiración anticipada (estados.md), con fin = ahora y auditada.
        await this.expirarAntes(
          solicitud.id,
          payload.actor,
          solicitud.usuarioId,
          solicitud.usuario.estado !== 'ACTIVA'
            ? 'USUARIO_INACTIVO'
            : 'SIS_INACTIVO',
          ahora,
          {
            ip: req.ip ?? null,
            userAgent: req.get('user-agent') ?? null,
          },
        );
        throw new ErrorNegocio('NO_AUTENTICADO');
      }
      await this.auditoria.registrar({
        accion: 'SOPORTE_ACCESO',
        usuarioId: payload.actor,
        contexto: {
          ip: req.ip ?? null,
          userAgent: req.get('user-agent') ?? null,
        },
        entidad: 'solicitud_soporte',
        entidadId: solicitud.id,
        detalle: {
          ruta: `${req.method} ${req.originalUrl.split('?')[0]}`,
          motivo: solicitud.motivo,
          usuarioObservado: solicitud.usuarioId,
        },
      });
      if (!LECTURA.has(req.method))
        throw new ErrorNegocio('SOPORTE_SOLO_LECTURA');
      const u = solicitud.usuario;
      return {
        id: u.id,
        perfil: u.perfil,
        email: u.email,
        soporte: {
          solicitudId: solicitud.id,
          actorId: payload.actor,
          motivo: solicitud.motivo,
        },
      };
    }

    throw new ErrorNegocio('NO_AUTENTICADO');
  }

  /** Aceptada → Expirada anticipada: una sola vez aunque lleguen requests en paralelo. */
  private async expirarAntes(
    solicitudId: string,
    actorId: string,
    usuarioObservado: string,
    motivo: 'USUARIO_INACTIVO' | 'SIS_INACTIVO',
    ahora: Date,
    contexto: { ip: string | null; userAgent: string | null },
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.solicitudSoporte.updateMany({
        where: { id: solicitudId, estado: 'ACEPTADA' },
        data: { estado: 'EXPIRADA', fin: ahora },
      });
      if (count !== 1) return;
      await this.auditoria.registrar(
        {
          accion: 'SOPORTE_EXPIRADA',
          usuarioId: actorId,
          contexto,
          entidad: 'solicitud_soporte',
          entidadId: solicitudId,
          detalle: { motivo, usuarioObservado },
        },
        tx,
      );
    });
  }
}
