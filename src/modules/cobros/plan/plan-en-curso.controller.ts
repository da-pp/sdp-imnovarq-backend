import { Body, Controller, Get, Param, Put } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import * as respuestas from '../respuestas.js';
import * as e from './esquemas.js';
import { PlanEnCursoService } from './plan-en-curso.service.js';

const id = new IdPipe();

@ApiTags('cobros')
@Controller('presupuestos')
export class PlanEnCursoController {
  constructor(private readonly plan: PlanEnCursoService) {}

  @Get(':id/plan-en-curso')
  @Requiere('plan-cuotas', 'LEER')
  @Devuelve(respuestas.planEnCurso)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({
    summary:
      'Las cuotas a cobrar del presupuesto aceptado, con cuáles se pueden editar (RF-7)',
  })
  ver(@Param('id', id) presupuestoId: string, @Actual() u: UsuarioActual) {
    return this.plan.ver(u, presupuestoId);
  }

  @Put(':id/plan-en-curso')
  @Requiere('plan-cuotas', 'EDITAR')
  @Devuelve(respuestas.planEnCurso)
  @Errores(
    'NO_ENCONTRADO',
    'PLAN_NO_SUMA_TOTAL',
    'CUOTA_PAGADA_NO_EDITABLE',
    'CUOTA_MODIFICADA',
  )
  @ApiOperation({
    summary:
      'Cambia montos, fechas o disparadores de las cuotas no pagadas; la suma sigue igual al total; guarda la versión y avisa (CA-7.1 a CA-7.3)',
  })
  guardar(
    @Param('id', id) presupuestoId: string,
    @Body({ schema: e.planEnCurso }) p: e.PlanEnCurso,
    @Actual() u: UsuarioActual,
  ) {
    return this.plan.guardar(u, presupuestoId, p);
  }

  @Get(':id/plan-en-curso/historial')
  @Requiere('plan-cuotas', 'LEER')
  @Devuelve(respuestas.historialPlan)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({
    summary: 'Cada versión del plan en curso, con sus cambios (CA-7.3)',
  })
  historial(
    @Param('id', id) presupuestoId: string,
    @Actual() u: UsuarioActual,
  ) {
    return this.plan.historial(u, presupuestoId);
  }
}
