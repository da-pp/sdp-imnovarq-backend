import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Contexto, type ContextoPeticion } from '../../../common/contexto.js';
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import { CredencialesService } from './credenciales.service.js';
import {
  type EmisionCredencial,
  emisionCredencial,
  type RevocacionCredencial,
  revocacionCredencial,
} from './esquemas.js';
import * as r from './esquemas.js';

const id = new IdPipe();

@ApiTags('legajos')
@Controller()
export class CredencialesController {
  constructor(private readonly credenciales: CredencialesService) {}

  @Get('legajos/:id/credenciales')
  @Requiere('credencial-qr', 'LEER')
  @Devuelve(r.credenciales)
  @Errores('NO_ENCONTRADO', 'SIN_PERMISO')
  @ApiOperation({
    summary:
      'Credenciales del contratista y sus ayudantes; la Arquitecta las ve sin DNI ni URL (plan §6.2)',
  })
  listar(@Param('id', id) legajoId: string, @Actual() u: UsuarioActual) {
    return this.credenciales.deLegajo(u, legajoId);
  }

  @Post('legajos/:id/credenciales')
  @HttpCode(201)
  @Requiere('credencial-qr', 'EDITAR')
  @Devuelve(r.credencial, [201])
  @Errores('NO_ENCONTRADO', 'VALIDACION', 'SIN_PERMISO', 'TRANSICION_INVALIDA')
  @ApiOperation({
    summary:
      'Emite una credencial nueva del contratista o de un ayudante; la activa queda revocada como "Reemitida" (H14)',
  })
  emitir(
    @Param('id', id) legajoId: string,
    @Body({ schema: emisionCredencial }) cuerpo: EmisionCredencial,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.credenciales.emitir(u, legajoId, cuerpo, contexto);
  }

  @Post('credenciales/:id/revocar')
  @HttpCode(200)
  @Requiere('credencial-qr', 'EDITAR')
  @Devuelve(r.credencial)
  @Errores('NO_ENCONTRADO', 'VALIDACION', 'SIN_PERMISO', 'TRANSICION_INVALIDA')
  @ApiOperation({ summary: 'Revoca la credencial con un motivo (CA-7.2)' })
  revocar(
    @Param('id', id) credencialId: string,
    @Body({ schema: revocacionCredencial }) cuerpo: RevocacionCredencial,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.credenciales.revocar(u, credencialId, cuerpo, contexto);
  }
}
