import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import * as r from '../respuestas.js';
import { PagosTareas } from './pagos.service.js';

const filtro = z.uuid().optional();

@ApiTags('tareas')
@Controller('tareas/a-pagar')
export class PagosController {
  constructor(private readonly pagos: PagosTareas) {}

  @Get()
  @Requiere('pagos-contratistas', 'LEER')
  @Devuelve(r.aPagar)
  @ApiQuery({ name: 'contratistaId', required: false })
  @Errores('SIN_PERMISO')
  @ApiOperation({
    summary:
      'Tareas aprobadas a pagar, con monto, obra, contratista y fecha de aprobación (CA-6.2)',
  })
  aPagar(
    @Query('contratistaId', { schema: filtro })
    contratistaId: z.infer<typeof filtro>,
    @Actual() u: UsuarioActual,
  ) {
    return this.pagos.aPagar(u, contratistaId);
  }
}
