import { Body, Controller, HttpCode, Param, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import {
  type Aprobacion,
  aprobacion,
  type Correcciones,
  correcciones,
} from '../esquemas.js';
import * as r from '../respuestas.js';
import { RevisionTareas } from './revision.service.js';

const id = new IdPipe();

@ApiTags('tareas')
@Controller('tareas/:id')
export class RevisionController {
  constructor(private readonly revision: RevisionTareas) {}

  @Post('aprobar')
  @HttpCode(200)
  @Requiere('evidencias', 'APROBAR')
  @Devuelve(r.aprobada)
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'TRANSICION_INVALIDA',
    'TAREA_MODIFICADA',
    'SIN_PERMISO',
  )
  @ApiOperation({
    summary:
      'Aprueba la última ronda: publica las fotos elegidas, califica al contratista, aprueba el hito y avisa (CA-6.2, CA-6.3, CA-6.5)',
  })
  aprobar(
    @Param('id', id) tareaId: string,
    @Body({ schema: aprobacion }) cuerpo: Aprobacion,
    @Actual() u: UsuarioActual,
  ) {
    return this.revision.aprobar(u, tareaId, cuerpo);
  }

  @Post('pedir-correcciones')
  @HttpCode(200)
  @Requiere('evidencias', 'APROBAR')
  @Devuelve(r.transicion)
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'TRANSICION_INVALIDA',
    'TAREA_MODIFICADA',
    'SIN_PERMISO',
  )
  @ApiOperation({
    summary:
      'Devuelve la tarea al contratista con un comentario; el cliente no lo ve (CA-6.4)',
  })
  pedirCorrecciones(
    @Param('id', id) tareaId: string,
    @Body({ schema: correcciones }) cuerpo: Correcciones,
    @Actual() u: UsuarioActual,
  ) {
    return this.revision.pedirCorrecciones(u, tareaId, cuerpo);
  }
}
