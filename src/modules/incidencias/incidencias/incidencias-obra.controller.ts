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
  type FiltroLista,
  filtroLista,
  type NuevaIncidencia,
  nuevaIncidencia,
} from '../esquemas.js';
import * as r from '../respuestas.js';
import { IncidenciasService } from './incidencias.service.js';

const id = new IdPipe();

@ApiTags('incidencias')
@Controller('obras/:obraId/incidencias')
export class IncidenciasObraController {
  constructor(private readonly incidencias: IncidenciasService) {}

  @Get()
  @Requiere('incidencias-internas', 'LEER')
  @Devuelve(r.incidenciasDeObra)
  @Errores('NO_ENCONTRADO', 'SIN_PERMISO', 'VALIDACION')
  @ApiOperation({
    summary:
      'Incidencias de la obra con el filtro del rol: la Arquitecta todas, el contratista las que abrió o tiene asignadas, Administración las asignadas; por criticidad y fecha (RF-6, plan §6.1)',
  })
  listar(
    @Param('obraId', id) obraId: string,
    @Query({ schema: filtroLista }) q: FiltroLista,
    @Actual() u: UsuarioActual,
  ) {
    return this.incidencias.deObra(u, obraId, q);
  }

  @Post()
  @HttpCode(201)
  @Requiere('incidencias-internas', 'EDITAR')
  @Devuelve(r.incidenciaSegunRol, [200, 201])
  @Errores(
    'NO_ENCONTRADO',
    'SIN_PERMISO',
    'VALIDACION',
    'TRANSICION_INVALIDA',
    'TIPO_INCIDENCIA_NO_PERMITIDO',
    'TAREA_INVALIDA',
    'FOTO_REQUERIDA',
    'ARCHIVO_INVALIDO',
    'ID_EN_USO',
  )
  @ApiOperation({
    summary:
      'La Arquitecta (cualquier tipo) o el contratista (sobre su tarea) abren una incidencia con fotos subidas por tus; nace Abierta y un bloqueo deja la tarea Bloqueada (RF-1, CA-4.1)',
  })
  async abrir(
    @Param('obraId', id) obraId: string,
    @Body({ schema: nuevaIncidencia }) cuerpo: NuevaIncidencia,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
    @Res({ passthrough: true }) res: Response,
  ) {
    return responderAlta(
      res,
      await this.incidencias.abrir(u, obraId, cuerpo, contexto),
    );
  }

  @Get('responsables')
  @Requiere('incidencias-internas', 'EDITAR')
  @Devuelve(r.responsablesIncidencia)
  @Errores('NO_ENCONTRADO', 'SIN_PERMISO')
  @ApiOperation({
    summary:
      'Candidatos a responsable: contratistas con tareas en la obra, Administración y la Arquitecta; solo la Arquitecta (CA-3.1)',
  })
  responsables(
    @Param('obraId', id) obraId: string,
    @Actual() u: UsuarioActual,
  ) {
    return this.incidencias.responsables(u, obraId);
  }
}
