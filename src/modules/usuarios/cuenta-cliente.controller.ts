import {
  Body,
  Controller,
  Get,
  Inject,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { Contexto, type ContextoPeticion } from '../../common/contexto.js';
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import {
  CLIENTES,
  type ClientesPort,
  PRESUPUESTO_ACEPTADO,
  type PresupuestoAceptadoPort,
} from '../../common/puertos.js';
import { tipar } from '../../config/configuracion.module.js';
import { PrismaService } from '../../infraestructura/prisma.service.js';
import { AuthService } from '../auth/auth.service.js';
import { hashContrasena } from '../auth/contrasenas.js';
import { contrasena } from '../auth/esquemas.js';
import { datosFiscales } from '../../common/validacion/documento.js';
import { responderSesion } from '../auth/respuesta-sesion.js';
import { Publico } from '../auth/sesion-actual.js';
import { Devuelve, Errores } from '../../common/openapi/documentar.js';
import { prellenado, sesion } from '../auth/respuestas.js';

const registro = z.object({
  tokenPresupuesto: z.string().min(1),
  nombre: z.string().trim().min(1).max(100),
  apellido: z.string().trim().min(1).max(100),
  email: z.email().max(254),
  telefono: z.string().trim().min(5).max(30),
  password: contrasena,
  // CA-2.3: opcionales (T046: DNI o CUIT validado); la ficha fiscal es de la spec 002.
  datosFiscales: datosFiscales.optional(),
});

const conToken = z.object({ token: z.string().min(1).max(500) });

/** RF-2: cuenta del cliente desde el link del presupuesto aceptado. */
@ApiTags('auth')
@Publico()
@Controller('auth')
export class CuentaClienteController {
  private readonly diasRefresh: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
    @Inject(PRESUPUESTO_ACEPTADO)
    private readonly presupuestos: PresupuestoAceptadoPort,
    @Inject(CLIENTES) private readonly clientes: ClientesPort,
    config: ConfigService,
  ) {
    this.diasRefresh = tipar(config).get('JWT_REFRESH_TTL_DIAS', {
      infer: true,
    });
  }

  @Get('registro-cliente/prellenado')
  @Devuelve(prellenado)
  @Errores('TOKEN_INVALIDO')
  @ApiOperation({
    summary:
      'Datos de la ficha del presupuesto para que el cliente los confirme o corrija (002/CA-1.4)',
  })
  // Ruta pública: cuenta en el límite `acceso` de la 001 (RUTAS_ACCESO en
  // limite.module.ts cubre todo `auth/registro-cliente*`).
  async prellenado(@Query({ schema: conToken }) q: z.infer<typeof conToken>) {
    const presupuesto = await this.presupuestos.resolver(q.token);
    if (!presupuesto) throw new ErrorNegocio('TOKEN_INVALIDO');
    const vacio = { datosFiscales: {} };
    if (!presupuesto.clienteId) return vacio;
    // Una ficha que ya tiene cuenta no se muestra a quien tenga el link (H12).
    const ficha = await this.prisma.cliente.findUnique({
      where: { id: presupuesto.clienteId },
      select: { usuarioId: true },
    });
    if (ficha?.usuarioId) return vacio;
    return this.clientes.prellenado(presupuesto.clienteId);
  }

  @Post('registro-cliente')
  @Devuelve(sesion)
  @Errores('TOKEN_INVALIDO', 'CUENTA_EXISTENTE', 'CLIENTE_DUPLICADO')
  @ApiOperation({
    summary:
      'Crea la cuenta del cliente vinculada al presupuesto y abre la sesión (CA-2.1)',
  })
  async registrar(
    @Body({ schema: registro }) datos: z.infer<typeof registro>,
    @Contexto() contexto: ContextoPeticion,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const presupuesto = await this.presupuestos.resolver(
      datos.tokenPresupuesto,
    );
    if (!presupuesto) throw new ErrorNegocio('TOKEN_INVALIDO');

    const email = datos.email.toLowerCase();
    // CA-2.2: con cuenta existente se inicia sesión con el mismo token.
    if (await this.prisma.usuario.findUnique({ where: { email } }))
      throw new ErrorNegocio('CUENTA_EXISTENTE');

    const usuario = await this.auth.crearCliente(
      {
        email,
        nombre: datos.nombre,
        apellido: datos.apellido,
        telefono: datos.telefono,
        passwordHash: await hashContrasena(datos.password),
      },
      'PASSWORD',
      contexto,
    );
    await this.auth.vincularPresupuesto(usuario, presupuesto, {
      telefono: datos.telefono,
      datosFiscales: datos.datosFiscales,
    });
    return responderSesion(
      req,
      res,
      await this.auth.sesion(usuario, contexto),
      this.diasRefresh,
    );
  }
}
