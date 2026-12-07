import { Body, Controller, HttpCode, Param, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { actor, Actual, type UsuarioActual } from '../auth/sesion-actual.js';
import { Requiere } from '../permisos/requiere.js';
import { SoporteService } from './soporte.service.js';

const solicitud = z.object({
  usuarioId: z.uuid(),
  motivo: z.string().trim().min(1).max(500),
});

@ApiTags('soporte')
@Controller('soporte/solicitudes')
export class SoporteController {
  constructor(private readonly soporte: SoporteService) {}

  @Post()
  @Requiere('cuentas-usuario', 'EDITAR')
  @ApiOperation({
    summary: 'Sis pide acceso de soporte con un motivo (CA-11.1)',
  })
  solicitar(
    @Body({ schema: solicitud }) datos: z.infer<typeof solicitud>,
    @Actual() u: UsuarioActual,
  ) {
    return this.soporte.solicitar(datos.usuarioId, datos.motivo, actor(u));
  }

  @Post(':id/aceptar')
  @HttpCode(200)
  @ApiOperation({
    summary: 'El usuario acepta: da 60 minutos de acceso de solo lectura',
  })
  aceptar(@Param('id') id: string, @Actual() u: UsuarioActual) {
    return this.soporte.responder(id, u.id, true);
  }

  @Post(':id/rechazar')
  @HttpCode(200)
  @ApiOperation({ summary: 'El usuario rechaza la solicitud' })
  rechazar(@Param('id') id: string, @Actual() u: UsuarioActual) {
    return this.soporte.responder(id, u.id, false);
  }

  @Post(':id/token')
  @HttpCode(200)
  @Requiere('cuentas-usuario', 'EDITAR')
  @ApiOperation({
    summary:
      'Token de solo lectura de una solicitud aceptada y vigente (CA-11.2)',
  })
  token(@Param('id') id: string, @Actual() u: UsuarioActual) {
    return this.soporte.token(id, actor(u));
  }
}
