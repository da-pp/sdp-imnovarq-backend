import { Body, Controller, Get, Param, Patch, Post, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { responderAlta } from '../../../common/idempotencia.js';
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import * as e from './esquemas.js';
import { PlantillasService } from './plantillas.service.js';
import * as respuestas from './respuestas.js';

const id = new IdPipe();
const RECURSO = 'catalogo-trabajos-plantillas';

@ApiTags('catalogo')
@Controller()
export class PlantillasController {
  constructor(private readonly plantillas: PlantillasService) {}

  @Get('clausulas')
  @Requiere(RECURSO, 'LEER')
  @Devuelve(respuestas.clausulas)
  @ApiOperation({ summary: 'Biblioteca de cláusulas, en orden (CA-4.1)' })
  clausulas() {
    return this.plantillas.clausulas();
  }

  @Post('clausulas')
  @Requiere(RECURSO, 'EDITAR')
  @Devuelve(respuestas.clausula, [200])
  @Errores('VARIABLE_DESCONOCIDA', 'ID_EN_USO')
  @ApiOperation({
    summary:
      'Crea una cláusula; el texto admite {N}, {plan}, {dias_entrega} y {meses_garantia} (CA-4.1)',
  })
  async crearClausula(
    @Body({ schema: e.altaClausula }) d: e.AltaClausula,
    @Actual() u: UsuarioActual,
    @Res({ passthrough: true }) res: Response,
  ) {
    return responderAlta(res, await this.plantillas.crearClausula(d, u));
  }

  @Patch('clausulas/:id')
  @Requiere(RECURSO, 'EDITAR')
  @Devuelve(respuestas.clausula)
  @Errores('NO_ENCONTRADO', 'VARIABLE_DESCONOCIDA')
  @ApiOperation({
    summary:
      'Edita una cláusula de la biblioteca; los presupuestos que ya la usan no cambian',
  })
  editarClausula(
    @Param('id', id) clausulaId: string,
    @Body({ schema: e.edicionClausula }) c: e.EdicionClausula,
    @Actual() u: UsuarioActual,
  ) {
    return this.plantillas.editarClausula(clausulaId, c, u);
  }

  @Get('plantillas')
  @Requiere(RECURSO, 'LEER')
  @Devuelve(respuestas.plantillas)
  @ApiOperation({ summary: 'Plantillas de presupuesto (RF-3)' })
  listar() {
    return this.plantillas.plantillas();
  }

  @Get('plantillas/:id')
  @Requiere(RECURSO, 'LEER')
  @Devuelve(respuestas.plantilla)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({ summary: 'Una plantilla' })
  ver(@Param('id', id) plantillaId: string) {
    return this.plantillas.plantilla(plantillaId);
  }

  @Post('plantillas')
  @Requiere(RECURSO, 'EDITAR')
  @Devuelve(respuestas.plantilla, [200])
  @Errores('NO_ENCONTRADO', 'ID_EN_USO')
  @ApiOperation({
    summary:
      'Crea una plantilla por tipo: ambientes con ítems del catálogo y cantidades, cláusulas y plan tipo (CA-3.1)',
  })
  async crear(
    @Body({ schema: e.altaPlantilla }) d: e.AltaPlantilla,
    @Actual() u: UsuarioActual,
    @Res({ passthrough: true }) res: Response,
  ) {
    return responderAlta(res, await this.plantillas.crearPlantilla(d, u));
  }

  @Patch('plantillas/:id')
  @Requiere(RECURSO, 'EDITAR')
  @Devuelve(respuestas.plantilla)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({ summary: 'Edita una plantilla' })
  editar(
    @Param('id', id) plantillaId: string,
    @Body({ schema: e.edicionPlantilla }) c: e.EdicionPlantilla,
    @Actual() u: UsuarioActual,
  ) {
    return this.plantillas.editarPlantilla(plantillaId, c, u);
  }

  @Post('presupuestos/:id/guardar-como-plantilla')
  @Requiere(RECURSO, 'EDITAR')
  @Devuelve(respuestas.plantilla)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({
    summary:
      'Guarda la estructura del presupuesto (ítems del catálogo), sus cláusulas y su plan como plantilla (CA-3.1)',
  })
  guardarComoPlantilla(
    @Param('id', id) presupuestoId: string,
    @Body({ schema: e.comoPlantilla }) d: e.ComoPlantilla,
    @Actual() u: UsuarioActual,
  ) {
    return this.plantillas.desdePresupuesto(presupuestoId, d.nombre, u);
  }
}
