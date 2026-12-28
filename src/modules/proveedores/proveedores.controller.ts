import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { Contexto, type ContextoPeticion } from '../../common/contexto.js';
import { responderAlta } from '../../common/idempotencia.js';
import { Devuelve, Errores } from '../../common/openapi/documentar.js';
import { IdPipe } from '../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../auth/sesion-actual.js';
import { Requiere } from '../permisos/requiere.js';
import {
  type EdicionProveedor,
  edicionProveedor,
  type FiltroProveedores,
  filtroProveedores,
  type NuevoProveedor,
  nuevoProveedor,
} from './esquemas.js';
import { ProveedoresService } from './proveedores.service.js';
import * as r from './respuestas.js';

const id = new IdPipe();

@ApiTags('proveedores')
@Controller('proveedores')
export class ProveedoresEstudioController {
  constructor(private readonly proveedores: ProveedoresService) {}

  @Get()
  @Requiere('proveedores', 'LEER')
  @Devuelve(r.proveedores)
  @Errores('VALIDACION', 'SIN_PERMISO')
  @ApiOperation({
    summary:
      'Proveedores del estudio por estado o nombre, con su contacto externo y si ya se usaron; Arquitecta y Administración (CA-6.1)',
  })
  listar(
    @Query({ schema: filtroProveedores }) q: FiltroProveedores,
    @Actual() u: UsuarioActual,
  ) {
    return this.proveedores.listar(u, q);
  }

  @Post()
  @HttpCode(201)
  @Requiere('proveedores', 'EDITAR')
  @Devuelve(r.proveedor, [200, 201])
  @Errores('VALIDACION', 'SIN_PERMISO', 'ID_EN_USO', 'PROVEEDOR_DUPLICADO')
  @ApiOperation({
    summary:
      'Alta de un proveedor ACTIVO con CUIT válido y único y contacto externo opcional (CA-6.1, H14); idempotente',
  })
  async crear(
    @Body({ schema: nuevoProveedor }) cuerpo: NuevoProveedor,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
    @Res({ passthrough: true }) res: Response,
  ) {
    return responderAlta(
      res,
      await this.proveedores.crear(u, cuerpo, contexto),
    );
  }

  @Patch(':id')
  @Requiere('proveedores', 'EDITAR')
  @Devuelve(r.proveedor)
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'PROVEEDOR_MODIFICADO',
    'PROVEEDOR_DUPLICADO',
  )
  @ApiOperation({
    summary:
      'Edita, inactiva o activa el proveedor con versión; no toca presupuestos ni encargos existentes (CA-6.2)',
  })
  editar(
    @Param('id', id) proveedorId: string,
    @Body({ schema: edicionProveedor }) cuerpo: EdicionProveedor,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.proveedores.editar(u, proveedorId, cuerpo, contexto);
  }

  @Delete(':id')
  @HttpCode(204)
  @Requiere('proveedores', 'EDITAR')
  @Errores('NO_ENCONTRADO', 'SIN_PERMISO', 'PROVEEDOR_EN_USO')
  @ApiOperation({
    summary:
      'Borra un proveedor que nunca se usó; si ya se usó, 409 PROVEEDOR_EN_USO: hay que inactivarlo (CA-6.2)',
  })
  async borrar(
    @Param('id', id) proveedorId: string,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    await this.proveedores.borrar(u, proveedorId, contexto);
  }
}
