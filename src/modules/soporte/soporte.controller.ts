import { Contexto, type ContextoPeticion } from '../../common/contexto.js';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { actor, Actual, type UsuarioActual } from '../auth/sesion-actual.js';
import { PermisosService } from '../permisos/permisos.service.js';
import { Requiere } from '../permisos/requiere.js';
import { SoporteService } from './soporte.service.js';
import { Devuelve, Errores } from '../../common/openapi/documentar.js';
import * as respuestas from './respuestas.js';

const listado = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.uuid().optional(),
});

const solicitud = z.object({
  usuarioId: z.uuid(),
  motivo: z.string().trim().min(1).max(500),
});

@ApiTags('soporte')
@Controller('soporte/solicitudes')
export class SoporteController {
  constructor(
    private readonly soporte: SoporteService,
    private readonly permisos: PermisosService,
  ) {}

  /** Quien gestiona cuentas (Sis) ve todas las solicitudes. */
  private async alcance(u: UsuarioActual) {
    const verTodas =
      !u.soporte &&
      (await this.permisos.permite(u.perfil, 'cuentas-usuario', 'EDITAR'));
    // En modo soporte `u` es el usuario observado: no se enmascara lo suyo.
    return {
      verTodas,
      usuarioId: u.id,
      lector: { id: u.id, perfil: u.perfil },
    };
  }

  @Get()
  @Devuelve(respuestas.paginaSolicitudes)
  @ApiOperation({
    summary: 'Solicitudes de soporte: Sis ve todas; el usuario, las suyas',
  })
  async listar(
    @Query({ schema: listado }) q: z.infer<typeof listado>,
    @Actual() u: UsuarioActual,
  ) {
    return this.soporte.listar({ ...(await this.alcance(u)), ...q });
  }

  @Get(':id')
  @Devuelve(respuestas.solicitudSoporte)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({
    summary: 'Una solicitud, con su motivo (Sis o el destinatario)',
  })
  async obtener(@Param('id') id: string, @Actual() u: UsuarioActual) {
    return this.soporte.obtener(id, await this.alcance(u));
  }

  @Post()
  @Requiere('cuentas-usuario', 'EDITAR')
  @Devuelve(respuestas.solicitudSoporte)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({
    summary: 'Sis pide acceso de soporte con un motivo (CA-11.1)',
  })
  solicitar(
    @Body({ schema: solicitud }) datos: z.infer<typeof solicitud>,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.soporte.solicitar(
      datos.usuarioId,
      datos.motivo,
      actor(u),
      contexto,
    );
  }

  @Post(':id/aceptar')
  @HttpCode(200)
  @Devuelve(respuestas.solicitudSoporte)
  @Errores('NO_ENCONTRADO', 'SIN_PERMISO', 'TRANSICION_INVALIDA')
  @ApiOperation({
    summary: 'El usuario acepta: da 60 minutos de acceso de solo lectura',
  })
  aceptar(
    @Param('id') id: string,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.soporte.responder(id, u.id, true, contexto);
  }

  @Post(':id/rechazar')
  @HttpCode(200)
  @Devuelve(respuestas.solicitudSoporte)
  @Errores('NO_ENCONTRADO', 'SIN_PERMISO', 'TRANSICION_INVALIDA')
  @ApiOperation({ summary: 'El usuario rechaza la solicitud' })
  rechazar(
    @Param('id') id: string,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.soporte.responder(id, u.id, false, contexto);
  }

  @Post(':id/token')
  @HttpCode(200)
  @Requiere('cuentas-usuario', 'EDITAR')
  @Devuelve(respuestas.tokenSoporte)
  @Errores('NO_ENCONTRADO', 'TRANSICION_INVALIDA')
  @ApiOperation({
    summary:
      'Token de solo lectura de una solicitud aceptada y vigente (CA-11.2)',
  })
  token(@Param('id') id: string, @Actual() u: UsuarioActual) {
    return this.soporte.token(id, actor(u));
  }
}
