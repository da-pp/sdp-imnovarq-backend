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
  type EdicionLegajo,
  edicionLegajo,
  type FiltroLegajos,
  filtroLegajos,
  type NuevoDocumento,
  nuevoDocumento,
} from '../esquemas.js';
import { archivoEnLinea } from '../descarga.js';
import * as r from '../respuestas.js';
import { LegajosService } from './legajos.service.js';

const id = new IdPipe();

@ApiTags('legajos')
@Controller('legajos')
export class LegajosController {
  constructor(private readonly legajos: LegajosService) {}

  @Get()
  @Requiere('legajos', 'LEER')
  @Devuelve(r.resumenesLegajo)
  @Errores('VALIDACION', 'SIN_PERMISO')
  @ApiOperation({
    summary:
      'Legajos con su habilitación de hoy; Administración ve por defecto los pendientes (CA-1.6)',
  })
  listar(
    @Query({ schema: filtroLegajos }) f: FiltroLegajos,
    @Actual() u: UsuarioActual,
  ) {
    return this.legajos.listar(u, f);
  }

  @Get('gremios')
  @Requiere('legajos', 'LEER')
  @Devuelve(r.gremios)
  @Errores('SIN_PERMISO')
  @ApiOperation({
    summary:
      'Gremios para el legajo: id y nombre de los rubros del catálogo, para Administración y la Arquitecta (N-041)',
  })
  gremios(@Actual() u: UsuarioActual) {
    return this.legajos.gremios(u);
  }

  @Get(':id')
  @Requiere('legajos', 'LEER')
  @Devuelve(r.legajo)
  @Errores('NO_ENCONTRADO', 'SIN_PERMISO')
  @ApiOperation({
    summary:
      'Legajo: completo para Administración y el titular; sin datos sensibles y con calificación para la Arquitecta (CA-1.1, CA-1.7, CA-5.2)',
  })
  detalle(@Param('id', id) legajoId: string, @Actual() u: UsuarioActual) {
    return this.legajos.detalle(u, legajoId);
  }

  @Patch(':id')
  @Requiere('legajos', 'EDITAR')
  @Devuelve(r.legajoCompleto)
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'LEGAJO_MODIFICADO',
    'CAMBIO_CBU_PENDIENTE',
    'COMPROBANTE_INVALIDO',
  )
  @ApiOperation({
    summary:
      'Administración completa el legajo; el teléfono va a la cuenta y un CBU nuevo queda confirmado (CA-1.1, CA-1.1b, H10)',
  })
  editar(
    @Param('id', id) legajoId: string,
    @Body({ schema: edicionLegajo }) cuerpo: EdicionLegajo,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.legajos.editar(u, legajoId, cuerpo, contexto);
  }

  @Post(':id/documentos')
  @HttpCode(201)
  @Requiere('legajos', 'EDITAR')
  @Devuelve(r.legajoCompleto, [200, 201])
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'COMPROBANTE_INVALIDO',
    'TRANSICION_INVALIDA',
    'ID_EN_USO',
  )
  @ApiOperation({
    summary:
      'Registra un documento (ART, seguro de RC, antecedentes) subido por tus; reemplaza al actual, que se conserva (CA-1.2)',
  })
  async cargarDocumento(
    @Param('id', id) legajoId: string,
    @Body({ schema: nuevoDocumento }) cuerpo: NuevoDocumento,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
    @Res({ passthrough: true }) res: Response,
  ) {
    return responderAlta(
      res,
      await this.legajos.cargarDocumento(u, legajoId, cuerpo, contexto),
    );
  }

  @Get(':id/foto')
  @Requiere('legajos', 'LEER')
  @Binario('image/*')
  @Errores('NO_ENCONTRADO', 'SIN_PERMISO')
  @ApiOperation({ summary: 'Foto de perfil del legajo' })
  async foto(@Param('id', id) legajoId: string, @Actual() u: UsuarioActual) {
    return archivoEnLinea(await this.legajos.foto(u, legajoId));
  }

  @Get(':id/documentos/:docId/archivo')
  @Requiere('legajos', 'LEER')
  @Binario('application/octet-stream')
  @Errores('NO_ENCONTRADO', 'SIN_PERMISO')
  @ApiOperation({
    summary:
      'Archivo de un documento del legajo: Administración y el titular (H11)',
  })
  async archivoDocumento(
    @Param('id', id) legajoId: string,
    @Param('docId', id) docId: string,
    @Actual() u: UsuarioActual,
  ) {
    return archivoEnLinea(
      await this.legajos.archivoDocumento(u, legajoId, docId),
    );
  }
}
