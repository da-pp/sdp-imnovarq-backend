import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import * as respuestas from '../respuestas.js';
import { CancelacionObras } from './cancelacion.service.js';

const id = new IdPipe();

export const cancelacion = z.strictObject({
  version: z.number().int().min(0),
  motivo: z.string().trim().min(1).max(1000),
});
export const confirmacion = z.strictObject({ moneda: z.enum(['ARS', 'USD']) });

@ApiTags('obras')
@Controller('obras')
export class CancelacionController {
  constructor(private readonly cancelacion: CancelacionObras) {}

  @Post(':id/cancelar')
  @HttpCode(200)
  @Requiere('obra-ficha-tecnica', 'EDITAR')
  @Devuelve(respuestas.obra)
  @Errores('NO_ENCONTRADO', 'TRANSICION_INVALIDA', 'OBRA_MODIFICADA')
  @ApiOperation({
    summary:
      'Cancela la obra antes de finalizarla, con motivo (CA-7.1): cierra las tareas abiertas, avisa a todos y propone el saldo por moneda (CA-7.2)',
  })
  cancelar(
    @Param('id', id) obraId: string,
    @Body({ schema: cancelacion }) d: z.infer<typeof cancelacion>,
    @Actual() u: UsuarioActual,
  ) {
    return this.cancelacion.cancelar(u, obraId, d);
  }

  @Get(':id/liquidacion-cancelacion')
  @Requiere('plan-cuotas', 'LEER')
  @Devuelve(respuestas.liquidaciones)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({
    summary:
      'El saldo con el cliente por moneda de una obra cancelada (vacío si no se canceló)',
  })
  liquidacion(@Param('id', id) obraId: string, @Actual() u: UsuarioActual) {
    return this.cancelacion.liquidacion(u, obraId);
  }

  @Post(':id/liquidacion-cancelacion/confirmar')
  @HttpCode(200)
  @Requiere('comprobantes-recibos', 'APROBAR')
  @Devuelve(respuestas.liquidacion)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({
    summary:
      'Administración confirma el saldo propuesto de una moneda (CA-7.2); repetir no cambia nada',
  })
  confirmar(
    @Param('id', id) obraId: string,
    @Body({ schema: confirmacion }) d: z.infer<typeof confirmacion>,
    @Actual() u: UsuarioActual,
  ) {
    return this.cancelacion.confirmar(u, obraId, d.moneda);
  }
}
