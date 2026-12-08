import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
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
  @Devuelve(respuestas.relevamiento)
  @Errores('NO_ENCONTRADO', 'CONFLICTO', 'CLIENTE_INACTIVO')
  @ApiOperation({
    summary:
      'Crea el relevamiento del cliente, opcionalmente desde una cita suya (CA-5.1, CA-5.4)',
  })
  crear(
    @Body({ schema: altaRelevamiento }) datos: AltaRelevamiento,
    @Actual() u: UsuarioActual,
  ) {
    return this.relevamientos.crear(datos, u);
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
  @Devuelve(respuestas.ambiente)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({
    summary:
      'Agrega un ambiente con medidas en metros; las fotos van por /archivos/subidas (CA-5.2)',
  })
  agregarAmbiente(
    @Param('id', id) relevamientoId: string,
    @Body({ schema: altaAmbiente }) datos: AltaAmbiente,
    @Actual() u: UsuarioActual,
  ) {
    return this.relevamientos.agregarAmbiente(relevamientoId, datos, u);
  }
}
