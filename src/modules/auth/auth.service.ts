import type { DatosFiscales } from '../../common/validacion/documento.js';
import { Inject, Injectable } from '@nestjs/common';
import type { ContextoPeticion } from '../../common/contexto.js';
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import {
  ALMACENAMIENTO,
  type AlmacenamientoPort,
  CLIENTES,
  type ClientesPort,
  FOTOS_EXTERNAS,
  type FotosExternasPort,
  PRESUPUESTO_ACEPTADO,
  type PresupuestoAceptadoPort,
  type PresupuestoResuelto,
  VERIFICADOR_GOOGLE,
  type VerificadorGooglePort,
} from '../../common/puertos.js';
import type { Prisma, Usuario } from '../../generated/prisma/client.js';
import { claveSeudonimo, seudonimo } from './hash.js';
import { ConfigService } from '@nestjs/config';
import { tipar } from '../../config/configuracion.module.js';
import { PrismaService } from '../../infraestructura/prisma.service.js';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import { hashContrasena, verificarContrasena } from './contrasenas.js';
import { DosfaService } from './dosfa.service.js';
import { IntentosService } from './intentos.service.js';
import { DOSFA_OBLIGATORIO, PERFILES_GOOGLE } from './politicas.js';
import { type SesionEmitida, TokensService } from './tokens.service.js';

let hashFicticio: Promise<string> | undefined;
/** Hash de relleno: sin cuenta igual se verifica un hash, para no revelar qué emails existen. */
const ficticio = () =>
  (hashFicticio ??= hashContrasena('relleno-para-tiempo-constante'));

export type ResultadoIngreso = SesionEmitida & { creada?: boolean };

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokensService,
    private readonly intentos: IntentosService,
    private readonly dosfa: DosfaService,
    private readonly auditoria: AuditoriaService,
    @Inject(VERIFICADOR_GOOGLE) private readonly google: VerificadorGooglePort,
    @Inject(PRESUPUESTO_ACEPTADO)
    private readonly presupuestos: PresupuestoAceptadoPort,
    @Inject(CLIENTES) private readonly clientes: ClientesPort,
    @Inject(FOTOS_EXTERNAS) private readonly fotos: FotosExternasPort,
    @Inject(ALMACENAMIENTO) private readonly almacenamiento: AlmacenamientoPort,
    config: ConfigService,
  ) {
    const c = tipar(config);
    this.claveEmail = claveSeudonimo(
      c.get('CIFRADO_CLAVE', { infer: true }) ??
        c.get('JWT_ACCESS_SECRET', { infer: true }),
    );
  }

  /** T056: clave del HMAC de emails en la auditoría. */
  private readonly claveEmail: Buffer;

  /** RF-3: login con email y contraseña. */
  async login(
    datos: { email: string; password: string; tokenPresupuesto?: string },
    contexto: ContextoPeticion,
  ): Promise<SesionEmitida> {
    const email = datos.email.toLowerCase();
    const bloqueadaHasta = await this.intentos.bloqueadoHasta(email);
    if (bloqueadaHasta) {
      throw new ErrorNegocio(
        'CUENTA_BLOQUEADA',
        'Demasiados intentos. Probá de nuevo más tarde.',
        {
          bloqueadaHasta: bloqueadaHasta.toISOString(),
        },
      );
    }

    const usuario = await this.prisma.usuario.findUnique({ where: { email } });
    const valida = await verificarContrasena(
      usuario?.passwordHash ?? (await ficticio()),
      datos.password,
    );
    if (!usuario?.passwordHash || !valida) {
      await this.intentos.registrarFallo(email);
      await this.auditoria.registrar({
        accion: 'LOGIN_FALLIDO',
        usuarioId: usuario?.id,
        contexto,
        // T050/T056: HMAC para correlacionar intentos; el email no queda a la
        // vista ni se puede confirmar probando candidatos (Constitución II).
        detalle: { emailHash: seudonimo(this.claveEmail, email) },
      });
      throw new ErrorNegocio('CREDENCIALES_INVALIDAS');
    }
    // Se limpia recién con el ingreso completo: si falta el 2FA, sus fallos
    // siguen sumando al mismo bloqueo (T043); DosfaService limpia al verificar.
    const sesion = await this.continuarIngreso(
      usuario,
      contexto,
      datos.tokenPresupuesto,
    );
    await this.intentos.limpiar(email);
    return sesion;
  }

  /** CA-3.5: login con Google para clientes y contactos. */
  async conGoogle(
    datos: { idToken: string; tokenPresupuesto?: string },
    contexto: ContextoPeticion,
  ): Promise<ResultadoIngreso> {
    const perfil = await this.google.verificar(datos.idToken).catch(() => null);
    if (!perfil?.emailVerificado)
      throw new ErrorNegocio('CREDENCIALES_INVALIDAS');

    const existente =
      (await this.prisma.usuario.findUnique({
        where: { googleSub: perfil.sub },
      })) ??
      (await this.prisma.usuario.findUnique({
        where: { email: perfil.email.toLowerCase() },
      }));

    if (existente) {
      if (!PERFILES_GOOGLE.includes(existente.perfil))
        throw new ErrorNegocio('SIN_PERMISO');
      if (existente.googleSub && existente.googleSub !== perfil.sub) {
        throw new ErrorNegocio('CREDENCIALES_INVALIDAS');
      }
      let usuario = existente;
      if (!existente.googleSub) {
        usuario = await this.prisma.usuario.update({
          where: { id: existente.id },
          data: { googleSub: perfil.sub },
        });
        // Plan §9: la vinculación por email verificado queda en la auditoría.
        await this.auditoria.registrar({
          accion: 'GOOGLE_VINCULADO',
          usuarioId: usuario.id,
          contexto,
          detalle: { origen: 'LOGIN' },
        });
      }
      return this.continuarIngreso(usuario, contexto, datos.tokenPresupuesto);
    }

    const presupuesto = datos.tokenPresupuesto
      ? await this.presupuestos.resolver(datos.tokenPresupuesto)
      : null;
    if (!presupuesto) throw new ErrorNegocio('CREDENCIALES_INVALIDAS');

    const usuario = await this.crearCliente(
      {
        email: perfil.email.toLowerCase(),
        nombre: perfil.nombre,
        apellido: perfil.apellido,
        googleSub: perfil.sub,
      },
      'GOOGLE',
      contexto,
    );
    const conFoto = perfil.foto
      ? await this.guardarFoto(usuario, perfil.foto)
      : usuario;
    await this.vincularPresupuesto(conFoto, presupuesto);
    return { ...(await this.sesion(conFoto, contexto)), creada: true };
  }

  /** CA-3.5 (T045): la foto de Google al almacenamiento propio; si falla, sigue sin foto. */
  private async guardarFoto(usuario: Usuario, url: string): Promise<Usuario> {
    const foto = await this.fotos.descargar(url);
    if (!foto) return usuario;
    try {
      const extension = foto.tipo.split('/')[1] ?? 'jpg';
      const { key } = await this.almacenamiento.guardar({
        nombre: `foto.${extension}`,
        tipo: foto.tipo,
        contenido: foto.contenido,
      });
      return await this.prisma.usuario.update({
        where: { id: usuario.id },
        data: { fotoKey: key },
      });
    } catch {
      return usuario;
    }
  }

  /**
   * Tras validar la primera credencial: cuenta habilitada, 2FA si corresponde,
   * presupuesto pendiente de vincular y emisión de la sesión.
   */
  async continuarIngreso(
    usuario: Usuario,
    contexto: ContextoPeticion,
    tokenPresupuesto?: string,
  ): Promise<SesionEmitida> {
    if (usuario.estado !== 'ACTIVA') {
      throw new ErrorNegocio(
        'CUENTA_INHABILITADA',
        'Tu cuenta está inhabilitada. Contactá al estudio.',
      );
    }
    if (DOSFA_OBLIGATORIO.includes(usuario.perfil) || usuario.dosfaMetodo) {
      const desafio = await this.tokens.firmarDesafio(
        usuario.id,
        tokenPresupuesto,
      );
      if (!usuario.dosfaMetodo) {
        throw new ErrorNegocio(
          'DOSFA_REQUERIDO',
          'Configurá el segundo factor para continuar',
          {
            desafio,
            configurar: true,
          },
        );
      }
      if (usuario.dosfaMetodo === 'EMAIL')
        await this.dosfa.enviarCodigo(usuario);
      throw new ErrorNegocio(
        'DOSFA_REQUERIDO',
        'Ingresá el código del segundo factor',
        {
          desafio,
          metodo: usuario.dosfaMetodo,
        },
      );
    }
    return this.completar(usuario, contexto, tokenPresupuesto);
  }

  /** Emite la sesión después de todos los factores. */
  async completar(
    usuario: Usuario,
    contexto: ContextoPeticion,
    tokenPresupuesto?: string,
  ) {
    if (tokenPresupuesto && usuario.perfil === 'CLIENTE') {
      const presupuesto = await this.presupuestos.resolver(tokenPresupuesto);
      if (presupuesto) await this.vincularPresupuesto(usuario, presupuesto);
    }
    return this.sesion(usuario, contexto);
  }

  async sesion(
    usuario: Usuario,
    contexto: ContextoPeticion,
  ): Promise<SesionEmitida> {
    const sesion = await this.tokens.emitir(usuario, contexto);
    await this.auditoria.registrar({
      accion: 'LOGIN',
      usuarioId: usuario.id,
      contexto,
    });
    return sesion;
  }

  async vincularPresupuesto(
    usuario: Usuario,
    presupuesto: PresupuestoResuelto,
    extra: { telefono?: string; datosFiscales?: DatosFiscales } = {},
  ): Promise<void> {
    await this.presupuestos.vincularCuenta(
      presupuesto.presupuestoId,
      usuario.id,
    );
    await this.clientes.crearOVincular({
      usuarioId: usuario.id,
      presupuestoId: presupuesto.presupuestoId,
      clienteId: presupuesto.clienteId,
      ...extra,
    });
  }

  async cerrarSesion(
    refreshToken: string | undefined,
    contexto: ContextoPeticion,
  ): Promise<void> {
    const usuarioId = await this.tokens.cerrar(refreshToken);
    if (usuarioId)
      await this.auditoria.registrar({ accion: 'LOGOUT', usuarioId, contexto });
  }

  /**
   * Alta de la cuenta del cliente (registro o Google, T052): el usuario y su
   * CLIENTE_ALTA (CA-10.1) en una transacción. Un email repetido, también en
   * altas simultáneas, da CUENTA_EXISTENTE (CA-2.2). La vinculación con el
   * presupuesto va después: si falla, el login con el token la completa.
   */
  async crearCliente(
    datos: Pick<
      Prisma.UsuarioCreateInput,
      | 'email'
      | 'nombre'
      | 'apellido'
      | 'telefono'
      | 'passwordHash'
      | 'googleSub'
    >,
    metodo: 'PASSWORD' | 'GOOGLE',
    contexto: ContextoPeticion,
  ): Promise<Usuario> {
    return this.prisma
      .$transaction(async (tx) => {
        const usuario = await tx.usuario.create({
          data: { ...datos, perfil: 'CLIENTE', estado: 'ACTIVA' },
        });
        await this.auditoria.registrar(
          {
            accion: 'CLIENTE_ALTA',
            usuarioId: usuario.id,
            contexto,
            entidad: 'usuario',
            entidadId: usuario.id,
            detalle: { metodo },
          },
          tx,
        );
        return usuario;
      })
      .catch((e: unknown) => {
        if ((e as { code?: string }).code === 'P2002')
          throw new ErrorNegocio('CUENTA_EXISTENTE');
        throw e;
      });
  }

  /** CA-3.6: vincular Google desde Mi perfil. */
  async vincularGoogle(
    usuarioId: string,
    idToken: string,
    contexto: ContextoPeticion,
  ): Promise<Usuario> {
    const usuario = await this.prisma.usuario.findUniqueOrThrow({
      where: { id: usuarioId },
    });
    if (!PERFILES_GOOGLE.includes(usuario.perfil))
      throw new ErrorNegocio('SIN_PERMISO');
    const perfil = await this.google.verificar(idToken).catch(() => null);
    if (!perfil?.emailVerificado)
      throw new ErrorNegocio('CREDENCIALES_INVALIDAS');
    const otro = await this.prisma.usuario.findUnique({
      where: { googleSub: perfil.sub },
    });
    if (otro && otro.id !== usuarioId)
      throw new ErrorNegocio(
        'CREDENCIALES_INVALIDAS',
        'Esa cuenta de Google ya está vinculada',
      );
    const actualizado = await this.prisma.usuario.update({
      where: { id: usuarioId },
      data: { googleSub: perfil.sub },
    });
    await this.auditoria.registrar({
      accion: 'GOOGLE_VINCULADO',
      usuarioId,
      contexto,
      detalle: { origen: 'PERFIL' },
    });
    return actualizado;
  }

  /** CA-3.6: no se puede quedar sin método de ingreso. */
  async desvincularGoogle(
    usuarioId: string,
    contexto: ContextoPeticion,
  ): Promise<void> {
    const usuario = await this.prisma.usuario.findUniqueOrThrow({
      where: { id: usuarioId },
    });
    if (!usuario.passwordHash) throw new ErrorNegocio('METODO_INGRESO_UNICO');
    await this.prisma.usuario.update({
      where: { id: usuarioId },
      data: { googleSub: null },
    });
    await this.auditoria.registrar({
      accion: 'GOOGLE_DESVINCULADO',
      usuarioId,
      contexto,
    });
  }
}
