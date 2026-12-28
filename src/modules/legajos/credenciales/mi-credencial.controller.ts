import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import { CredencialesService } from './credenciales.service.js';
import * as r from './esquemas.js';

@ApiTags('legajos')
@Controller('mi-credencial')
export class MiCredencialController {
  constructor(private readonly credenciales: CredencialesService) {}

  @Get()
  @Requiere('credencial-qr', 'LEER')
  @Devuelve(r.miCredencial)
  @Errores('NO_ENCONTRADO', 'SIN_PERMISO')
  @ApiOperation({
    summary:
      'Mi credencial y las de mis ayudantes, con el QR; se emiten al primer uso (CA-6.1, CA-6.2, H13)',
  })
  obtener(@Actual() u: UsuarioActual) {
    return this.credenciales.miCredencial(u);
  }
}
