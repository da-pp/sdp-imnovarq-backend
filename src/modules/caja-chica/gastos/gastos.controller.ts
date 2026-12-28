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
import type { Readable } from 'node:stream';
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
  type AprobacionGasto,
  aprobacionGasto,
  type FiltroRecibo,
  filtroRecibo,
  type NuevoGasto,
  nuevoGasto,
  type RechazoGasto,
  rechazoGasto,
} from '../esquemas.js';
import * as r from '../respuestas.js';
import { GastosService } from './gastos.service.js';

const id = new IdPipe();

@ApiTags('caja-chica')
@Controller('caja-chica')
export class GastosController {
  constructor(private readonly gastos: GastosService) {}

  @Post('fondos/:id/gastos')
  @HttpCode(201)
  @Requiere('caja-chica', 'LEER')
  @Devuelve(r.gastoCargado, [200, 201])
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
      'El responsable del fondo carga un gasto con su recibo (CA-2.1); si supera el saldo se guarda con superaSaldo y el saldo queda negativo (CA-2.3)',
  })
  async cargar(
    @Param('id', id) fondoId: string,
    @Body({ schema: nuevoGasto }) cuerpo: NuevoGasto,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
    @Res({ passthrough: true }) res: Response,
  ) {
    return responderAlta(
      res,
      await this.gastos.cargar(u, fondoId, cuerpo, contexto),
    );
  }

  @Post('gastos/:id/aprobar')
  @HttpCode(200)
  @Requiere('caja-chica', 'APROBAR')
  @Devuelve(r.gasto)
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'GASTO_MODIFICADO',
    'TRANSICION_INVALIDA',
  )
  @ApiOperation({
    summary:
      'La Arquitecta aprueba un gasto Cargado, con motivo opcional, en cualquier estado de la obra (CA-3.1, CA-3.3)',
  })
  aprobar(
    @Param('id', id) gastoId: string,
    @Body({ schema: aprobacionGasto }) cuerpo: AprobacionGasto,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.gastos.aprobar(u, gastoId, cuerpo, contexto);
  }

  @Post('gastos/:id/rechazar')
  @HttpCode(200)
  @Requiere('caja-chica', 'APROBAR')
  @Devuelve(r.gasto)
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'GASTO_MODIFICADO',
    'TRANSICION_INVALIDA',
  )
  @ApiOperation({
    summary:
      'La Arquitecta rechaza un gasto Cargado con motivo; sigue descontado del saldo y no se reenvía (CA-3.1, CA-3.2)',
  })
  rechazar(
    @Param('id', id) gastoId: string,
    @Body({ schema: rechazoGasto }) cuerpo: RechazoGasto,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.gastos.rechazar(u, gastoId, cuerpo, contexto);
  }

  @Get('pendientes')
  @Requiere('caja-chica', 'LEER')
  @Devuelve(r.pendientes)
  @Errores('SIN_PERMISO')
  @ApiOperation({
    summary:
      'Gastos pendientes por obra: Cargado para la Arquitecta (CA-2.2), Aprobado por reintegrar para Administración (CA-4.1)',
  })
  pendientes(@Actual() u: UsuarioActual) {
    return this.gastos.pendientes(u);
  }

  @Get('gastos/:id/recibo')
  @Requiere('caja-chica', 'LEER')
  @Binario('application/octet-stream', 'Foto sin EXIF o PDF del recibo')
  @Errores('NO_ENCONTRADO', 'VALIDACION', 'SIN_PERMISO')
  @ApiOperation({
    summary:
      'Recibo del gasto (o su miniatura WebP con ?miniatura=true), con el alcance del fondo',
  })
  async recibo(
    @Param('id', id) gastoId: string,
    @Query({ schema: filtroRecibo }) q: FiltroRecibo,
    @Actual() u: UsuarioActual,
  ) {
    const a = await this.gastos.recibo(u, gastoId, q.miniatura);
    // La miniatura no mide lo que el original: va sin Content-Length.
    return q.miniatura
      ? new StreamableFile(a.stream as Readable, {
          type: a.mime,
          disposition: 'inline',
        })
      : archivoEnLinea(a);
  }
}
