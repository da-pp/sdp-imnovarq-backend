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
  type Decision,
  decision,
  type FiltroTicket,
  filtroTicket,
  type NuevoGasto,
  nuevoGasto,
  type Rechazo,
  rechazo,
} from '../esquemas.js';
import * as r from '../respuestas.js';
import { GastosService } from './gastos.service.js';

const id = new IdPipe();

@ApiTags('gastos-cliente')
@Controller()
export class GastosDelClienteController {
  constructor(private readonly gastos: GastosService) {}

  @Post('cuentas-cliente/:cuentaId/gastos')
  @HttpCode(201)
  @Requiere('gastos-cliente', 'EDITAR')
  @Devuelve(r.gastoConResumen, [200, 201])
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'TRANSICION_INVALIDA',
    'COMPROBANTE_INVALIDO',
    'SOLICITUD_GASTO_INVALIDA',
    'APROBACION_PREVIA_REQUERIDA',
    'ID_EN_USO',
  )
  @ApiOperation({
    summary:
      'La Arquitecta carga un gasto del cliente: con ticket queda Cargado y suma al saldo; sin ticket, Pendiente de aceptación. Sobre el umbral exige una solicitud aprobada (CA-2.1–CA-2.3, CA-3.1)',
  })
  async cargar(
    @Param('cuentaId', id) cuentaId: string,
    @Body({ schema: nuevoGasto }) cuerpo: NuevoGasto,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
    @Res({ passthrough: true }) res: Response,
  ) {
    return responderAlta(
      res,
      await this.gastos.cargar(u, cuentaId, cuerpo, contexto),
    );
  }

  @Post('gastos-cliente/:id/aceptar')
  @HttpCode(200)
  @Requiere('gastos-cliente', 'APROBAR')
  @Devuelve(r.gastoConResumen)
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'PERMISO_INSUFICIENTE',
    'GASTO_MODIFICADO',
    'TRANSICION_INVALIDA',
  )
  @ApiOperation({
    summary:
      'El titular o un contacto Completo acepta un gasto sin ticket; empieza a sumar al saldo (CA-2.3, CA-4.2)',
  })
  aceptar(
    @Param('id', id) gastoId: string,
    @Body({ schema: decision }) cuerpo: Decision,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.gastos.aceptar(u, gastoId, cuerpo, contexto);
  }

  @Post('gastos-cliente/:id/rechazar')
  @HttpCode(200)
  @Requiere('gastos-cliente', 'APROBAR')
  @Devuelve(r.gastoConResumen)
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'PERMISO_INSUFICIENTE',
    'GASTO_MODIFICADO',
    'TRANSICION_INVALIDA',
  )
  @ApiOperation({
    summary:
      'El titular o un contacto Completo rechaza un gasto sin ticket, con motivo; es final y no suma (CA-2.5)',
  })
  rechazar(
    @Param('id', id) gastoId: string,
    @Body({ schema: rechazo }) cuerpo: Rechazo,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.gastos.rechazar(u, gastoId, cuerpo, contexto);
  }

  @Get('gastos-cliente/:id/ticket')
  @Requiere('gastos-cliente', 'LEER')
  @Binario('application/octet-stream', 'Foto sin EXIF o PDF del ticket')
  @Errores('NO_ENCONTRADO', 'VALIDACION', 'SIN_PERMISO')
  @ApiOperation({
    summary:
      'Ticket del gasto o, si es de una compra, el comprobante vigente de la compra (o su miniatura WebP con ?miniatura=true), con el alcance de la obra',
  })
  async ticket(
    @Param('id', id) gastoId: string,
    @Query({ schema: filtroTicket }) q: FiltroTicket,
    @Actual() u: UsuarioActual,
  ) {
    const a = await this.gastos.ticket(u, gastoId, q.miniatura);
    // La miniatura no mide lo que el original: va sin Content-Length.
    return q.miniatura
      ? new StreamableFile(a.stream as Readable, {
          type: a.mime,
          disposition: 'inline',
        })
      : archivoEnLinea(a);
  }
}
