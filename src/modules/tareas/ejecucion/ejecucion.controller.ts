import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import { ConsultasTareas } from '../consultas/consultas.service.js';
import {
  type Aceptacion,
  aceptacion,
  type ConMotivo,
  conMotivo,
  type Desbloqueo,
  desbloqueo,
  type SoloVersion,
  soloVersion,
} from '../esquemas.js';
import * as r from '../respuestas.js';
import { EjecucionTareas } from './ejecucion.service.js';

const id = new IdPipe();
const filtroEstado = r.estadoTarea.optional();

@ApiTags('tareas')
@Controller()
export class EjecucionController {
  constructor(
    private readonly ejecucion: EjecucionTareas,
    private readonly consultas: ConsultasTareas,
  ) {}

  @Get('mis-tareas')
  @Requiere('tareas', 'LEER')
  @Devuelve(r.misTareas)
  @ApiQuery({ name: 'estado', required: false, enum: r.estadoTarea.options })
  @ApiOperation({
    summary:
      'Las tareas enviadas al contratista; arriba las que esperan su respuesta (RF-3)',
  })
  mias(
    @Query('estado', { schema: filtroEstado })
    estado: z.infer<typeof filtroEstado>,
    @Actual() u: UsuarioActual,
  ) {
    return this.consultas.mias(u, estado);
  }

  @Get('tareas/:id')
  @Requiere('tareas', 'LEER')
  @Devuelve(r.detalle)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({
    summary:
      'Detalle de la tarea según quién pide: el contratista ve alcance sin precios, dirección y horarios (CA-3.1); Administración, lo necesario para pagar',
  })
  detalle(@Param('id', id) tareaId: string, @Actual() u: UsuarioActual) {
    return this.consultas.detalle(u, tareaId);
  }

  @Post('tareas/:id/aceptar')
  @HttpCode(200)
  @Requiere('tareas', 'EDITAR')
  @Devuelve(r.transicion)
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'TRANSICION_INVALIDA',
    'TAREA_MODIFICADA',
  )
  @ApiOperation({
    summary:
      'Acepta la tarea con sus pedidos de material o "No necesito materiales"; se abre la carpeta de la obra (CA-3.2, CA-3.5)',
  })
  aceptar(
    @Param('id', id) tareaId: string,
    @Body({ schema: aceptacion }) cuerpo: Aceptacion,
    @Actual() u: UsuarioActual,
  ) {
    return this.ejecucion.aceptar(u, tareaId, cuerpo);
  }

  @Post('tareas/:id/rechazar')
  @HttpCode(200)
  @Requiere('tareas', 'EDITAR')
  @Devuelve(r.transicion)
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'TRANSICION_INVALIDA',
    'TAREA_MODIFICADA',
  )
  @ApiOperation({
    summary: 'Rechaza la tarea con motivo; avisa a la Arquitecta (CA-3.3)',
  })
  rechazar(
    @Param('id', id) tareaId: string,
    @Body({ schema: conMotivo }) cuerpo: ConMotivo,
    @Actual() u: UsuarioActual,
  ) {
    return this.ejecucion.rechazar(u, tareaId, cuerpo);
  }

  @Post('tareas/:id/iniciar')
  @HttpCode(200)
  @Requiere('tareas', 'EDITAR')
  @Devuelve(r.transicion)
  @Errores(
    'NO_ENCONTRADO',
    'TRANSICION_INVALIDA',
    'TAREA_MODIFICADA',
    'MATERIALES_NO_ENTREGADOS',
  )
  @ApiOperation({
    summary:
      'Marca el inicio real; la obra tiene que estar en curso (CA-4.1, CA-4.2)',
  })
  iniciar(
    @Param('id', id) tareaId: string,
    @Body({ schema: soloVersion }) cuerpo: SoloVersion,
    @Actual() u: UsuarioActual,
  ) {
    return this.ejecucion.iniciar(u, tareaId, cuerpo);
  }

  @Post('tareas/:id/bloquear')
  @HttpCode(200)
  @Requiere('tareas', 'EDITAR')
  @Devuelve(r.transicion)
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'TRANSICION_INVALIDA',
    'TAREA_MODIFICADA',
  )
  @ApiOperation({
    summary:
      'Bloquea la tarea en curso con motivo (contratista o Arquitecta); el cronograma se mueve (CA-8.3, CA-8.4)',
  })
  bloquear(
    @Param('id', id) tareaId: string,
    @Body({ schema: conMotivo }) cuerpo: ConMotivo,
    @Actual() u: UsuarioActual,
  ) {
    return this.ejecucion.bloquear(u, tareaId, cuerpo);
  }

  @Post('tareas/:id/desbloquear')
  @HttpCode(200)
  @Requiere('tareas', 'EDITAR')
  @Devuelve(r.transicion)
  @Errores(
    'NO_ENCONTRADO',
    'SIN_PERMISO',
    'TRANSICION_INVALIDA',
    'TAREA_MODIFICADA',
  )
  @ApiOperation({ summary: 'Desbloquea la tarea; solo la Arquitecta (CA-8.3)' })
  desbloquear(
    @Param('id', id) tareaId: string,
    @Body({ schema: desbloqueo }) cuerpo: Desbloqueo,
    @Actual() u: UsuarioActual,
  ) {
    return this.ejecucion.desbloquear(u, tareaId, cuerpo);
  }
}
