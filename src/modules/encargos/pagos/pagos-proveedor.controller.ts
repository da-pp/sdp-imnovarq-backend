import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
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
  type AnulacionPago,
  anulacionPago,
  type NuevoPagoProveedor,
  nuevoPagoProveedor,
} from '../esquemas.js';
import * as r from '../respuestas.js';
import { PagosProveedorEncargos } from './pagos.service.js';

const id = new IdPipe();

@ApiTags('encargos')
@Controller()
export class PagosProveedorEncargoController {
  constructor(private readonly pagos: PagosProveedorEncargos) {}

  @Post('encargos/:id/pagos-proveedor')
  @HttpCode(201)
  @Requiere('encargos-terceros', 'EDITAR')
  @Devuelve(r.pagoProveedorConResumen, [200, 201])
  @Errores(
    'NO_ENCONTRADO',
    'SIN_PERMISO',
    'VALIDACION',
    'ENCARGO_SIN_PROVEEDOR',
    'ARCHIVO_INVALIDO',
    'ID_EN_USO',
  )
  @ApiOperation({
    summary:
      'Administración registra un pago al proveedor con comprobante (encargo-pago-proveedor), moneda libre y fecha no futura, en cualquier estado de la obra; responde con lo cobrado y lo pagado por moneda (CA-5.1, H9)',
  })
  async registrar(
    @Param('id', id) encargoId: string,
    @Body({ schema: nuevoPagoProveedor }) cuerpo: NuevoPagoProveedor,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
    @Res({ passthrough: true }) res: Response,
  ) {
    return responderAlta(
      res,
      await this.pagos.registrar(u, encargoId, cuerpo, contexto),
    );
  }

  @Post('pagos-proveedor/:id/anular')
  @HttpCode(200)
  @Requiere('encargos-terceros', 'EDITAR')
  @Devuelve(r.pagoProveedor)
  @Errores(
    'NO_ENCONTRADO',
    'SIN_PERMISO',
    'VALIDACION',
    'PAGO_PROVEEDOR_MODIFICADO',
    'TRANSICION_INVALIDA',
  )
  @ApiOperation({
    summary:
      'Administración anula un pago al proveedor con motivo y versión: deja de sumar y no se borra (CA-5.1, H9)',
  })
  anular(
    @Param('id', id) pagoId: string,
    @Body({ schema: anulacionPago }) cuerpo: AnulacionPago,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.pagos.anular(u, pagoId, cuerpo, contexto);
  }

  @Get('pagos-proveedor/:id/comprobante')
  @Requiere('encargos-terceros', 'LEER')
  @Binario('application/octet-stream', 'Comprobante (imagen o PDF)')
  @Errores('NO_ENCONTRADO', 'SIN_PERMISO')
  @ApiOperation({
    summary:
      'Comprobante del pago al proveedor, solo para la Arquitecta y Administración con el alcance de la obra; el resto, 404 (plan §6.5)',
  })
  async comprobante(
    @Param('id', id) pagoId: string,
    @Actual() u: UsuarioActual,
  ) {
    return archivoEnLinea(await this.pagos.comprobante(u, pagoId));
  }
}
