import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { generateSecret, generateURI, verifySync } from 'otplib';
import type { ContextoPeticion } from '../../common/contexto.js';
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import {
  NOTIFICADOR,
  type NotificadorPort,
  RELOJ,
  type RelojPort,
} from '../../common/puertos.js';
import { tipar } from '../../config/configuracion.module.js';
import type { Usuario } from '../../generated/prisma/client.js';
import type { MetodoDosFa } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../infraestructura/prisma.service.js';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import { IntentosService } from './intentos.service.js';
import { DOSFA_OBLIGATORIO } from './politicas.js';
import { Cifrador } from './cifrado.js';
import { codigoNumerico, sha256 } from './hash.js';
import { TokensService } from './tokens.service.js';

const VIGENCIA_CODIGO_MS = 5 * 60_000;

/** RF-4: segundo factor por app autenticadora (TOTP) o por código enviado por email. */
@Injectable()
export class DosfaService {
  private readonly cifrador: Cifrador;

  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokensService,
    private readonly auditoria: AuditoriaService,
    private readonly intentos: IntentosService,
    @Inject(NOTIFICADOR) private readonly notificador: NotificadorPort,
    @Inject(RELOJ) private readonly reloj: RelojPort,
    config: ConfigService,
  ) {
    const c = tipar(config);
    this.cifrador = new Cifrador(
      c.get('CIFRADO_CLAVE', { infer: true }) ??
        c.get('JWT_ACCESS_SECRET', { infer: true }),
    );
  }

  async enviarCodigo(usuario: Pick<Usuario, 'id' | 'email'>): Promise<void> {
    const codigo = codigoNumerico();
    await this.prisma.codigoVerificacion.create({
      data: {
        usuarioId: usuario.id,
        tipo: 'DOSFA_EMAIL',
        hash: sha256(`${usuario.id}:${codigo}`),
        expiraAt: new Date(this.reloj.ahora().getTime() + VIGENCIA_CODIGO_MS),
      },
    });
    await this.notificador.enviar({
      tipo: 'CODIGO_DOSFA',
      para: usuario.email,
      datos: { codigo },
    });
  }

  /** Primer ingreso: elige el método. TOTP devuelve el secreto para la app; EMAIL envía el código. */
  async configurar(desafio: string, metodo: MetodoDosFa) {
    const usuario = await this.usuarioDelDesafio(desafio);
    if (usuario.dosfaMetodo)
      throw new ErrorNegocio(
        'TRANSICION_INVALIDA',
        'El 2FA ya está configurado',
      );
    return this.prepararMetodo(usuario, metodo);
  }

  /**
   * Verifica el código del desafío y configura el método si era el primer ingreso.
   * Devuelve el usuario y el token de presupuesto del desafío para completar el ingreso.
   */
  async verificar(desafio: string, codigo: string, contexto: ContextoPeticion) {
    const payload = await this.tokens.leerDesafio(desafio);
    const usuario = await this.usuarioDelDesafio(desafio);
    // T043: desafío agotado o cuenta bloqueada por intentos → ni se mira el código.
    if (await this.intentos.desafioAgotado(desafio))
      throw new ErrorNegocio('CODIGO_INVALIDO');
    const bloqueadaHasta = await this.intentos.bloqueadoHasta(usuario.email);
    if (bloqueadaHasta) {
      throw new ErrorNegocio(
        'CUENTA_BLOQUEADA',
        'Demasiados intentos. Probá de nuevo más tarde.',
        { bloqueadaHasta: bloqueadaHasta.toISOString() },
      );
    }
    const metodo = await this.comprobarCodigo(usuario, codigo);
    if (!metodo) {
      await this.intentos.registrarFalloDeCodigo(desafio, usuario.email);
      await this.auditarFallido(usuario.id, 'INGRESO', contexto);
      throw new ErrorNegocio('CODIGO_INVALIDO');
    }
    await this.intentos.limpiar(usuario.email);
    const actualizado = usuario.dosfaMetodo
      ? usuario
      : await this.activar(usuario, metodo, contexto);
    return { usuario: actualizado, tokenPresupuesto: payload.pres };
  }

  /** CA-4.2: activar desde Mi perfil. TOTP se confirma enviando el código de la app. */
  async activarDesdePerfil(
    usuarioId: string,
    metodo: MetodoDosFa,
    codigo: string | undefined,
    contexto: ContextoPeticion,
  ) {
    const usuario = await this.prisma.usuario.findUniqueOrThrow({
      where: { id: usuarioId },
    });
    if (metodo === 'EMAIL') {
      await this.activar(usuario, 'EMAIL', contexto);
      return { metodo: 'EMAIL', activo: true };
    }
    if (!codigo) return this.prepararMetodo(usuario, 'TOTP');
    if (
      (await this.comprobarCodigo(
        { ...usuario, dosfaMetodo: null },
        codigo,
      )) !== 'TOTP'
    ) {
      await this.auditarFallido(usuario.id, 'PERFIL', contexto);
      throw new ErrorNegocio('CODIGO_INVALIDO');
    }
    await this.activar(usuario, 'TOTP', contexto);
    return { metodo: 'TOTP', activo: true };
  }

  /** CA-10.1: código 2FA fallido (no se guarda el código). */
  private async auditarFallido(
    usuarioId: string,
    etapa: 'INGRESO' | 'PERFIL',
    contexto: ContextoPeticion,
  ): Promise<void> {
    await this.auditoria.registrar({
      accion: 'DOSFA_FALLIDO',
      usuarioId,
      contexto,
      detalle: { etapa },
    });
  }

  async desactivar(
    usuarioId: string,
    contexto: ContextoPeticion,
  ): Promise<void> {
    const usuario = await this.prisma.usuario.findUniqueOrThrow({
      where: { id: usuarioId },
    });
    if (DOSFA_OBLIGATORIO.includes(usuario.perfil)) {
      throw new ErrorNegocio(
        'SIN_PERMISO',
        'El 2FA es obligatorio para tu perfil',
      );
    }
    await this.prisma.usuario.update({
      where: { id: usuarioId },
      data: { dosfaMetodo: null, totpSecret: null },
    });
    await this.auditoria.registrar({
      accion: 'DOSFA_DESACTIVADO',
      usuarioId,
      contexto,
    });
  }

  /** CA-4.3: reseteo por Sis, auditado y avisado al usuario. */
  async resetear(
    usuario: Usuario,
    porId: string,
    contexto: ContextoPeticion,
  ): Promise<Usuario> {
    const actualizado = await this.prisma.$transaction(async (tx) => {
      const u = await tx.usuario.update({
        where: { id: usuario.id },
        data: { dosfaMetodo: null, totpSecret: null },
      });
      await this.auditoria.registrar(
        {
          accion: 'DOSFA_RESETEADO',
          usuarioId: porId,
          contexto,
          entidad: 'usuario',
          entidadId: usuario.id,
        },
        tx,
      );
      return u;
    });
    await this.notificador.enviar({
      tipo: 'DOSFA_RESETEADO',
      para: usuario.email,
      datos: { nombre: usuario.nombre },
    });
    return actualizado;
  }

  private async prepararMetodo(usuario: Usuario, metodo: MetodoDosFa) {
    if (metodo === 'EMAIL') {
      await this.enviarCodigo(usuario);
      return { metodo: 'EMAIL', enviado: true };
    }
    const secreto = generateSecret();
    await this.prisma.usuario.update({
      where: { id: usuario.id },
      data: { totpSecret: this.cifrador.cifrar(secreto) },
    });
    return {
      metodo: 'TOTP',
      secreto,
      otpauthUrl: generateURI({
        issuer: 'Innovarq',
        label: usuario.email,
        secret: secreto,
      }),
    };
  }

  private async activar(
    usuario: Usuario,
    metodo: MetodoDosFa,
    contexto: ContextoPeticion,
  ): Promise<Usuario> {
    const u = await this.prisma.usuario.update({
      where: { id: usuario.id },
      data: {
        dosfaMetodo: metodo,
        ...(metodo === 'EMAIL' ? { totpSecret: null } : {}),
      },
    });
    await this.auditoria.registrar({
      accion: 'DOSFA_CONFIGURADO',
      usuarioId: usuario.id,
      contexto,
      entidad: 'usuario',
      entidadId: usuario.id,
      detalle: { metodo },
    });
    return u;
  }

  /** Devuelve el método con el que el código es válido, o null. */
  private async comprobarCodigo(
    usuario: Usuario,
    codigo: string,
  ): Promise<MetodoDosFa | null> {
    const porEmail =
      usuario.dosfaMetodo === 'EMAIL' || usuario.dosfaMetodo === null;
    if (porEmail) {
      const usado = await this.prisma.codigoVerificacion.updateMany({
        where: {
          usuarioId: usuario.id,
          tipo: 'DOSFA_EMAIL',
          hash: sha256(`${usuario.id}:${codigo}`),
          usadoAt: null,
          expiraAt: { gt: this.reloj.ahora() },
        },
        data: { usadoAt: this.reloj.ahora() },
      });
      if (usado.count > 0) return 'EMAIL';
    }
    const porTotp =
      usuario.dosfaMetodo === 'TOTP' || usuario.dosfaMetodo === null;
    if (porTotp && usuario.totpSecret) {
      const secreto = this.cifrador.descifrar(usuario.totpSecret);
      if (
        verifySync({ secret: secreto, token: codigo, epochTolerance: 30 }).valid
      )
        return 'TOTP';
    }
    return null;
  }

  private async usuarioDelDesafio(desafio: string): Promise<Usuario> {
    const { sub } = await this.tokens.leerDesafio(desafio);
    const usuario = await this.prisma.usuario.findUnique({
      where: { id: sub },
    });
    if (!usuario || usuario.estado !== 'ACTIVA')
      throw new ErrorNegocio('CODIGO_INVALIDO');
    return usuario;
  }
}
