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
import {
  Binario,
  Devuelve,
  Errores,
} from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import {
  type Asignacion,
  asignacion,
  type Cierre,
  cierre,
  type Edicion,
  edicion,
  type FiltroBandeja,
  filtroBandeja,
  type FiltroFoto,
  type PedidoAdicional,
  pedidoAdicional,
  filtroFoto,
  type Reapertura,
  reapertura,
  type Resolucion,
  resolucion,
} from '../esquemas.js';
import * as r from '../respuestas.js';
import { fotoEnLinea } from './descarga.js';
import { IncidenciasService } from './incidencias.service.js';

const id = new IdPipe();

@ApiTags('incidencias')
@Controller('incidencias')
export class IncidenciasController {
  constructor(private readonly incidencias: IncidenciasService) {}

  @Get()
  @Requiere('incidencias-internas', 'LEER')
  @Devuelve(r.bandejaIncidencias)
  @Errores('SIN_PERMISO', 'VALIDACION')
  @ApiOperation({
    summary:
      'Bandeja de incidencias de las obras del alcance; con pendientes=true es el panel de pendientes (CA-2.3, H14). Hasta 200',
  })
  bandeja(
    @Query({ schema: filtroBandeja }) q: FiltroBandeja,
    @Actual() u: UsuarioActual,
  ) {
    return this.incidencias.bandeja(u, q);
  }

  @Get(':id')
  @Requiere('incidencias-internas', 'LEER')
  @Devuelve(r.incidenciaSegunRol)
  @Errores('NO_ENCONTRADO', 'SIN_PERMISO')
  @ApiOperation({
    summary:
      'Detalle por rol: la Arquitecta todo con sus acciones; el responsable o quien la abrió, sin visibilidad ni adicional (plan §6.6)',
  })
  detalle(@Param('id', id) incidenciaId: string, @Actual() u: UsuarioActual) {
    return this.incidencias.detalle(u, incidenciaId);
  }

  @Get(':id/fotos/:fotoId')
  @Requiere('incidencias-internas', 'LEER')
  @Binario('image/jpeg', 'Foto sin EXIF (o su miniatura WebP)')
  @Errores('NO_ENCONTRADO', 'SIN_PERMISO', 'VALIDACION')
  @ApiOperation({
    summary:
      'Una foto de apertura o de resolución de la incidencia, con el alcance del rol; Administración solo de las asignadas (H18)',
  })
  async foto(
    @Param('id', id) incidenciaId: string,
    @Param('fotoId', id) fotoId: string,
    @Query({ schema: filtroFoto }) q: FiltroFoto,
    @Actual() u: UsuarioActual,
  ) {
    return fotoEnLinea(
      await this.incidencias.foto(u, incidenciaId, fotoId, q.miniatura),
      q.miniatura,
    );
  }

  @Patch(':id')
  @Requiere('incidencias-internas', 'EDITAR')
  @Devuelve(r.incidenciaSegunRol)
  @Errores(
    'NO_ENCONTRADO',
    'SIN_PERMISO',
    'VALIDACION',
    'INCIDENCIA_MODIFICADA',
    'TRANSICION_INVALIDA',
  )
  @ApiOperation({
    summary:
      'La Arquitecta ajusta la criticidad, la visibilidad para el cliente y los contactos externos con versión; evento EDITAR con antes y después (CA-1.5, CA-6.2, H16)',
  })
  editar(
    @Param('id', id) incidenciaId: string,
    @Body({ schema: edicion }) cuerpo: Edicion,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.incidencias.editar(u, incidenciaId, cuerpo, contexto);
  }

  @Post(':id/asignar')
  @HttpCode(200)
  @Requiere('incidencias-internas', 'EDITAR')
  @Devuelve(r.incidenciaSegunRol)
  @Errores(
    'NO_ENCONTRADO',
    'SIN_PERMISO',
    'VALIDACION',
    'INCIDENCIA_MODIFICADA',
    'TRANSICION_INVALIDA',
    'RESPONSABLE_INVALIDO',
  )
  @ApiOperation({
    summary:
      'La Arquitecta asigna o reasigna el responsable (contratista de la obra, Administración o ella misma): Abierta o En gestión → En gestión (CA-3.1, H8)',
  })
  asignar(
    @Param('id', id) incidenciaId: string,
    @Body({ schema: asignacion }) cuerpo: Asignacion,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.incidencias.asignar(u, incidenciaId, cuerpo, contexto);
  }

  @Post(':id/resolver')
  @HttpCode(200)
  @Requiere('incidencias-internas', 'EDITAR')
  @Devuelve(r.incidenciaSegunRol)
  @Errores(
    'NO_ENCONTRADO',
    'SIN_PERMISO',
    'VALIDACION',
    'INCIDENCIA_MODIFICADA',
    'TRANSICION_INVALIDA',
    'FOTO_REQUERIDA',
    'ARCHIVO_INVALIDO',
  )
  @ApiOperation({
    summary:
      'El responsable la marca Resuelta con fotos y comentario; un bloqueo desbloquea la tarea si su bloqueo sigue abierto (CA-3.2, CA-4.2, H6)',
  })
  resolver(
    @Param('id', id) incidenciaId: string,
    @Body({ schema: resolucion }) cuerpo: Resolucion,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.incidencias.resolver(u, incidenciaId, cuerpo, contexto);
  }

  @Post(':id/cerrar')
  @HttpCode(200)
  @Requiere('incidencias-internas', 'EDITAR')
  @Devuelve(r.incidenciaSegunRol)
  @Errores(
    'NO_ENCONTRADO',
    'SIN_PERMISO',
    'VALIDACION',
    'INCIDENCIA_MODIFICADA',
    'TRANSICION_INVALIDA',
  )
  @ApiOperation({
    summary:
      'La Arquitecta cierra una incidencia Resuelta, con un comentario que puede ver el cliente (CA-3.3, H11)',
  })
  cerrar(
    @Param('id', id) incidenciaId: string,
    @Body({ schema: cierre }) cuerpo: Cierre,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.incidencias.cerrar(u, incidenciaId, cuerpo, contexto);
  }

  @Post(':id/reabrir')
  @HttpCode(200)
  @Requiere('incidencias-internas', 'EDITAR')
  @Devuelve(r.incidenciaSegunRol)
  @Errores(
    'NO_ENCONTRADO',
    'SIN_PERMISO',
    'VALIDACION',
    'INCIDENCIA_MODIFICADA',
    'TRANSICION_INVALIDA',
  )
  @ApiOperation({
    summary:
      'La Arquitecta la reabre con motivo (Resuelta o Cerrada → En gestión, mismo responsable); un bloqueo vuelve a bloquear la tarea en curso o da 409 (CA-3.3, CA-4.3, H7)',
  })
  reabrir(
    @Param('id', id) incidenciaId: string,
    @Body({ schema: reapertura }) cuerpo: Reapertura,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.incidencias.reabrir(u, incidenciaId, cuerpo, contexto);
  }

  @Post(':id/adicional')
  @HttpCode(201)
  @Requiere('adicionales', 'EDITAR')
  @Devuelve(r.adicionalIncidencia, [200, 201])
  @Errores(
    'NO_ENCONTRADO',
    'SIN_PERMISO',
    'VALIDACION',
    'TRANSICION_INVALIDA',
    'ID_EN_USO',
  )
  @ApiOperation({
    summary:
      'La Arquitecta genera desde un problema técnico un presupuesto adicional de la obra en Borrador, con el objeto prellenado; uno solo por incidencia: la segunda vez devuelve el mismo (200) (CA-5.1, H15)',
  })
  async adicional(
    @Param('id', id) incidenciaId: string,
    @Body({ schema: pedidoAdicional }) cuerpo: PedidoAdicional,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
    @Res({ passthrough: true }) res: Response,
  ) {
    return responderAlta(
      res,
      await this.incidencias.adicional(u, incidenciaId, cuerpo, contexto),
    );
  }
}
