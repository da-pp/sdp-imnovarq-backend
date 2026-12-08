import {
  Body,
  Controller,
  Delete,
  HttpCode,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Contexto, type ContextoPeticion } from '../../../common/contexto.js';
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { PermisoContacto } from '../../../generated/prisma/enums.js';
import { actor, Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import * as respuestas from '../respuestas.js';
import { ContactosAdicionalesService } from './contactos-adicionales.service.js';

const id = new IdPipe();

/** CA-3.1: relaciones posibles. */
export const RELACIONES = [
  'PAREJA',
  'SOCIO',
  'ADMINISTRADOR_EDIFICIO',
  'OTRO',
] as const;

const alta = z.strictObject({
  nombre: z.string().trim().min(1).max(100),
  apellido: z.string().trim().min(1).max(100),
  email: z.email().max(254),
  relacion: z.enum(RELACIONES),
  permiso: z.enum(PermisoContacto),
});
const cambio = z.strictObject({ permiso: z.enum(PermisoContacto) });

@ApiTags('clientes')
@Controller()
export class ContactosAdicionalesController {
  constructor(private readonly contactos: ContactosAdicionalesService) {}

  @Post('clientes/:id/contactos-adicionales')
  @Requiere('clientes-citas-relevamiento', 'EDITAR')
  @Devuelve(respuestas.contactoAdicional)
  @Errores(
    'NO_ENCONTRADO',
    'CLIENTE_NO_ACTIVO',
    'CUENTA_EXISTENTE',
    'CONFLICTO',
  )
  @ApiOperation({
    summary:
      'Suma un contacto adicional a un cliente Activo y lo invita (CA-3.1 a CA-3.4)',
  })
  agregar(
    @Param('id', id) clienteId: string,
    @Body({ schema: alta }) datos: z.infer<typeof alta>,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.contactos.agregar(clienteId, datos, actor(u), contexto);
  }

  @Patch('contactos-adicionales/:id')
  @Requiere('clientes-citas-relevamiento', 'EDITAR')
  @Devuelve(respuestas.contactoAdicional)
  @Errores('NO_ENCONTRADO', 'CONFLICTO')
  @ApiOperation({ summary: 'Cambia el permiso del contacto (CA-3.3)' })
  cambiar(
    @Param('id', id) vinculoId: string,
    @Body({ schema: cambio }) datos: z.infer<typeof cambio>,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.contactos.cambiarPermiso(
      vinculoId,
      datos.permiso,
      actor(u),
      contexto,
    );
  }

  @Delete('contactos-adicionales/:id')
  @HttpCode(204)
  @Requiere('clientes-citas-relevamiento', 'EDITAR')
  @Errores('NO_ENCONTRADO')
  @ApiOperation({
    summary: 'Revoca el acceso y cierra las sesiones del contacto (CA-3.3)',
  })
  async revocar(
    @Param('id', id) vinculoId: string,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    await this.contactos.revocar(vinculoId, actor(u), contexto);
  }
}
