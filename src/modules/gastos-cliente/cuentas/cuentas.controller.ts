import {
  Body,
  Controller,
  Get,
  HttpCode,
  Injectable,
  Param,
  type PipeTransform,
  Put,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { Contexto, type ContextoPeticion } from '../../../common/contexto.js';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import {
  type ConfiguracionCuenta,
  configuracionCuenta,
  moneda,
  type MonedaCuenta,
} from '../esquemas.js';
import * as r from '../respuestas.js';
import { CuentasService } from './cuentas.service.js';

const id = new IdPipe();

/** Moneda de la ruta: ARS o USD; otra es 400 VALIDACION. */
@Injectable()
class MonedaPipe implements PipeTransform<string, MonedaCuenta> {
  transform(valor: string): MonedaCuenta {
    const m = moneda.safeParse(valor);
    if (!m.success) throw new ErrorNegocio('VALIDACION', 'moneda: ARS o USD');
    return m.data;
  }
}

@ApiTags('gastos-cliente')
@Controller()
export class CuentasClienteController {
  constructor(private readonly cuentas: CuentasService) {}

  @Put('obras/:obraId/cuenta-cliente/:moneda')
  @HttpCode(200)
  @Requiere('gastos-cliente', 'EDITAR')
  @Devuelve(r.cuenta, [200, 201])
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'TRANSICION_INVALIDA',
    'CUENTA_MODIFICADA',
    'SALDO_NO_CERO',
  )
  @ApiOperation({
    summary:
      'La Arquitecta configura la cuenta del cliente de la obra en una moneda: modalidad, umbral y mínimo (201 al crearla; 200 al actualizarla con la versión). Cambiar la modalidad exige saldo cero (CA-1.1, CA-1.2)',
  })
  async configurar(
    @Param('obraId', id) obraId: string,
    @Param('moneda', new MonedaPipe()) m: MonedaCuenta,
    @Body({ schema: configuracionCuenta }) cuerpo: ConfiguracionCuenta,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { creada, cuenta } = await this.cuentas.configurar(
      u,
      obraId,
      m,
      cuerpo,
      contexto,
    );
    if (creada) res.status(201);
    return cuenta;
  }

  @Get('obras/:obraId/cuenta-cliente')
  @Requiere('gastos-cliente', 'LEER')
  @Devuelve(r.vistaCuenta)
  @Errores('NO_ENCONTRADO', 'SIN_PERMISO')
  @ApiOperation({
    summary:
      'Cuentas del cliente de la obra por moneda, con saldo, solicitudes, gastos, movimientos, historial y acciones permitidas (CA-4.1)',
  })
  vista(@Param('obraId', id) obraId: string, @Actual() u: UsuarioActual) {
    return this.cuentas.vista(u, obraId);
  }

  @Get('gastos-cliente/cuentas')
  @Requiere('gastos-cliente', 'LEER')
  @Devuelve(r.cuentasEstudio)
  @Errores('SIN_PERMISO')
  @ApiOperation({
    summary:
      'Cuentas del cliente de todas las obras con su saldo, para la Arquitecta y Administración (plan §6.1)',
  })
  lista(@Actual() u: UsuarioActual) {
    return this.cuentas.lista(u);
  }
}
