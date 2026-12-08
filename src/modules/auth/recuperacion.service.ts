import type { ContextoPeticion } from '../../common/contexto.js';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import { Inject, Injectable } from '@nestjs/common';
import {
  ErrorNegocio,
  siOtraArquitectaActiva,
} from '../../common/errores/error-negocio.js';
import {
  NOTIFICADOR,
  type NotificadorPort,
  RELOJ,
  type RelojPort,
} from '../../common/puertos.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { TipoCodigo } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../infraestructura/prisma.service.js';
import { hashContrasena } from './contrasenas.js';
import { sha256, tokenAleatorio } from './hash.js';
import { TokensService } from './tokens.service.js';

const HORA = 3_600_000;
export const VIGENCIA_ACTIVACION_MS = 72 * HORA; // CA-1.1
const VIGENCIA_RECUPERACION_MS = 1 * HORA; // CA-5.2

/** Links de un solo uso: activación de invitaciones (RF-1) y recuperación de contraseña (RF-5). */
@Injectable()
export class RecuperacionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokensService,
    @Inject(NOTIFICADOR) private readonly notificador: NotificadorPort,
    @Inject(RELOJ) private readonly reloj: RelojPort,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** Crea el token de activación dentro de la transacción del alta; devuelve el token en claro. */
  async crearActivacion(
    usuarioId: string,
    tx: Prisma.TransactionClient,
  ): Promise<string> {
    return this.crearCodigo(
      usuarioId,
      'ACTIVACION',
      VIGENCIA_ACTIVACION_MS,
      tx,
    );
  }

  async activar(token: string, password: string): Promise<void> {
    const codigo = await this.consumir(token, 'ACTIVACION');
    const passwordHash = await hashContrasena(password);
    const actualizado = await this.prisma.usuario
      .updateMany({
        where: { id: codigo.usuarioId, estado: 'INVITADA' },
        data: { passwordHash, estado: 'ACTIVA' },
      })
      .catch(siOtraArquitectaActiva);
    if (actualizado.count === 0) throw new ErrorNegocio('TOKEN_INVALIDO');
  }

  /** CA-5.1: la respuesta no depende de que la cuenta exista. */
  async recuperar(email: string): Promise<void> {
    const usuario = await this.prisma.usuario.findUnique({
      where: { email: email.toLowerCase() },
    });
    if (!usuario || usuario.estado !== 'ACTIVA') return;
    const token = await this.crearCodigo(
      usuario.id,
      'RECUPERACION',
      VIGENCIA_RECUPERACION_MS,
      this.prisma,
    );
    await this.notificador.enviar({
      tipo: 'RECUPERACION',
      para: usuario.email,
      datos: { token, nombre: usuario.nombre },
    });
  }

  /** CA-5.2: un solo uso, 1 hora, y cierra las demás sesiones. */
  async restablecer(
    token: string,
    password: string,
    contexto: ContextoPeticion,
  ): Promise<void> {
    const codigo = await this.consumir(token, 'RECUPERACION');
    // El hash es lento: se calcula fuera de la transacción.
    const passwordHash = await hashContrasena(password);
    // T070 · N30: contraseña, sesiones y auditoría en una sola operación; si
    // algo falla, la contraseña no cambia y hay que pedir otro link.
    await this.prisma.$transaction(async (tx) => {
      await tx.usuario.update({
        where: { id: codigo.usuarioId },
        data: { passwordHash },
      });
      await this.tokens.revocarTodas(codigo.usuarioId, tx);
      await this.auditoria.registrar(
        {
          accion: 'CONTRASENA_RESTABLECIDA',
          usuarioId: codigo.usuarioId,
          contexto,
        },
        tx,
      );
    });
  }

  private async crearCodigo(
    usuarioId: string,
    tipo: TipoCodigo,
    vigenciaMs: number,
    tx: Pick<Prisma.TransactionClient, 'codigoVerificacion'>,
  ): Promise<string> {
    const token = tokenAleatorio();
    await tx.codigoVerificacion.create({
      data: {
        usuarioId,
        tipo,
        hash: sha256(token),
        expiraAt: new Date(this.reloj.ahora().getTime() + vigenciaMs),
      },
    });
    return token;
  }

  private async consumir(token: string, tipo: TipoCodigo) {
    const ahora = this.reloj.ahora();
    const codigo = await this.prisma.codigoVerificacion.findUnique({
      where: { hash: sha256(token) },
    });
    if (
      !codigo ||
      codigo.tipo !== tipo ||
      codigo.usadoAt ||
      codigo.expiraAt <= ahora
    ) {
      throw new ErrorNegocio('TOKEN_INVALIDO');
    }
    const usado = await this.prisma.codigoVerificacion.updateMany({
      where: { id: codigo.id, usadoAt: null },
      data: { usadoAt: ahora },
    });
    if (usado.count === 0) throw new ErrorNegocio('TOKEN_INVALIDO');
    return codigo;
  }
}
