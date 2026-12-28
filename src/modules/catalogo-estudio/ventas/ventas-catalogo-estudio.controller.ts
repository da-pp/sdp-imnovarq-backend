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
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import {
  type FiltroVentas,
  filtroVentas,
  type NuevoPagoManualVenta,
  nuevoPagoManualVenta,
  type NuevoPagoVenta,
  nuevoPagoVenta,
} from '../esquemas.js';
import * as r from '../respuestas.js';
import { PagosVentaService } from './pagos.service.js';
import { VentasService } from './ventas.service.js';

const id = new IdPipe();

@ApiTags('catalogo-estudio')
@Controller('catalogo-estudio/ventas')
export class VentasCatalogoEstudioController {
  constructor(
    private readonly ventas: VentasService,
    private readonly pagos: PagosVentaService,
  ) {}

  @Get()
  @Requiere('catalogo-estudio-ventas', 'LEER')
  @Devuelve(r.ventasEstudio)
  @Errores('VALIDACION', 'SIN_PERMISO')
  @ApiOperation({
    summary:
      'Ventas del catálogo con líneas, costo y margen, y el resumen exacto de las cobradas, para el contador; la Arquitecta y Administración (CA-4.3)',
  })
  listar(
    @Query({ schema: filtroVentas }) q: FiltroVentas,
    @Actual() u: UsuarioActual,
  ) {
    return this.ventas.listar(u, q);
  }

  @Get(':id')
  @Requiere('catalogo-estudio-ventas', 'LEER')
  @Devuelve(r.venta)
  @Errores('NO_ENCONTRADO', 'SIN_PERMISO')
  @ApiOperation({
    summary:
      'Venta del catálogo con sus pagos, con el alcance de la obra: el estudio con costo y margen, el cliente sin ellos (plan §6.7)',
  })
  detalle(@Param('id', id) ventaId: string, @Actual() u: UsuarioActual) {
    return this.ventas.detalle(u, ventaId);
  }

  @Post(':id/pagos')
  @HttpCode(201)
  @Requiere('comprobantes-recibos', 'EDITAR')
  @Devuelve(r.pagoConVenta, [200, 201])
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'PERMISO_INSUFICIENTE',
    'TRANSICION_INVALIDA',
    'PAGO_VENTA_EN_CURSO',
    'COMPROBANTE_INVALIDO',
    'ID_EN_USO',
  )
  @ApiOperation({
    summary:
      'El titular o un contacto Completo sube el comprobante de la transferencia por el total de la venta; queda Subido hasta que Administración lo revise (CA-4.2, H7)',
  })
  async pagar(
    @Param('id', id) ventaId: string,
    @Body({ schema: nuevoPagoVenta }) cuerpo: NuevoPagoVenta,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
    @Res({ passthrough: true }) res: Response,
  ) {
    return responderAlta(
      res,
      await this.pagos.pagar(u, ventaId, cuerpo, contexto),
    );
  }

  @Post(':id/pagos-manuales')
  @HttpCode(201)
  @Requiere('comprobantes-recibos', 'APROBAR')
  @Devuelve(r.pagoConVenta, [200, 201])
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'TRANSICION_INVALIDA',
    'PAGO_VENTA_EN_CURSO',
    'COMPROBANTE_INVALIDO',
    'ID_EN_USO',
  )
  @ApiOperation({
    summary:
      'Administración registra un pago en efectivo con recibo firmado o una transferencia sin comprobante del cliente: nace Validado con recibo REC y cobra la venta (H7)',
  })
  async pagoManual(
    @Param('id', id) ventaId: string,
    @Body({ schema: nuevoPagoManualVenta }) cuerpo: NuevoPagoManualVenta,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
    @Res({ passthrough: true }) res: Response,
  ) {
    return responderAlta(
      res,
      await this.pagos.pagoManual(u, ventaId, cuerpo, contexto),
    );
  }
}
