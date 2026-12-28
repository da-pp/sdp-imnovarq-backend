import { Controller, Get, Param } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  Binario,
  Devuelve,
  Errores,
} from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { archivoEnLinea } from '../../legajos/descarga.js';
import { Requiere } from '../../permisos/requiere.js';
import * as r from '../respuestas.js';
import { DocumentosEncargos } from './documentos.service.js';

const id = new IdPipe();

@ApiTags('encargos')
@Controller('tareas/:tareaId/planos-encargo')
export class PlanosEncargoTareaController {
  constructor(private readonly documentos: DocumentosEncargos) {}

  @Get()
  @Requiere('encargos-terceros', 'LEER')
  @Devuelve(r.planosEncargoTarea)
  @Errores('NO_ENCONTRADO', 'SIN_PERMISO')
  @ApiOperation({
    summary:
      'El contratista con la asignación vigente de una tarea de instalación ve los planos de esos encargos (documentos PLANO y planos de partida), sin especificaciones ni montos; si no, 404 (CA-4.2, H16)',
  })
  listar(@Param('tareaId', id) tareaId: string, @Actual() u: UsuarioActual) {
    return this.documentos.listarDeTarea(u, tareaId);
  }

  @Get(':archivoId')
  @Requiere('encargos-terceros', 'LEER')
  @Binario('application/octet-stream', 'Plano del encargo (imagen o PDF)')
  @Errores('NO_ENCONTRADO', 'SIN_PERMISO')
  @ApiOperation({
    summary:
      'Un plano del encargo desde la tarea de instalación del contratista (CA-4.2)',
  })
  async archivo(
    @Param('tareaId', id) tareaId: string,
    @Param('archivoId', id) archivoId: string,
    @Actual() u: UsuarioActual,
  ) {
    return archivoEnLinea(
      await this.documentos.archivoDeTarea(u, tareaId, archivoId),
    );
  }
}
