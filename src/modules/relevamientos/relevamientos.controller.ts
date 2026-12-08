import { Body, Controller, Get, Param, Patch, Post, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { responderAlta } from '../../common/idempotencia.js';
import { Devuelve, Errores } from '../../common/openapi/documentar.js';
import { IdPipe } from '../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../auth/sesion-actual.js';
import { Requiere } from '../permisos/requiere.js';
import {
  type AltaAmbiente,
  type AltaRelevamiento,
  altaAmbiente,
  altaRelevamiento,
  type EdicionRelevamiento,
  edicionRelevamiento,
} from './esquemas.js';
import { RelevamientosService } from './relevamientos.service.js';
import * as respuestas from './respuestas.js';

const id = new IdPipe();

@ApiTags('relevamientos')
@Controller('relevamientos')
export class RelevamientosController {
  constructor(private readonly relevamientos: RelevamientosService) {}

  @Post()
  @Requiere('clientes-citas-relevamiento', 'EDITAR')
  @Devuelve(respuestas.relevamiento, [200])
  @Errores('NO_ENCONTRADO', 'CONFLICTO', 'CLIENTE_INACTIVO', 'ID_EN_USO')
  @ApiOperation({
    summary:
      'Crea el relevamiento del cliente, opcionalmente desde una cita suya (CA-5.1, CA-5.4); con el mismo id y los mismos datos devuelve el existente (200)',
  })
  async crear(
    @Body({ schema: altaRelevamiento }) datos: AltaRelevamiento,
    @Actual() u: UsuarioActual,
    @Res({ passthrough: true }) res: Response,
  ) {
    return responderAlta(res, await this.relevamientos.crear(datos, u));
  }

  @Get(':id')
  @Requiere('clientes-citas-relevamiento', 'LEER')
  @Devuelve(respuestas.relevamiento)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({ summary: 'Relevamiento con ambientes, fotos y adjuntos' })
  ver(@Param('id', id) relevamientoId: string, @Actual() u: UsuarioActual) {
    return this.relevamientos.ver(relevamientoId, u);
  }

  @Patch(':id')
  @Requiere('clientes-citas-relevamiento', 'EDITAR')
  @Devuelve(respuestas.relevamiento)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({ summary: 'Edita el relevamiento; null borra un dato' })
  editar(
    @Param('id', id) relevamientoId: string,
    @Body({ schema: edicionRelevamiento }) cambios: EdicionRelevamiento,
    @Actual() u: UsuarioActual,
  ) {
    return this.relevamientos.editar(relevamientoId, cambios, u);
  }

  @Post(':id/ambientes')
  @Requiere('clientes-citas-relevamiento', 'EDITAR')
  @Devuelve(respuestas.ambiente, [200])
  @Errores('NO_ENCONTRADO', 'ID_EN_USO')
  @ApiOperation({
    summary:
      'Agrega un ambiente con medidas en metros; las fotos van por /archivos/subidas (CA-5.2). Con el mismo id y los mismos datos devuelve el existente (200)',
  })
  async agregarAmbiente(
    @Param('id', id) relevamientoId: string,
    @Body({ schema: altaAmbiente }) datos: AltaAmbiente,
    @Actual() u: UsuarioActual,
    @Res({ passthrough: true }) res: Response,
  ) {
    return responderAlta(
      res,
      await this.relevamientos.agregarAmbiente(relevamientoId, datos, u),
    );
  }
}
