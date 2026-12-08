import { Body, Controller, HttpCode, Param, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import * as respuestas from '../respuestas.js';
import { VigenciaService } from './vigencia.service.js';

const id = new IdPipe();
const COSTOS = 'presupuesto-costos';
/** CA-18.1: el motivo es obligatorio. */
const anulacion = z.strictObject({
  motivo: z.string().trim().min(1).max(1000),
});

@ApiTags('presupuestos')
@Controller('presupuestos')
export class VigenciaController {
  constructor(private readonly vigencia: VigenciaService) {}

  @Post(':id/anular')
  @HttpCode(200)
  @Requiere(COSTOS, 'EDITAR')
  @Devuelve(respuestas.presupuesto)
  @Errores('NO_ENCONTRADO', 'TRANSICION_INVALIDA')
  @ApiOperation({
    summary:
      'Anula con motivo un presupuesto Borrador, Enviado o Visto; el link deja de permitir aceptar (CA-18.1)',
  })
  anular(
    @Param('id', id) presupuestoId: string,
    @Body({ schema: anulacion }) d: z.output<typeof anulacion>,
    @Actual() u: UsuarioActual,
  ) {
    return this.vigencia.anular(presupuestoId, d.motivo, u);
  }

  @Post(':id/regenerar')
  @Requiere(COSTOS, 'EDITAR')
  @Devuelve(respuestas.presupuesto)
  @Errores('NO_ENCONTRADO', 'TRANSICION_INVALIDA')
  @ApiOperation({
    summary:
      'Versión nueva en Borrador a precios actuales del catálogo, de un vencido o de las partidas pendientes vencidas (CA-17.2, CA-19.2)',
  })
  regenerar(
    @Param('id', id) presupuestoId: string,
    @Actual() u: UsuarioActual,
  ) {
    return this.vigencia.regenerar(presupuestoId, u);
  }
}
