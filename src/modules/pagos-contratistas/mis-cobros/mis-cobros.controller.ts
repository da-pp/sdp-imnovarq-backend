import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import * as r from '../respuestas.js';
import { MisCobrosService } from './mis-cobros.service.js';

@ApiTags('pagos-contratistas')
@Controller('mis-cobros')
export class MisCobrosController {
  constructor(private readonly cobros: MisCobrosService) {}

  @Get()
  @Requiere('pagos-contratistas', 'LEER')
  @Devuelve(r.misCobros)
  @Errores('SIN_PERMISO')
  @ApiOperation({
    summary:
      'Mis cobros: por tarea, aprobado, anticipos, pagado y saldo; mis anticipos y pagos (CA-10.1)',
  })
  ver(@Actual() u: UsuarioActual) {
    return this.cobros.ver(u);
  }
}
