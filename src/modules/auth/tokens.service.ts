import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { ContextoPeticion } from '../../common/contexto.js';
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import { RELOJ, type RelojPort } from '../../common/puertos.js';
import { type ConfigTipada, tipar } from '../../config/configuracion.module.js';
import type { Prisma, Usuario } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infraestructura/prisma.service.js';
import { sha256, tokenAleatorio } from './hash.js';

export type PayloadAcceso = {
  tipo: 'acceso';
  sub: string;
  sid: string;
  perfil: string;
};
export type PayloadSoporte = {
  tipo: 'soporte';
  sub: string;
  sol: string;
  actor: string;
};
export type PayloadDesafio = {
  tipo: 'desafio';
  sub: string;
  vence: number;
  pres?: string;
};

export type SesionEmitida = {
  accessToken: string;
  expiraEn: number;
  refreshToken: string;
  usuario: {
    id: string;
    nombre: string;
    apellido: string;
    perfil: string;
    dosfaConfigurado: boolean;
    datosPendientes: DatoPendiente[];
  };
};

export type DatoPendiente = 'telefono';

/**
 * CA-3.5 (T045): datos obligatorios que faltan y la web pide en "Completar datos"
 * antes de seguir. Hoy solo el teléfono del cliente o contacto creado con Google.
 */
export function datosPendientes(
  u: Pick<Usuario, 'perfil' | 'telefono'>,
): DatoPendiente[] {
  const externo = u.perfil === 'CLIENTE' || u.perfil === 'CONTACTO';
  return externo && !u.telefono?.trim() ? ['telefono'] : [];
}

/** Access token JWT corto + refresh opaco rotativo con familias (arquitectura §4, CA-3.4). */
@Injectable()
export class TokensService {
  private readonly config: ConfigTipada;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    @Inject(RELOJ) private readonly reloj: RelojPort,
    config: ConfigService,
  ) {
    this.config = tipar(config);
  }

  async emitir(
    usuario: Usuario,
    contexto: ContextoPeticion,
    familia: string = randomUUID(),
  ): Promise<SesionEmitida> {
    const refreshToken = tokenAleatorio();
    const dias = this.config.get('JWT_REFRESH_TTL_DIAS', { infer: true });
    // T070 · N28: la sesión nace en la misma transacción que relee la cuenta
    // con FOR SHARE. Una transferencia, un bloqueo o una baja simultáneos
    // esperan y la revocan, o esta ve el cambio y no la emite: el 2FA y el
    // perfil se decidieron con datos que ya no valen, hay que volver a entrar.
    const sesion = await this.prisma.$transaction(async (tx) => {
      const [actual] = await tx.$queryRaw<
        { perfil: string; estado: string }[]
      >`SELECT perfil::text, estado::text FROM usuarios WHERE id = ${usuario.id}::uuid FOR SHARE`;
      if (
        !actual ||
        actual.perfil !== usuario.perfil ||
        actual.estado !== usuario.estado
      )
        throw new ErrorNegocio('NO_AUTENTICADO');
      return tx.sesion.create({
        data: {
          usuarioId: usuario.id,
          refreshHash: sha256(refreshToken),
          familia,
          ip: contexto.ip,
          userAgent: contexto.userAgent,
          expiraAt: new Date(this.reloj.ahora().getTime() + dias * 86_400_000),
        },
      });
    });
    const minutos = this.config.get('JWT_ACCESS_TTL_MIN', { infer: true });
    const payload: PayloadAcceso = {
      tipo: 'acceso',
      sub: usuario.id,
      sid: sesion.id,
      perfil: usuario.perfil,
    };
    return {
      accessToken: await this.jwt.signAsync(payload, {
        expiresIn: minutos * 60,
      }),
      expiraEn: minutos * 60,
      refreshToken,
      usuario: {
        id: usuario.id,
        nombre: usuario.nombre,
        apellido: usuario.apellido,
        perfil: usuario.perfil,
        dosfaConfigurado: usuario.dosfaMetodo !== null,
        datosPendientes: datosPendientes(usuario),
      },
    };
  }

  /** Rota el refresh. Si se presenta uno ya usado o revocado, revoca toda la familia. */
  async refrescar(
    refreshToken: string | undefined,
    contexto: ContextoPeticion,
  ): Promise<SesionEmitida> {
    if (!refreshToken) throw new ErrorNegocio('NO_AUTENTICADO');
    const sesion = await this.prisma.sesion.findUnique({
      where: { refreshHash: sha256(refreshToken) },
      include: { usuario: true },
    });
    if (!sesion) throw new ErrorNegocio('NO_AUTENTICADO');
    if (sesion.revocadaAt) {
      await this.revocarFamilia(sesion.familia);
      throw new ErrorNegocio('NO_AUTENTICADO');
    }
    if (
      sesion.expiraAt <= this.reloj.ahora() ||
      sesion.usuario.estado !== 'ACTIVA'
    ) {
      throw new ErrorNegocio('NO_AUTENTICADO');
    }
    const revocada = await this.prisma.sesion.updateMany({
      where: { id: sesion.id, revocadaAt: null },
      data: { revocadaAt: this.reloj.ahora() },
    });
    if (revocada.count === 0) {
      // Otra petición rotó el mismo token en paralelo: se trata como reuso.
      await this.revocarFamilia(sesion.familia);
      throw new ErrorNegocio('NO_AUTENTICADO');
    }
    return this.emitir(sesion.usuario, contexto, sesion.familia);
  }

  /** Revoca la sesión del refresh; devuelve el usuario si existía. */
  async cerrar(refreshToken: string | undefined): Promise<string | null> {
    if (!refreshToken) return null;
    const sesion = await this.prisma.sesion.findUnique({
      where: { refreshHash: sha256(refreshToken) },
    });
    if (!sesion) return null;
    await this.prisma.sesion.update({
      where: { id: sesion.id },
      data: { revocadaAt: this.reloj.ahora() },
    });
    return sesion.usuarioId;
  }

  /** Dentro de una transacción, pasarla como `tx` (T068). */
  async revocarTodas(
    usuarioId: string,
    tx: Pick<Prisma.TransactionClient, 'sesion'> = this.prisma,
  ): Promise<void> {
    await tx.sesion.updateMany({
      where: { usuarioId, revocadaAt: null },
      data: { revocadaAt: this.reloj.ahora() },
    });
  }

  private async revocarFamilia(familia: string): Promise<void> {
    await this.prisma.sesion.updateMany({
      where: { familia, revocadaAt: null },
      data: { revocadaAt: this.reloj.ahora() },
    });
  }

  /** Desafío de 2FA: vale 5 minutos según el RelojPort. */
  firmarDesafio(usuarioId: string, tokenPresupuesto?: string): Promise<string> {
    const payload: PayloadDesafio = {
      tipo: 'desafio',
      sub: usuarioId,
      vence: this.reloj.ahora().getTime() + 5 * 60_000,
      ...(tokenPresupuesto ? { pres: tokenPresupuesto } : {}),
    };
    return this.jwt.signAsync(payload, { expiresIn: '1d' });
  }

  async leerDesafio(desafio: string): Promise<PayloadDesafio> {
    try {
      const p = await this.jwt.verifyAsync<PayloadDesafio>(desafio);
      if (p.tipo === 'desafio' && p.vence > this.reloj.ahora().getTime())
        return p;
    } catch {
      // cae al error de abajo
    }
    throw new ErrorNegocio('CODIGO_INVALIDO');
  }

  firmarSoporte(
    payload: Omit<PayloadSoporte, 'tipo'>,
    segundos: number,
  ): Promise<string> {
    return this.jwt.signAsync(
      { tipo: 'soporte', ...payload } satisfies PayloadSoporte,
      {
        expiresIn: Math.max(1, Math.floor(segundos)),
      },
    );
  }
}
