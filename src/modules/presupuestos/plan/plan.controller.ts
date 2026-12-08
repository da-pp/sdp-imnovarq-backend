import { Body, Controller, HttpCode, Param, Post, Put } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import * as respuestas from '../respuestas.js';
import * as e from './esquemas.js';
import { PlanService } from './plan.service.js';

const id = new IdPipe();

@ApiTags('presupuestos')
@Controller('presupuestos')
export class PlanController {
  constructor(private readonly plan: PlanService) {}

  @Put(':id/cuotas')
  @Requiere('plan-cuotas', 'EDITAR')
  @Devuelve(respuestas.presupuesto)
  @Errores('NO_ENCONTRADO', 'PRESUPUESTO_NO_EDITABLE', 'SENA_REQUERIDA')
  @ApiOperation({
    summary:
      'Reemplaza el plan de cuotas: monto o porcentaje y disparador (CA-10.1); se guarda aunque no sume y lo informa en planValido (CA-10.3)',
  })
  reemplazar(
    @Param('id', id) presupuestoId: string,
    @Body({ schema: e.plan }) p: e.Plan,
  ) {
    return this.plan.reemplazar(presupuestoId, p);
  }

  @Post(':id/confirmar-plan')
  @HttpCode(200)
  @Requiere('plan-cuotas', 'EDITAR')
  @Devuelve(respuestas.presupuesto)
  @Errores(
    'NO_ENCONTRADO',
    'TRANSICION_INVALIDA',
    'SENA_REQUERIDA',
    'PLAN_NO_SUMA_TOTAL',
  )
  @ApiOperation({
    summary:
      'Confirma el plan tras una aceptación parcial: el reparto propuesto o uno ajustado que sume lo aceptado (CA-10.4)',
  })
  confirmar(
    @Param('id', id) presupuestoId: string,
    @Body({ schema: e.confirmacion }) c: e.Confirmacion,
    @Actual() u: UsuarioActual,
  ) {
    return this.plan.confirmar(presupuestoId, c, u);
  }
}
