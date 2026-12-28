import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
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
  type ConMotivo,
  conMotivo,
  type EdicionVisita,
  edicionVisita,
  type NuevaVisita,
  nuevaVisita,
  type RangoVisitas,
  rangoVisitas,
} from '../esquemas.js';
import * as r from '../respuestas.js';
import { VisitasService } from './visitas.service.js';

const id = new IdPipe();

@ApiTags('terminaciones')
@Controller()
export class VisitasComprasController {
  constructor(private readonly visitas: VisitasService) {}

  @Post('obras/:obraId/visitas-compras')
  @HttpCode(201)
  @Requiere('catalogo-estudio-ventas', 'EDITAR')
  @Devuelve(r.visita, [200, 201])
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'TRANSICION_INVALIDA',
    'ID_EN_USO',
  )
  @ApiOperation({
    summary:
      'La Arquitecta agenda una visita de compras (fecha, lugar y lista); el titular recibe un email y, si está conectado, va a su Google Calendar (CA-5.1, CA-5.1b); idempotente',
  })
  async agendar(
    @Param('obraId', id) obraId: string,
    @Body({ schema: nuevaVisita }) cuerpo: NuevaVisita,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
    @Res({ passthrough: true }) res: Response,
  ) {
    return responderAlta(
      res,
      await this.visitas.agendar(u, obraId, cuerpo, contexto),
    );
  }

  @Get('visitas-compras')
  @Requiere('catalogo-estudio-ventas', 'LEER')
  @Devuelve(r.visitasAgenda)
  @Errores('VALIDACION', 'SIN_PERMISO')
  @ApiOperation({
    summary:
      'Visitas de compras agendadas del rango (hasta 62 días), para combinar con /agenda; solo la Arquitecta (N-062)',
  })
  agenda(
    @Query({ schema: rangoVisitas }) q: RangoVisitas,
    @Actual() u: UsuarioActual,
  ) {
    return this.visitas.agenda(u, q);
  }

  @Patch('visitas-compras/:id')
  @Requiere('catalogo-estudio-ventas', 'EDITAR')
  @Devuelve(r.visita)
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'TRANSICION_INVALIDA',
    'VISITA_MODIFICADA',
  )
  @ApiOperation({
    summary:
      'La Arquitecta modifica una visita agendada; rearma el recordatorio, avisa al titular y mueve el evento de Google (H13)',
  })
  modificar(
    @Param('id', id) visitaId: string,
    @Body({ schema: edicionVisita }) cuerpo: EdicionVisita,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.visitas.modificar(u, visitaId, cuerpo, contexto);
  }

  @Post('visitas-compras/:id/cancelar')
  @HttpCode(200)
  @Requiere('catalogo-estudio-ventas', 'EDITAR')
  @Devuelve(r.visita)
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'TRANSICION_INVALIDA',
    'VISITA_MODIFICADA',
  )
  @ApiOperation({
    summary:
      'La Arquitecta cancela una visita agendada con motivo; avisa al titular y cancela el evento de Google (H13)',
  })
  cancelar(
    @Param('id', id) visitaId: string,
    @Body({ schema: conMotivo }) cuerpo: ConMotivo,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.visitas.cancelar(u, visitaId, cuerpo, contexto);
  }
}
