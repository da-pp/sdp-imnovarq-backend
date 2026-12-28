import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Contexto, type ContextoPeticion } from '../../../common/contexto.js';
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import {
  type CambioProveedor,
  cambioProveedor,
  type Instalaciones,
  instalaciones,
  type Recepcion,
  recepcion,
  type Reprogramacion,
  reprogramacion,
} from '../esquemas.js';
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

  @Patch(':id/entrega')
  @Requiere('encargos-terceros', 'EDITAR')
  @Devuelve(r.encargoDelEstudio)
  @Errores(
    'NO_ENCONTRADO',
    'SIN_PERMISO',
    'VALIDACION',
    'ENCARGO_MODIFICADO',
    'TRANSICION_INVALIDA',
  )
  @ApiOperation({
    summary:
      'La Arquitecta o Administración programan o reprograman la entrega (fecha, franja opcional y motivo) con versión; el cronograma mueve la instalación y avisa (CA-3.2, CA-3.4, H6)',
  })
  reprogramar(
    @Param('id', id) encargoId: string,
    @Body({ schema: reprogramacion }) cuerpo: Reprogramacion,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.encargos.reprogramar(u, encargoId, cuerpo, contexto);
  }

  @Post(':id/recibir')
  @HttpCode(200)
  @Requiere('encargos-terceros', 'EDITAR')
  @Devuelve(r.encargoDelEstudio)
  @Errores(
    'NO_ENCONTRADO',
    'SIN_PERMISO',
    'VALIDACION',
    'ENCARGO_MODIFICADO',
    'TRANSICION_INVALIDA',
  )
  @ApiOperation({
    summary:
      'La Arquitecta o Administración reciben la entrega con la fecha de hoy o anterior: EN_FABRICACION → ENTREGADO; no habilita cuotas sola (H6, H8)',
  })
  recibir(
    @Param('id', id) encargoId: string,
    @Body({ schema: recepcion }) cuerpo: Recepcion,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.encargos.recibir(u, encargoId, cuerpo, contexto);
  }

  @Put(':id/instalaciones')
  @Requiere('encargos-terceros', 'EDITAR')
  @Devuelve(r.encargoEstudio)
  @Errores(
    'NO_ENCONTRADO',
    'SIN_PERMISO',
    'VALIDACION',
    'ENCARGO_MODIFICADO',
    'TRANSICION_INVALIDA',
    'INSTALACION_INVALIDA',
    'INSTALACION_EN_OTRO_ENCARGO',
  )
  @ApiOperation({
    summary:
      'La Arquitecta reemplaza las tareas de instalación vinculadas a mano (adicionales): de la obra, no canceladas y de ningún otro encargo (CA-3.2, H5)',
  })
  vincular(
    @Param('id', id) encargoId: string,
    @Body({ schema: instalaciones }) cuerpo: Instalaciones,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.encargos.vincular(u, encargoId, cuerpo, contexto);
  }
}
