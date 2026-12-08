import { Body, Controller, Param, Put } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Devuelve, Errores } from '../../common/openapi/documentar.js';
import { IdPipe } from '../../common/validacion/id.js';
import { Requiere } from '../permisos/requiere.js';
import {
  type ClausulasPresupuesto,
  ClausulasPresupuestoService,
  clausulasPresupuesto,
} from './clausulas.service.js';
import * as respuestas from './respuestas.js';

const id = new IdPipe();

@ApiTags('presupuestos')
@Controller('presupuestos')
export class ClausulasPresupuestoController {
  constructor(private readonly clausulas: ClausulasPresupuestoService) {}

  @Put(':id/clausulas')
  @Requiere('presupuesto-costos', 'EDITAR')
  @Devuelve(respuestas.presupuesto)
  @Errores('NO_ENCONTRADO', 'PRESUPUESTO_NO_EDITABLE', 'VARIABLE_DESCONOCIDA')
  @ApiOperation({
    summary:
      'Reemplaza las cláusulas del borrador: de la biblioteca (copiadas, editables) o propias; no toca la biblioteca (CA-4.3)',
  })
  reemplazar(
    @Param('id', id) presupuestoId: string,
    @Body({ schema: clausulasPresupuesto }) d: ClausulasPresupuesto,
  ) {
    return this.clausulas.reemplazar(presupuestoId, d);
  }
}
