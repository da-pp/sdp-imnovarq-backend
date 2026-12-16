import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiNoContentResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Contexto, type ContextoPeticion } from '../../../common/contexto.js';
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import {
  type ConVersion,
  conVersion,
  type Devolucion,
  devolucion,
  type EdicionVersion,
  edicionVersion,
  type FiltroVersiones,
  filtroVersiones,
  type NuevaVersion,
  nuevaVersion,
  type Publicacion,
  publicacion,
} from '../esquemas.js';
import * as r from '../respuestas.js';
import { VersionesDiseno } from './versiones.service.js';

const id = new IdPipe();

@ApiTags('diseno')
@Controller('obras/:id/diseno')
export class DisenoObraController {
  constructor(private readonly versiones: VersionesDiseno) {}

  @Get()
  @Requiere('diseno', 'LEER')
  @Devuelve(r.resumen)
  @Errores('NO_ENCONTRADO', 'SIN_PERMISO')
  @ApiOperation({
    summary:
      'Estado del diseño por ambiente; el cliente no ve ambientes sin nada publicado (RF-5)',
  })
  resumen(@Param('id', id) obraId: string, @Actual() u: UsuarioActual) {
    return this.versiones.resumen(u, obraId);
  }

  @Get('versiones')
  @Requiere('diseno', 'LEER')
  @Devuelve(r.versiones)
  @Errores('NO_ENCONTRADO', 'VALIDACION')
  @ApiOperation({
    summary:
      'Versiones de la obra; el cliente solo ve las que le llegaron (RF-5)',
  })
  listar(
    @Param('id', id) obraId: string,
    @Query({ schema: filtroVersiones }) f: FiltroVersiones,
    @Actual() u: UsuarioActual,
  ) {
    return this.versiones.listar(u, obraId, f);
  }

  @Post('versiones')
  @HttpCode(201)
  @Requiere('diseno', 'EDITAR')
  @Devuelve(r.detalleVersion, [201])
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'AMBIENTE_CERRADO',
    'VERSION_EN_CURSO',
    'TRANSICION_INVALIDA',
    'CONFLICTO',
  )
  @ApiOperation({
    summary:
      'El Diseñador abre el borrador de un ambiente del checklist (CA-1.1)',
  })
  crear(
    @Param('id', id) obraId: string,
    @Body({ schema: nuevaVersion }) cuerpo: NuevaVersion,
    @Actual() u: UsuarioActual,
  ) {
    return this.versiones.crear(u, obraId, cuerpo);
  }
}

@ApiTags('diseno')
@Controller('diseno/versiones/:vid')
export class VersionesController {
  constructor(private readonly versiones: VersionesDiseno) {}

  @Get()
  @Requiere('diseno', 'LEER')
  @Devuelve(r.detalleVersion)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({ summary: 'Versión con sus archivos (CA-1.4)' })
  detalle(@Param('vid', id) vid: string, @Actual() u: UsuarioActual) {
    return this.versiones.detalle(u, vid);
  }

  @Patch()
  @Requiere('diseno', 'EDITAR')
  @Devuelve(r.detalleVersion)
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'DISENO_MODIFICADO',
    'TRANSICION_INVALIDA',
  )
  @ApiOperation({ summary: 'Edita título y notas de un borrador' })
  editar(
    @Param('vid', id) vid: string,
    @Body({ schema: edicionVersion }) cuerpo: EdicionVersion,
    @Actual() u: UsuarioActual,
  ) {
    return this.versiones.editar(u, vid, cuerpo);
  }

  @Delete()
  @HttpCode(204)
  @Requiere('diseno', 'EDITAR')
  @ApiNoContentResponse({ description: 'Borrador descartado' })
  @Errores('NO_ENCONTRADO', 'SIN_PERMISO', 'TRANSICION_INVALIDA')
  @ApiOperation({ summary: 'Descarta un borrador que nunca se publicó' })
  async descartar(@Param('vid', id) vid: string, @Actual() u: UsuarioActual) {
    await this.versiones.descartar(u, vid);
  }

  @Delete('archivos/:archivoId')
  @HttpCode(204)
  @Requiere('diseno', 'EDITAR')
  @ApiNoContentResponse({ description: 'Archivo quitado' })
  @Errores('NO_ENCONTRADO', 'SIN_PERMISO', 'TRANSICION_INVALIDA')
  @ApiOperation({ summary: 'Quita un archivo de un borrador' })
  async quitarArchivo(
    @Param('vid', id) vid: string,
    @Param('archivoId', id) archivoId: string,
    @Actual() u: UsuarioActual,
  ) {
    await this.versiones.quitarArchivo(u, vid, archivoId);
  }

  @Post('publicar')
  @HttpCode(200)
  @Requiere('diseno', 'EDITAR')
  @Devuelve(r.detalleVersion)
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'VERSION_SIN_ARCHIVOS',
    'DISENO_MODIFICADO',
    'AMBIENTE_CERRADO',
    'TRANSICION_INVALIDA',
  )
  @ApiOperation({
    summary:
      'Numera y publica: la v1 espera a la Arquitecta, las siguientes van al cliente; corrige las observaciones de `resuelve` (CA-1.3, CA-4.1)',
  })
  publicar(
    @Param('vid', id) vid: string,
    @Body({ schema: publicacion }) cuerpo: Publicacion,
    @Actual() u: UsuarioActual,
  ) {
    return this.versiones.publicar(u, vid, cuerpo);
  }

  @Post('liberar')
  @HttpCode(200)
  @Requiere('diseno', 'APROBAR')
  @Devuelve(r.detalleVersion)
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'CHECKLIST_INCOMPLETO',
    'DISENO_MODIFICADO',
    'AMBIENTE_CERRADO',
    'TRANSICION_INVALIDA',
  )
  @ApiOperation({
    summary:
      'La Arquitecta libera la v1 al cliente; exige el checklist del ambiente completo (CA-2.2, CA-2.3)',
  })
  liberar(
    @Param('vid', id) vid: string,
    @Body({ schema: conVersion }) cuerpo: ConVersion,
    @Actual() u: UsuarioActual,
    @Contexto() c: ContextoPeticion,
  ) {
    return this.versiones.liberar(u, vid, cuerpo, c);
  }

  @Post('devolver')
  @HttpCode(200)
  @Requiere('diseno', 'APROBAR')
  @Devuelve(r.detalleVersion)
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'DISENO_MODIFICADO',
    'TRANSICION_INVALIDA',
  )
  @ApiOperation({
    summary:
      'La Arquitecta devuelve la v1 al Diseñador con un comentario que el cliente no ve (CA-2.1)',
  })
  devolver(
    @Param('vid', id) vid: string,
    @Body({ schema: devolucion }) cuerpo: Devolucion,
    @Actual() u: UsuarioActual,
    @Contexto() c: ContextoPeticion,
  ) {
    return this.versiones.devolver(u, vid, cuerpo, c);
  }

  @Post('lista-para-aprobar')
  @HttpCode(200)
  @Requiere('diseno', 'EDITAR')
  @Devuelve(r.detalleVersion)
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'DISENO_MODIFICADO',
    'AMBIENTE_CERRADO',
    'TRANSICION_INVALIDA',
  )
  @ApiOperation({
    summary:
      'El Diseñador marca la versión publicada como lista para aprobar (CA-6.1)',
  })
  listaParaAprobar(
    @Param('vid', id) vid: string,
    @Body({ schema: conVersion }) cuerpo: ConVersion,
    @Actual() u: UsuarioActual,
  ) {
    return this.versiones.listaParaAprobar(u, vid, cuerpo);
  }
}
