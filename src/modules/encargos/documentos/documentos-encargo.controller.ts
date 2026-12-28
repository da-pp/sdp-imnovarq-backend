import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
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
import { archivoEnLinea } from '../../legajos/descarga.js';
import { Requiere } from '../../permisos/requiere.js';
import { type NuevoDocumento, nuevoDocumento } from '../esquemas.js';
import * as r from '../respuestas.js';
import { DocumentosEncargos } from './documentos.service.js';

const id = new IdPipe();

@ApiTags('encargos')
@Controller('encargos/:id')
export class DocumentosEncargoController {
  constructor(private readonly documentos: DocumentosEncargos) {}

  @Post('documentos')
  @HttpCode(201)
  @Requiere('encargos-terceros', 'EDITAR')
  @Devuelve(r.documentoEncargo, [200, 201])
  @Errores(
    'NO_ENCONTRADO',
    'SIN_PERMISO',
    'VALIDACION',
    'TRANSICION_INVALIDA',
    'ARCHIVO_INVALIDO',
    'ID_EN_USO',
  )
  @ApiOperation({
    summary:
      'La Arquitecta registra un plano o una especificación subido por tus (encargo-documento); inmutable, se versiona por reemplazo (CA-4.1, H11)',
  })
  async crear(
    @Param('id', id) encargoId: string,
    @Body({ schema: nuevoDocumento }) cuerpo: NuevoDocumento,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
    @Res({ passthrough: true }) res: Response,
  ) {
    return responderAlta(
      res,
      await this.documentos.crear(u, encargoId, cuerpo, contexto),
    );
  }

  @Get('archivos/:archivoId')
  @Requiere('encargos-terceros', 'LEER')
  @Binario(
    'application/octet-stream',
    'Documento o plano de partida (imagen o PDF)',
  )
  @Errores('NO_ENCONTRADO', 'SIN_PERMISO')
  @ApiOperation({
    summary:
      'Un documento del encargo o el plano de una partida aceptada, con el alcance del rol; cualquier otro archivo, 404 (plan §6.8)',
  })
  async archivo(
    @Param('id', id) encargoId: string,
    @Param('archivoId', id) archivoId: string,
    @Actual() u: UsuarioActual,
  ) {
    return archivoEnLinea(
      await this.documentos.archivo(u, encargoId, archivoId),
    );
  }
}
