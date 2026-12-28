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
import {
  Binario,
  Devuelve,
  Errores,
} from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { archivoEnLinea } from '../../legajos/descarga.js';
import { Requiere } from '../../permisos/requiere.js';
import {
  type FiltroAnticipos,
  filtroAnticipos,
  type NuevoAnticipo,
  nuevoAnticipo,
} from '../esquemas.js';
import * as r from '../respuestas.js';
import { AnticiposService } from './anticipos.service.js';

const id = new IdPipe();

@ApiTags('pagos-contratistas')
@Controller('anticipos')
export class AnticiposController {
  constructor(private readonly anticipos: AnticiposService) {}

  @Post()
  @HttpCode(201)
  @Requiere('pagos-contratistas', 'EDITAR')
  @Devuelve(r.anticipo, [200, 201])
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'COMPROBANTE_INVALIDO',
    'ID_EN_USO',
  )
  @ApiOperation({
    summary:
      'Registra un anticipo a un contratista, vinculado a una obra o tarea, con comprobante (CA-9.1)',
  })
  async registrar(
    @Body({ schema: nuevoAnticipo }) cuerpo: NuevoAnticipo,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
    @Res({ passthrough: true }) res: Response,
  ) {
    return responderAlta(
      res,
      await this.anticipos.registrar(u, cuerpo, contexto),
    );
  }

  @Get()
  @Requiere('pagos-contratistas', 'LEER')
  @Devuelve(r.anticipos)
  @Errores('VALIDACION', 'SIN_PERMISO')
  @ApiOperation({
    summary: 'Anticipos a contratistas, con su saldo (CA-9.1, CA-9.2)',
  })
  listar(
    @Query({ schema: filtroAnticipos }) f: FiltroAnticipos,
    @Actual() u: UsuarioActual,
  ) {
    return this.anticipos.listar(u, f);
  }

  @Get(':id/comprobante')
  @Requiere('pagos-contratistas', 'LEER')
  @Binario('application/octet-stream')
  @Errores('NO_ENCONTRADO', 'SIN_PERMISO')
  @ApiOperation({
    summary:
      'Comprobante del anticipo: Administración, la Arquitecta y el contratista',
  })
  async comprobante(
    @Param('id', id) anticipoId: string,
    @Actual() u: UsuarioActual,
  ) {
    return archivoEnLinea(await this.anticipos.comprobante(u, anticipoId));
  }
}
