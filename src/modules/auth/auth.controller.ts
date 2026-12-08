import { Body, Controller, HttpCode, Post, Req, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import type { z } from 'zod';
import { Contexto, type ContextoPeticion } from '../../common/contexto.js';
import { tipar } from '../../config/configuracion.module.js';
import { AuthService } from './auth.service.js';
import { DosfaService } from './dosfa.service.js';
import * as esquemas from './esquemas.js';
import { RecuperacionService } from './recuperacion.service.js';
import {
  borrarCookie,
  leerRefresh,
  responderSesion,
} from './respuesta-sesion.js';
import { Publico } from './sesion-actual.js';
import { TokensService } from './tokens.service.js';
import { Devuelve, Errores } from '../../common/openapi/documentar.js';
import * as respuestas from './respuestas.js';

@ApiTags('auth')
@Publico()
@Controller('auth')
export class AuthController {
  private readonly diasRefresh: number;

  constructor(
    private readonly auth: AuthService,
    private readonly tokens: TokensService,
    private readonly dosfa: DosfaService,
    private readonly recuperacion: RecuperacionService,
    config: ConfigService,
  ) {
    this.diasRefresh = tipar(config).get('JWT_REFRESH_TTL_DIAS', {
      infer: true,
    });
  }

  @Post('login')
  @HttpCode(200)
  @Devuelve(respuestas.sesion)
  @Errores(
    'CREDENCIALES_INVALIDAS',
    'DOSFA_REQUERIDO',
    'CUENTA_BLOQUEADA',
    'CUENTA_INHABILITADA',
    'CLIENTE_DUPLICADO',
  )
  @ApiOperation({ summary: 'Login con email y contraseña (RF-3)' })
  async login(
    @Body({ schema: esquemas.login }) datos: z.infer<typeof esquemas.login>,
    @Contexto() contexto: ContextoPeticion,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return responderSesion(
      req,
      res,
      await this.auth.login(datos, contexto),
      this.diasRefresh,
    );
  }

  @Post('google')
  @HttpCode(200)
  @Devuelve(respuestas.sesion, [201])
  @Errores(
    'CREDENCIALES_INVALIDAS',
    'DOSFA_REQUERIDO',
    'CUENTA_INHABILITADA',
    'CUENTA_EXISTENTE',
    'SIN_PERMISO',
    'CLIENTE_DUPLICADO',
  )
  @ApiOperation({
    summary: 'Login con Google para clientes y contactos (CA-3.5)',
  })
  async google(
    @Body({ schema: esquemas.google }) datos: z.infer<typeof esquemas.google>,
    @Contexto() contexto: ContextoPeticion,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { creada, ...sesion } = await this.auth.conGoogle(datos, contexto);
    if (creada) res.status(201);
    return responderSesion(req, res, sesion, this.diasRefresh);
  }

  @Post('refresh')
  @HttpCode(200)
  @Devuelve(respuestas.sesion)
  @Errores('NO_AUTENTICADO')
  @ApiOperation({
    summary: 'Renueva la sesión rotando el refresh token (CA-3.4)',
  })
  async refresh(
    @Body({ schema: esquemas.refresh })
    cuerpo: z.infer<typeof esquemas.refresh>,
    @Contexto() contexto: ContextoPeticion,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const sesion = await this.tokens.refrescar(
      leerRefresh(req, cuerpo),
      contexto,
    );
    return responderSesion(req, res, sesion, this.diasRefresh);
  }

  @Post('logout')
  @HttpCode(204)
  @ApiOperation({ summary: 'Cierra la sesión del refresh token' })
  async logout(
    @Body({ schema: esquemas.refresh })
    cuerpo: z.infer<typeof esquemas.refresh>,
    @Contexto() contexto: ContextoPeticion,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.auth.cerrarSesion(leerRefresh(req, cuerpo), contexto);
    borrarCookie(res);
  }

  @Post('2fa/configurar')
  @HttpCode(200)
  @Devuelve(respuestas.configuracionDosfa)
  @Errores('CODIGO_INVALIDO', 'TRANSICION_INVALIDA')
  @ApiOperation({ summary: 'Primer ingreso: elige el método de 2FA (CA-4.1)' })
  configurar(
    @Body({ schema: esquemas.configurarDosfa })
    datos: z.infer<typeof esquemas.configurarDosfa>,
  ) {
    return this.dosfa.configurar(datos.desafio, datos.metodo);
  }

  @Post('2fa/verificar')
  @HttpCode(200)
  @Devuelve(respuestas.sesion)
  @Errores('CODIGO_INVALIDO', 'CLIENTE_DUPLICADO')
  @ApiOperation({
    summary: 'Verifica el código del segundo factor y emite la sesión',
  })
  async verificar(
    @Body({ schema: esquemas.verificarDosfa })
    datos: z.infer<typeof esquemas.verificarDosfa>,
    @Contexto() contexto: ContextoPeticion,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { usuario, tokenPresupuesto } = await this.dosfa.verificar(
      datos.desafio,
      datos.codigo,
      contexto,
    );
    const sesion = await this.auth.completar(
      usuario,
      contexto,
      tokenPresupuesto,
    );
    return responderSesion(req, res, sesion, this.diasRefresh);
  }

  @Post('activar')
  @HttpCode(204)
  @Errores('TOKEN_INVALIDO')
  @ApiOperation({
    summary: 'Activa una invitación eligiendo la contraseña (CA-1.1)',
  })
  async activar(
    @Body({ schema: esquemas.activar }) datos: z.infer<typeof esquemas.activar>,
  ): Promise<void> {
    await this.recuperacion.activar(datos.token, datos.password);
  }

  @Post('recuperar')
  @HttpCode(202)
  @ApiOperation({
    summary:
      'Pide el link de recuperación; responde igual exista o no la cuenta (CA-5.1)',
  })
  async recuperar(
    @Body({ schema: esquemas.recuperar })
    datos: z.infer<typeof esquemas.recuperar>,
  ): Promise<void> {
    await this.recuperacion.recuperar(datos.email);
  }

  @Post('restablecer')
  @HttpCode(204)
  @Errores('TOKEN_INVALIDO')
  @ApiOperation({
    summary:
      'Elige una contraseña nueva con el link y cierra las demás sesiones (CA-5.2)',
  })
  async restablecer(
    @Body({ schema: esquemas.restablecer })
    datos: z.infer<typeof esquemas.restablecer>,
    @Contexto() contexto: ContextoPeticion,
  ): Promise<void> {
    await this.recuperacion.restablecer(datos.token, datos.password, contexto);
  }
}
