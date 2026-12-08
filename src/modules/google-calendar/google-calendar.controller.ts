import { Body, Controller, Delete, Get, HttpCode, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Contexto, type ContextoPeticion } from '../../common/contexto.js';
import { Devuelve } from '../../common/openapi/documentar.js';
import { esquema } from '../../common/openapi/documentar.js';
import { EstadoConexionGoogle } from '../../generated/prisma/enums.js';
import { actor, Actual, type UsuarioActual } from '../auth/sesion-actual.js';
import { Requiere } from '../permisos/requiere.js';
import { GoogleCalendarService } from './google-calendar.service.js';

const conexion = esquema(
  'ConexionGoogleCalendar',
  z.strictObject({
    conectada: z.boolean(),
    estado: z
      .enum(EstadoConexionGoogle)
      .nullable()
      .describe('CON_ERROR: falló o se revocó; hay que reconectar (CA-4.8)'),
  }),
);
const conectar = z.strictObject({ codigo: z.string().min(1).max(2000) });

/** La conexión es de la persona, desde Mi perfil (CA-4.6, CA-4.9). */
@ApiTags('agenda')
@Controller('integraciones/google-calendar')
export class GoogleCalendarController {
  constructor(private readonly google: GoogleCalendarService) {}

  @Get()
  @Requiere('clientes-citas-relevamiento', 'EDITAR')
  @Devuelve(conexion)
  @ApiOperation({ summary: 'Estado de mi conexión con Google Calendar' })
  estado(@Actual() u: UsuarioActual) {
    return this.google.estado(u.id);
  }

  @Post('conectar')
  @HttpCode(200)
  @Requiere('clientes-citas-relevamiento', 'EDITAR')
  @Devuelve(conexion)
  @ApiOperation({
    summary:
      'Conecta mi Google Calendar con el código de autorización (CA-4.6)',
  })
  conectar(
    @Body({ schema: conectar }) datos: z.infer<typeof conectar>,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.google.conectar(u.id, datos.codigo, contexto);
  }

  @Delete()
  @HttpCode(204)
  @Requiere('clientes-citas-relevamiento', 'EDITAR')
  @ApiOperation({ summary: 'Desconecta mi Google Calendar' })
  async desconectar(
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    await this.google.desconectar(u.id, actor(u), contexto);
  }
}
