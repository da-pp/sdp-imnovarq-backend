import { Controller, HttpCode, Param, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import * as respuestas from '../respuestas.js';
import { Disparadores } from './disparadores.service.js';

const id = new IdPipe();

@ApiTags('cobros')
@Controller('cuotas')
export class DisparadoresController {
  constructor(private readonly disparadores: Disparadores) {}

  @Post(':id/hito-cumplido')
  @HttpCode(200)
  @Requiere('comprobantes-recibos', 'APROBAR')
  @Devuelve(respuestas.cuota)
  @Errores('NO_ENCONTRADO', 'TRANSICION_INVALIDA', 'CUOTA_NO_HABILITADA')
  @ApiOperation({
    summary:
      'Marca cumplido el hito de evento de la cuota ("fin de fabricación"): queda habilitada y se avisa al cliente (CA-6.2, CA-6.3)',
  })
  hitoCumplido(@Param('id', id) cuotaId: string, @Actual() u: UsuarioActual) {
    return this.disparadores.hitoCumplido(u, cuotaId);
  }
}
