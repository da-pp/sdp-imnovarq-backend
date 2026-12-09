import { Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import { hitoAprobado, hitosDeCobro } from '../respuestas.js';
import { HitosService } from './hitos.service.js';

const id = new IdPipe();

@ApiTags('cronograma')
@Controller('obras/:id/cronograma')
export class HitosController {
  constructor(private readonly hitos: HitosService) {}

  @Post('hitos/:hitoId/aprobar')
  @HttpCode(200)
  @Requiere('cronograma-gantt', 'EDITAR')
  @Devuelve(hitoAprobado)
  @Errores('NO_ENCONTRADO', 'HITO_YA_APROBADO', 'TRANSICION_INVALIDA')
  @ApiOperation({
    summary:
      'Aprueba un hito (auditado); su cuota se habilita y se avisa al cliente (CA-9.2)',
  })
  aprobar(
    @Param('id', id) obraId: string,
    @Param('hitoId', id) hitoId: string,
    @Actual() u: UsuarioActual,
  ) {
    return this.hitos.aprobar(u, obraId, hitoId);
  }

  @Get('hitos-cobro')
  @Devuelve(hitosDeCobro)
  @Errores('NO_ENCONTRADO', 'SIN_PERMISO')
  @ApiOperation({
    summary:
      'Cuotas por hito del cronograma con fecha prevista, estado y monto (Administración y Arquitecta)',
  })
  deCobro(@Param('id', id) obraId: string, @Actual() u: UsuarioActual) {
    return this.hitos.deCobro(u, obraId);
  }
}
