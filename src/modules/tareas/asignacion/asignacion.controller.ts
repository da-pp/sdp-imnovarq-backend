import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import {
  type Envio,
  envio,
  type Reasignacion,
  reasignacion,
} from '../esquemas.js';
import * as r from '../respuestas.js';
import { AsignacionTareas } from './asignacion.service.js';

const id = new IdPipe();

@ApiTags('tareas')
@Controller()
export class AsignacionController {
  constructor(private readonly asignacion: AsignacionTareas) {}

  @Post('obras/:id/tareas/enviar')
  @HttpCode(200)
  @Requiere('tareas', 'EDITAR')
  @Devuelve(r.resultadoEnvio)
  @Errores('NO_ENCONTRADO', 'TRANSICION_INVALIDA', 'VALIDACION')
  @ApiOperation({
    summary:
      'Envía las asignaciones de las tareas con contratista previsto (todas o las pedidas): pasan a Asignada y se notifica (CA-2.0, CA-2.2, CA-2.3)',
  })
  enviar(
    @Param('id', id) obraId: string,
    @Body({ schema: envio }) cuerpo: Envio,
    @Actual() u: UsuarioActual,
  ) {
    return this.asignacion.enviar(u, obraId, cuerpo);
  }

  @Get('tareas/:id/candidatos')
  @Requiere('calificacion-contratistas', 'LEER')
  @Devuelve(r.candidatos)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({
    summary:
      'Contratistas para la tarea con calificación, % de correcciones, atraso y disponibilidad (CA-2.1)',
  })
  candidatos(@Param('id', id) tareaId: string, @Actual() u: UsuarioActual) {
    return this.asignacion.candidatos(u, tareaId);
  }

  @Post('tareas/:id/reasignar')
  @HttpCode(200)
  @Requiere('tareas', 'EDITAR')
  @Devuelve(r.reasignada)
  @Errores(
    'NO_ENCONTRADO',
    'TRANSICION_INVALIDA',
    'TAREA_MODIFICADA',
    'CONTRATISTA_NO_HABILITADO',
    'CONFLICTO_CONTRATISTA',
    'VALIDACION',
  )
  @ApiOperation({
    summary:
      'Reasigna la tarea a otro contratista, con motivo; ambos reciben aviso (RF-9, CA-2.4)',
  })
  reasignar(
    @Param('id', id) tareaId: string,
    @Body({ schema: reasignacion }) cuerpo: Reasignacion,
    @Actual() u: UsuarioActual,
  ) {
    return this.asignacion.reasignar(u, tareaId, cuerpo);
  }
}
