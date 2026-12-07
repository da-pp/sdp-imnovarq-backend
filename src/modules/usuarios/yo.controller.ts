import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Patch,
  Post,
  Put,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Contexto, type ContextoPeticion } from '../../common/contexto.js';
import { AuthService } from '../auth/auth.service.js';
import { DosfaService } from '../auth/dosfa.service.js';
import { actor, Actual, type UsuarioActual } from '../auth/sesion-actual.js';
import { usuarioPublico } from './usuario-publico.js';
import {
  edicionPerfil,
  type ArchivoSubido,
  preferencias,
  YoService,
} from './yo.service.js';
import { Devuelve, Errores, Recibe } from '../../common/openapi/documentar.js';
import { activacionDosfa } from '../auth/respuestas.js';
import * as respuestas from './respuestas.js';

const activarDosfa = z.object({
  metodo: z.enum(['TOTP', 'EMAIL']),
  codigo: z.string().trim().min(1).max(10).optional(),
});
const vincular = z.object({ idToken: z.string().min(1) });
const MAX_FIRMA = 2 * 1024 * 1024;

/** RF-7: la propia cuenta. */
@ApiTags('yo')
@Controller('yo')
export class YoController {
  constructor(
    private readonly yo: YoService,
    private readonly dosfa: DosfaService,
    private readonly auth: AuthService,
  ) {}

  @Get()
  @Devuelve(respuestas.usuario)
  @ApiOperation({ summary: 'Datos propios, sin secretos' })
  obtener(@Actual() u: UsuarioActual) {
    return this.yo.obtener(u.id);
  }

  @Patch()
  @Devuelve(respuestas.usuario)
  @Recibe(edicionPerfil)
  @ApiOperation({
    summary: 'Edita los datos permitidos para el perfil (CA-7.1, CA-7.2)',
  })
  editar(@Body() cuerpo: unknown, @Actual() u: UsuarioActual) {
    return this.yo.editar(u.id, u.perfil, cuerpo, actor(u));
  }

  @Put('firma')
  @HttpCode(200)
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('archivo', { limits: { fileSize: MAX_FIRMA, files: 1 } }),
  )
  @Devuelve(respuestas.usuario)
  @Errores('SIN_PERMISO')
  @ApiBody({
    schema: {
      type: 'object',
      properties: { archivo: { type: 'string', format: 'binary' } },
      required: ['archivo'],
    },
  })
  @ApiOperation({
    summary: 'Firma digitalizada de la Arquitecta, PNG o JPG (CA-7.3)',
  })
  subirFirma(
    @UploadedFile() archivo: ArchivoSubido | undefined,
    @Actual() u: UsuarioActual,
  ) {
    return this.yo.subirFirma(u.id, u.perfil, archivo, actor(u));
  }

  @Get('notificaciones')
  @Devuelve(respuestas.preferencias)
  @ApiOperation({
    summary:
      'Preferencias de notificación, con las obligatorias marcadas (CA-7.4)',
  })
  notificaciones(@Actual() u: UsuarioActual) {
    return this.yo.notificaciones(u.id);
  }

  @Put('notificaciones')
  @Devuelve(respuestas.preferencias)
  @Errores('NOTIFICACION_OBLIGATORIA')
  @ApiOperation({
    summary: 'Guarda preferencias; las obligatorias no se desactivan (CA-7.4)',
  })
  guardarNotificaciones(
    @Body({ schema: preferencias }) lista: z.infer<typeof preferencias>,
    @Actual() u: UsuarioActual,
  ) {
    return this.yo.guardarNotificaciones(u.id, lista);
  }

  @Post('2fa')
  @HttpCode(200)
  @Devuelve(activacionDosfa)
  @Errores('CODIGO_INVALIDO')
  @ApiOperation({
    summary: 'Activa el 2FA; TOTP se confirma con un código de la app (CA-4.2)',
  })
  activarDosfa(
    @Body({ schema: activarDosfa }) datos: z.infer<typeof activarDosfa>,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.dosfa.activarDesdePerfil(
      u.id,
      datos.metodo,
      datos.codigo,
      contexto,
    );
  }

  @Delete('2fa')
  @HttpCode(204)
  @Errores('SIN_PERMISO')
  @ApiOperation({
    summary: 'Desactiva el 2FA (no para perfiles con 2FA obligatorio)',
  })
  async desactivarDosfa(
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ): Promise<void> {
    await this.dosfa.desactivar(u.id, contexto);
  }

  @Post('vincular-google')
  @HttpCode(200)
  @Devuelve(respuestas.usuario)
  @Errores('SIN_PERMISO', 'CREDENCIALES_INVALIDAS')
  @ApiOperation({ summary: 'Vincula una cuenta de Google (CA-3.6)' })
  async vincularGoogle(
    @Body({ schema: vincular }) datos: z.infer<typeof vincular>,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return usuarioPublico(
      await this.auth.vincularGoogle(u.id, datos.idToken, contexto),
    );
  }

  @Delete('vincular-google')
  @HttpCode(204)
  @Errores('METODO_INGRESO_UNICO')
  @ApiOperation({
    summary: 'Desvincula Google si queda otro método de ingreso (CA-3.6)',
  })
  async desvincularGoogle(
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ): Promise<void> {
    await this.auth.desvincularGoogle(u.id, contexto);
  }
}
