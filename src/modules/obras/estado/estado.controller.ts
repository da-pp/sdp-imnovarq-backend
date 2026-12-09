import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import * as respuestas from '../respuestas.js';
import * as e from './esquemas.js';
import { EstadoObras } from './estado.service.js';

const id = new IdPipe();

@ApiTags('obras')
@Controller('obras')
export class EstadoController {
  constructor(private readonly estado: EstadoObras) {}

  @Get(':id/cambios-estado')
  @Requiere('obra-ficha-tecnica', 'LEER')
  @Devuelve(respuestas.cambiosEstado)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({
    summary:
      'Historial de estados, del más nuevo al más viejo; el cliente ve el motivo solo si es visible (CA-6.1)',
  })
  historial(@Param('id', id) obraId: string, @Actual() u: UsuarioActual) {
    return this.estado.historial(u, obraId);
  }

  @Post(':id/suspender')
  @HttpCode(200)
  @Requiere('obra-ficha-tecnica', 'EDITAR')
  @Devuelve(respuestas.obra)
  @Errores('NO_ENCONTRADO', 'TRANSICION_INVALIDA', 'OBRA_MODIFICADA')
  @ApiOperation({
    summary:
      'Suspende una obra en curso con motivo, visible u oculto para el cliente; avisa a todos (CA-6.1)',
  })
  suspender(
    @Param('id', id) obraId: string,
    @Body({ schema: e.suspension }) d: e.Suspension,
    @Actual() u: UsuarioActual,
  ) {
    return this.estado.suspender(u, obraId, d);
  }

  @Post(':id/reanudar')
  @HttpCode(200)
  @Requiere('obra-ficha-tecnica', 'EDITAR')
  @Devuelve(respuestas.obra)
  @Errores('NO_ENCONTRADO', 'TRANSICION_INVALIDA', 'OBRA_MODIFICADA')
  @ApiOperation({
    summary:
      'Reanuda una obra suspendida con motivo; la 006 recalcula el cronograma (CA-6.3)',
  })
  reanudar(
    @Param('id', id) obraId: string,
    @Body({ schema: e.reanudacion }) d: e.Reanudacion,
    @Actual() u: UsuarioActual,
  ) {
    return this.estado.reanudar(u, obraId, d);
  }
}
