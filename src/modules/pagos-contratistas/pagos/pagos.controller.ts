import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { Contexto, type ContextoPeticion } from '../../../common/contexto.js';
import { responderAlta } from '../../../common/idempotencia.js';
import {
  Binario,
  Devuelve,
  Errores,
} from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { archivoEnLinea } from '../../legajos/descarga.js';
import { Requiere } from '../../permisos/requiere.js';
import {
  type FiltroAPagar,
  filtroAPagar,
  type FiltroPagos,
  filtroPagos,
  type NuevoPago,
  nuevoPago,
  type PropuestaPago,
  propuestaPago,
} from '../esquemas.js';
import * as r from '../respuestas.js';
import { PagosContratistasService } from './pagos.service.js';

const id = new IdPipe();

@ApiTags('pagos-contratistas')
@Controller('pagos-contratistas')
export class PagosContratistasController {
  constructor(private readonly pagos: PagosContratistasService) {}

  @Get('a-pagar')
  @Requiere('pagos-contratistas', 'EDITAR')
  @Devuelve(r.aPagar)
  @Errores('VALIDACION', 'SIN_PERMISO')
  @ApiOperation({
    summary:
      'Tareas aprobadas a pagar por contratista, con la cuenta confirmada y los anticipos pendientes (CA-8.1)',
  })
  aPagar(
    @Query({ schema: filtroAPagar }) f: FiltroAPagar,
    @Actual() u: UsuarioActual,
  ) {
    return this.pagos.aPagar(u, f);
  }

  @Post('propuesta')
  @HttpCode(200)
  @Requiere('pagos-contratistas', 'EDITAR')
  @Devuelve(r.propuesta)
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'TRANSICION_INVALIDA',
    'TAREAS_DE_OTRO_CONTRATISTA',
  )
  @ApiOperation({
    summary:
      'Propone cuánto descontar de cada anticipo pendiente al pagar estas tareas (CA-9.2)',
  })
  propuesta(
    @Body({ schema: propuestaPago }) cuerpo: PropuestaPago,
    @Actual() u: UsuarioActual,
  ) {
    return this.pagos.propuesta(u, cuerpo);
  }

  @Post()
  @HttpCode(201)
  @Requiere('pagos-contratistas', 'EDITAR')
  @Devuelve(r.pago, [200, 201])
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'TRANSICION_INVALIDA',
    'TAREAS_DE_OTRO_CONTRATISTA',
    'DESCUENTO_INVALIDO',
    'COMPROBANTE_REQUERIDO',
    'COMPROBANTE_INVALIDO',
    'ID_EN_USO',
  )
  @ApiOperation({
    summary:
      'Registra el pago de tareas aprobadas enteras, menos los anticipos descontados; las pasa a Pagada (CA-8.2 a CA-8.5)',
  })
  async registrar(
    @Body({ schema: nuevoPago }) cuerpo: NuevoPago,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
    @Res({ passthrough: true }) res: Response,
  ) {
    return responderAlta(res, await this.pagos.registrar(u, cuerpo, contexto));
  }

  @Get()
  @Requiere('pagos-contratistas', 'LEER')
  @Devuelve(r.pagos)
  @Errores('VALIDACION', 'SIN_PERMISO')
  @ApiOperation({
    summary:
      'Pagos a contratistas; la Arquitecta los lee sin la cuenta de destino',
  })
  listar(
    @Query({ schema: filtroPagos }) f: FiltroPagos,
    @Actual() u: UsuarioActual,
  ) {
    return this.pagos.listar(u, f);
  }

  @Get(':id')
  @Requiere('pagos-contratistas', 'LEER')
  @Devuelve(r.pago)
  @Errores('NO_ENCONTRADO', 'SIN_PERMISO')
  @ApiOperation({ summary: 'Detalle de un pago a un contratista' })
  ver(@Param('id', id) pagoId: string, @Actual() u: UsuarioActual) {
    return this.pagos.ver(u, pagoId);
  }

  @Get(':id/comprobante')
  @Requiere('pagos-contratistas', 'LEER')
  @Binario('application/octet-stream')
  @Errores('NO_ENCONTRADO', 'SIN_PERMISO')
  @ApiOperation({
    summary:
      'Comprobante del pago: Administración, la Arquitecta y el contratista (CA-8.3)',
  })
  async comprobante(
    @Param('id', id) pagoId: string,
    @Actual() u: UsuarioActual,
  ) {
    return archivoEnLinea(await this.pagos.comprobante(u, pagoId));
  }
}
