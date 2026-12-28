import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  Binario,
  Devuelve,
  Errores,
} from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import {
  type FiltroBandeja,
  filtroBandeja,
  type FiltroFoto,
  filtroFoto,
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
}
