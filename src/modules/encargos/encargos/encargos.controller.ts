import { Body, Controller, Get, Param, Patch } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Contexto, type ContextoPeticion } from '../../../common/contexto.js';
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import { type CambioProveedor, cambioProveedor } from '../esquemas.js';
import * as r from '../respuestas.js';
import { EncargosService } from './encargos.service.js';

const id = new IdPipe();

@ApiTags('encargos')
@Controller('encargos')
export class EncargosTercerosController {
  constructor(private readonly encargos: EncargosService) {}

  @Get(':id')
  @Requiere('encargos-terceros', 'LEER')
  @Devuelve(r.encargoSegunRol)
  @Errores('NO_ENCONTRADO', 'SIN_PERMISO')
  @ApiOperation({
    summary:
      'Detalle del encargo por rol: la Arquitecta con costo y margen, Administración sin ellos, el cliente sin proveedor ni pagos al proveedor, el Diseñador sin montos (plan §6.8)',
  })
  detalle(@Param('id', id) encargoId: string, @Actual() u: UsuarioActual) {
    return this.encargos.detalle(u, encargoId);
  }

  @Patch(':id/proveedor')
  @Requiere('encargos-terceros', 'EDITAR')
  @Devuelve(r.encargoEstudio)
  @Errores(
    'NO_ENCONTRADO',
    'SIN_PERMISO',
    'VALIDACION',
    'ENCARGO_MODIFICADO',
    'PROVEEDOR_INACTIVO',
  )
  @ApiOperation({
    summary:
      'La Arquitecta elige o cambia el proveedor (activo) del encargo con versión; no toca el presupuesto enviado (H2)',
  })
  cambiarProveedor(
    @Param('id', id) encargoId: string,
    @Body({ schema: cambioProveedor }) cuerpo: CambioProveedor,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.encargos.cambiarProveedor(u, encargoId, cuerpo, contexto);
  }
}
