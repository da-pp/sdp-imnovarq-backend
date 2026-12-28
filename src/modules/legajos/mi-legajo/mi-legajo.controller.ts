import { Body, Controller, Get, Patch } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Contexto, type ContextoPeticion } from '../../../common/contexto.js';
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import { type EdicionMiLegajo, edicionMiLegajo } from '../esquemas.js';
import * as r from '../respuestas.js';
import { MiLegajoService } from './mi-legajo.service.js';

@ApiTags('legajos')
@Controller('mi-legajo')
export class MiLegajoController {
  constructor(private readonly miLegajo: MiLegajoService) {}

  @Get()
  @Requiere('legajos', 'LEER')
  @Devuelve(r.legajoCompleto)
  @Errores('NO_ENCONTRADO', 'SIN_PERMISO')
  @ApiOperation({
    summary:
      'Mi legajo completo (contratista y diseñador), con el cambio de CBU pendiente si lo hay',
  })
  obtener(@Actual() u: UsuarioActual) {
    return this.miLegajo.obtener(u);
  }

  @Patch()
  @Requiere('legajos', 'EDITAR')
  @Devuelve(r.legajoCompleto)
  @Errores('NO_ENCONTRADO', 'VALIDACION', 'SIN_PERMISO', 'LEGAJO_MODIFICADO')
  @ApiOperation({
    summary:
      'El contratista edita su nombre de fantasía (CA-4.1); el teléfono va por PATCH /yo y el CBU por un pedido de cambio',
  })
  editar(
    @Body({ schema: edicionMiLegajo }) cuerpo: EdicionMiLegajo,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.miLegajo.editar(u, cuerpo, contexto);
  }
}
