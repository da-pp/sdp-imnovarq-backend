import { Body, Controller, Get, Param, Patch } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import * as respuestas from '../respuestas.js';
import { EquipoService } from './equipo.service.js';
import * as e from './esquemas.js';

const id = new IdPipe();

@ApiTags('obras')
@Controller('obras')
export class EquipoController {
  constructor(private readonly equipos: EquipoService) {}

  @Patch(':id')
  @Requiere('obra-ficha-tecnica', 'EDITAR')
  @Devuelve(respuestas.obra)
  @Errores('NO_ENCONTRADO', 'TRANSICION_INVALIDA')
  @ApiOperation({
    summary:
      'Cambia el nombre o el diseñador (null = obra sin diseño); al asignarlo se le avisa (CA-1.1, CA-3.1, CA-3.3)',
  })
  editar(
    @Param('id', id) obraId: string,
    @Body({ schema: e.edicionObra }) datos: e.EdicionObra,
    @Actual() u: UsuarioActual,
  ) {
    return this.equipos.editar(u, obraId, datos);
  }

  @Get(':id/equipo')
  @Requiere('obra-ficha-tecnica', 'LEER')
  @Devuelve(respuestas.equipoObra)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({
    summary:
      'El diseñador (si hay) y los contratistas con tareas en la obra (CA-3.2)',
  })
  equipo(@Param('id', id) obraId: string, @Actual() u: UsuarioActual) {
    return this.equipos.equipo(u, obraId);
  }
}
