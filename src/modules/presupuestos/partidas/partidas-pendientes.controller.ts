import { Body, Controller, HttpCode, Param, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Contexto, type ContextoPeticion } from '../../../common/contexto.js';
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import * as e from '../../publico/presupuestos/esquemas.js';
import * as respuestas from '../../publico/presupuestos/respuestas.js';
import { PartidasPendientesService } from './partidas-pendientes.service.js';

const id = new IdPipe();

@ApiTags('presupuestos')
@Controller('presupuestos')
export class PartidasPendientesController {
  constructor(private readonly partidas: PartidasPendientesService) {}

  @Post(':id/partidas/aceptar')
  @HttpCode(200)
  @Requiere('presupuesto-cliente', 'APROBAR')
  @Devuelve(respuestas.aceptado)
  @Errores(
    'NO_ENCONTRADO',
    'TERMINOS_REQUERIDOS',
    'SIN_PARTIDAS_ACEPTADAS',
    'PERMISO_INSUFICIENTE',
    'PARTIDA_VENCIDA',
    'TRANSICION_INVALIDA',
  )
  @ApiOperation({
    summary:
      'Desde el portal, acepta partidas pendientes y vigentes de un encargo aceptado en parte (CA-19.1)',
  })
  aceptar(
    @Param('id', id) presupuestoId: string,
    @Body({ schema: e.aceptacion }) d: e.Aceptacion,
    @Contexto() c: ContextoPeticion,
    @Actual() u: UsuarioActual,
  ) {
    return this.partidas.aceptar(presupuestoId, d, c, u);
  }
}
