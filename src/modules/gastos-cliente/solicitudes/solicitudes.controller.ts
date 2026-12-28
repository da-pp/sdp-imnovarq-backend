import { Body, Controller, HttpCode, Param, Post, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { Contexto, type ContextoPeticion } from '../../../common/contexto.js';
import { responderAlta } from '../../../common/idempotencia.js';
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import {
  type Decision,
  decision,
  type NuevaSolicitud,
  nuevaSolicitud,
  type Rechazo,
  rechazo,
} from '../esquemas.js';
import * as r from '../respuestas.js';
import { SolicitudesService } from './solicitudes.service.js';

const id = new IdPipe();

@ApiTags('gastos-cliente')
@Controller()
export class SolicitudesClienteController {
  constructor(private readonly solicitudes: SolicitudesService) {}

  @Post('cuentas-cliente/:cuentaId/solicitudes')
  @HttpCode(201)
  @Requiere('gastos-cliente', 'EDITAR')
  @Devuelve(r.solicitudConResumen, [200, 201])
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'TRANSICION_INVALIDA',
    'ID_EN_USO',
  )
  @ApiOperation({
    summary:
      'La Arquitecta pide la aprobación previa del cliente para un gasto; queda Por aprobar y se avisa al titular (CA-3.1)',
  })
  async enviar(
    @Param('cuentaId', id) cuentaId: string,
    @Body({ schema: nuevaSolicitud }) cuerpo: NuevaSolicitud,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
    @Res({ passthrough: true }) res: Response,
  ) {
    return responderAlta(
      res,
      await this.solicitudes.enviar(u, cuentaId, cuerpo, contexto),
    );
  }

  @Post('solicitudes-gasto/:id/aprobar')
  @HttpCode(200)
  @Requiere('gastos-cliente', 'APROBAR')
  @Devuelve(r.solicitudConResumen)
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'PERMISO_INSUFICIENTE',
    'SOLICITUD_MODIFICADA',
    'TRANSICION_INVALIDA',
  )
  @ApiOperation({
    summary:
      'El titular o un contacto Completo aprueba una solicitud Por aprobar (CA-4.2)',
  })
  aprobar(
    @Param('id', id) solicitudId: string,
    @Body({ schema: decision }) cuerpo: Decision,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.solicitudes.aprobar(u, solicitudId, cuerpo, contexto);
  }

  @Post('solicitudes-gasto/:id/rechazar')
  @HttpCode(200)
  @Requiere('gastos-cliente', 'APROBAR')
  @Devuelve(r.solicitudConResumen)
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'PERMISO_INSUFICIENTE',
    'SOLICITUD_MODIFICADA',
    'TRANSICION_INVALIDA',
  )
  @ApiOperation({
    summary:
      'El titular o un contacto Completo rechaza una solicitud Por aprobar, con motivo; es final (H3)',
  })
  rechazar(
    @Param('id', id) solicitudId: string,
    @Body({ schema: rechazo }) cuerpo: Rechazo,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.solicitudes.rechazar(u, solicitudId, cuerpo, contexto);
  }
}
