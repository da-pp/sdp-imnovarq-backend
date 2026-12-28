import { Controller, Get, Param } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import * as r from '../respuestas.js';
import { EncargosService } from './encargos.service.js';

const id = new IdPipe();

@ApiTags('encargos')
@Controller('obras/:obraId/encargos')
export class EncargosObraController {
  constructor(private readonly encargos: EncargosService) {}

  @Get()
  @Requiere('encargos-terceros', 'LEER')
  @Devuelve(r.encargosDeObra)
  @Errores('NO_ENCONTRADO', 'SIN_PERMISO')
  @ApiOperation({
    summary:
      'Encargos a terceros de la obra con la vista de cada rol; el contratista entra por su tarea (403), la obra ajena es 404 (plan §6.5, §6.8)',
  })
  listar(@Param('obraId', id) obraId: string, @Actual() u: UsuarioActual) {
    return this.encargos.deObra(u, obraId);
  }
}
