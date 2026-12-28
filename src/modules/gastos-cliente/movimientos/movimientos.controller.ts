import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Res,
  StreamableFile,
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
  type FiltroComprobantes,
  filtroComprobantes,
  type NuevaDevolucion,
  nuevaDevolucion,
  type NuevoPago,
  nuevoPago,
  type NuevoPagoManual,
  nuevoPagoManual,
  type Rechazo,
  rechazo,
  type Validacion,
  validacion,
} from '../esquemas.js';
import * as r from '../respuestas.js';
import { MovimientosService } from './movimientos.service.js';
import { RecibosGastosCliente } from './recibos.service.js';

const id = new IdPipe();

@ApiTags('gastos-cliente')
@Controller()
export class MovimientosClienteController {
  constructor(
    private readonly movimientos: MovimientosService,
    private readonly recibos: RecibosGastosCliente,
  ) {}

  @Post('cuentas-cliente/:cuentaId/pagos')
  @HttpCode(201)
  @Requiere('comprobantes-recibos', 'EDITAR')
  @Devuelve(r.movimientoConResumen, [200, 201])
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'PERMISO_INSUFICIENTE',
    'TRANSICION_INVALIDA',
    'COMPROBANTE_INVALIDO',
    'ID_EN_USO',
  )
  @ApiOperation({
    summary:
      'El titular o un contacto Completo sube el comprobante de un pago (cuenta corriente) o de un depósito (fondo anticipado) de cualquier monto; queda Subido hasta que Administración lo revise (CA-4.3, CA-5.1)',
  })
  async pagar(
    @Param('cuentaId', id) cuentaId: string,
    @Body({ schema: nuevoPago }) cuerpo: NuevoPago,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
    @Res({ passthrough: true }) res: Response,
  ) {
    return responderAlta(
      res,
      await this.movimientos.pagar(u, cuentaId, cuerpo, contexto),
    );
  }

  @Get('gastos-cliente/comprobantes')
  @Requiere('comprobantes-recibos', 'APROBAR')
  @Devuelve(r.comprobantesCuenta)
  @Errores('VALIDACION', 'SIN_PERMISO')
  @ApiOperation({
    summary:
      'Comprobantes de pagos y depósitos de la cuenta del cliente por estado (por defecto, los subidos), con la cuenta, la obra y el saldo, para Administración (plan §6.5)',
  })
  comprobantes(
    @Query({ schema: filtroComprobantes }) q: FiltroComprobantes,
    @Actual() u: UsuarioActual,
  ) {
    return this.movimientos.comprobantes(u, q);
  }

  @Post('movimientos-cuenta/:id/validar')
  @HttpCode(200)
  @Requiere('comprobantes-recibos', 'APROBAR')
  @Devuelve(r.movimientoConResumen)
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'MOVIMIENTO_MODIFICADO',
    'COMPROBANTE_YA_REVISADO',
  )
  @ApiOperation({
    summary:
      'Administración valida el comprobante con el monto y la fecha de acreditación: emite el recibo REC (serie de la 004) y paga los gastos cubiertos, del más viejo al más nuevo (CA-4.3)',
  })
  validar(
    @Param('id', id) movimientoId: string,
    @Body({ schema: validacion }) cuerpo: Validacion,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.movimientos.validar(u, movimientoId, cuerpo, contexto);
  }

  @Post('movimientos-cuenta/:id/rechazar')
  @HttpCode(200)
  @Requiere('comprobantes-recibos', 'APROBAR')
  @Devuelve(r.movimientoConResumen)
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'MOVIMIENTO_MODIFICADO',
    'COMPROBANTE_YA_REVISADO',
  )
  @ApiOperation({
    summary:
      'Administración rechaza el comprobante con motivo; no mueve el saldo (CA-4.3)',
  })
  rechazar(
    @Param('id', id) movimientoId: string,
    @Body({ schema: rechazo }) cuerpo: Rechazo,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.movimientos.rechazar(u, movimientoId, cuerpo, contexto);
  }

  @Post('cuentas-cliente/:cuentaId/pagos-manuales')
  @HttpCode(201)
  @Requiere('comprobantes-recibos', 'APROBAR')
  @Devuelve(r.movimientoConResumen, [200, 201])
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'TRANSICION_INVALIDA',
    'COMPROBANTE_INVALIDO',
    'ID_EN_USO',
  )
  @ApiOperation({
    summary:
      'Administración registra un pago en efectivo con recibo firmado o una transferencia sin comprobante del cliente: nace Validado con recibo REC (H13)',
  })
  async pagoManual(
    @Param('cuentaId', id) cuentaId: string,
    @Body({ schema: nuevoPagoManual }) cuerpo: NuevoPagoManual,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
    @Res({ passthrough: true }) res: Response,
  ) {
    return responderAlta(
      res,
      await this.movimientos.pagoManual(u, cuentaId, cuerpo, contexto),
    );
  }

  @Post('cuentas-cliente/:cuentaId/devoluciones')
  @HttpCode(201)
  @Requiere('comprobantes-recibos', 'APROBAR')
  @Devuelve(r.movimientoConResumen, [200, 201])
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'TRANSICION_INVALIDA',
    'COMPROBANTE_INVALIDO',
    'DEVOLUCION_SUPERA_SALDO',
    'ID_EN_USO',
  )
  @ApiOperation({
    summary:
      'Administración devuelve un saldo a favor del cliente, hasta ese saldo, con comprobante y sin recibo (H8, CA-7.1)',
  })
  async devolver(
    @Param('cuentaId', id) cuentaId: string,
    @Body({ schema: nuevaDevolucion }) cuerpo: NuevaDevolucion,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
    @Res({ passthrough: true }) res: Response,
  ) {
    return responderAlta(
      res,
      await this.movimientos.devolver(u, cuentaId, cuerpo, contexto),
    );
  }

  @Get('movimientos-cuenta/:id/comprobante')
  @Requiere('gastos-cliente', 'LEER')
  @Binario('application/octet-stream', 'Comprobante (imagen o PDF)')
  @Errores('NO_ENCONTRADO', 'VALIDACION', 'SIN_PERMISO')
  @ApiOperation({
    summary:
      'Comprobante del pago, depósito, pago manual o devolución, con el alcance de la obra',
  })
  async comprobante(
    @Param('id', id) movimientoId: string,
    @Actual() u: UsuarioActual,
  ) {
    return archivoEnLinea(await this.movimientos.comprobante(u, movimientoId));
  }

  @Get('movimientos-cuenta/:id/recibo')
  @Requiere('gastos-cliente', 'LEER')
  @Binario('application/pdf', 'Recibo interno REC en PDF')
  @Errores('NO_ENCONTRADO', 'VALIDACION', 'SIN_PERMISO')
  @ApiOperation({
    summary:
      'Recibo interno REC del pago o depósito validado, en PDF (archivado o armado en el momento), con el alcance de la obra',
  })
  async recibo(
    @Param('id', id) movimientoId: string,
    @Actual() u: UsuarioActual,
  ) {
    const { nombre, contenido } = await this.recibos.pdf(
      await this.movimientos.conRecibo(u, movimientoId),
    );
    return new StreamableFile(contenido, {
      type: 'application/pdf',
      length: contenido.length,
      disposition: `inline; filename*=UTF-8''${encodeURIComponent(nombre)}`,
    });
  }
}
