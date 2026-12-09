import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { z } from 'zod';
import { Contexto, type ContextoPeticion } from '../../common/contexto.js';
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import { idDelCliente, responderAlta } from '../../common/idempotencia.js';
import { Devuelve, Errores } from '../../common/openapi/documentar.js';
import { IdPipe } from '../../common/validacion/id.js';
import { MotivoCita } from '../../generated/prisma/enums.js';
import { actor, Actual, type UsuarioActual } from '../auth/sesion-actual.js';
import { AlcanceClientes } from '../clientes/alcance.js';
import { Requiere } from '../permisos/requiere.js';
import { CitasService } from './citas.service.js';
import * as respuestas from './respuestas.js';

const id = new IdPipe();
const lugar = z.string().trim().min(1).max(300);
const link = z.url({ protocol: /^https?$/ }).max(500);
const duracion = z.number().int().min(5).max(720);

const alta = z
  .strictObject({
    id: idDelCliente,
    clienteId: z.uuid(),
    inicio: z.iso.datetime({ offset: true }).transform((v) => new Date(v)),
    duracionMin: duracion,
    lugar: lugar.optional(),
    link: link.optional(),
    motivo: z.enum(MotivoCita),
    enviarConfirmacion: z.boolean().default(false),
  })
  .refine((d) => d.lugar || d.link, {
    message: 'hace falta un lugar o un link (virtual)',
    path: ['lugar'],
  });

const reprogramacion = z.strictObject({
  inicio: z.iso.datetime({ offset: true }).transform((v) => new Date(v)),
  duracionMin: duracion.optional(),
  lugar: lugar.optional(),
  link: link.optional(),
  enviarConfirmacion: z.boolean().default(false),
});

const cancelacion = z.strictObject({
  motivo: z.string().trim().min(1).max(500),
});

const DIA = 86_400_000;
const rango = z
  .object({
    desde: z.iso.datetime({ offset: true }).transform((v) => new Date(v)),
    hasta: z.iso.datetime({ offset: true }).transform((v) => new Date(v)),
  })
  .refine(
    (r) =>
      r.hasta > r.desde && r.hasta.getTime() - r.desde.getTime() <= 62 * DIA,
    'el rango va de desde a hasta y abarca hasta 62 días',
  );

@ApiTags('agenda')
@Controller()
export class AgendaController {
  constructor(
    private readonly citas: CitasService,
    private readonly alcance: AlcanceClientes,
  ) {}

  @Get('agenda')
  @Requiere('clientes-citas-relevamiento', 'LEER')
  @Devuelve(respuestas.agenda)
  @ApiOperation({
    summary: 'Citas del rango y ocupados de Google Calendar (CA-4.5, CA-4.7)',
  })
  async agenda(
    @Query({ schema: rango }) q: z.infer<typeof rango>,
    @Actual() u: UsuarioActual,
  ) {
    // La agenda es de la Arquitecta: Administración, el cliente y sus contactos no la ven.
    if ((await this.alcance.general(u)) !== 'COMPLETO')
      throw new ErrorNegocio('SIN_PERMISO');
    return this.citas.agenda(q.desde, q.hasta, u.id);
  }

  @Post('citas')
  @Requiere('clientes-citas-relevamiento', 'EDITAR')
  @Devuelve(respuestas.citaAgendada, [200])
  @Errores('NO_ENCONTRADO', 'CLIENTE_INACTIVO', 'ID_EN_USO')
  @ApiOperation({
    summary:
      'Agenda una cita; avisa superposiciones sin bloquear y envía la confirmación si se pide (CA-4.1 a CA-4.3). Con el mismo id y los mismos datos devuelve la cita existente (200) sin volver a enviar la confirmación',
  })
  async agendar(
    @Body({ schema: alta }) datos: z.infer<typeof alta>,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
    @Res({ passthrough: true }) res: Response,
  ) {
    return responderAlta(
      res,
      await this.citas.agendar(datos, actor(u), contexto),
    );
  }

  @Post('citas/:id/realizar')
  @HttpCode(200)
  @Requiere('clientes-citas-relevamiento', 'EDITAR')
  @Devuelve(respuestas.cita)
  @Errores('NO_ENCONTRADO', 'TRANSICION_INVALIDA')
  @ApiOperation({ summary: 'Agendada → Realizada (CA-4.4)' })
  realizar(
    @Param('id', id) citaId: string,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.citas.realizar(citaId, actor(u), contexto);
  }

  @Post('citas/:id/cancelar')
  @HttpCode(200)
  @Requiere('clientes-citas-relevamiento', 'EDITAR')
  @Devuelve(respuestas.cita)
  @Errores('NO_ENCONTRADO', 'TRANSICION_INVALIDA')
  @ApiOperation({ summary: 'Agendada → Cancelada, con motivo (CA-4.4)' })
  cancelar(
    @Param('id', id) citaId: string,
    @Body({ schema: cancelacion }) datos: z.infer<typeof cancelacion>,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.citas.cancelar(citaId, datos.motivo, actor(u), contexto);
  }

  @Post('citas/:id/reprogramar')
  @Requiere('clientes-citas-relevamiento', 'EDITAR')
  @Devuelve(respuestas.citaAgendada)
  @Errores('NO_ENCONTRADO', 'TRANSICION_INVALIDA', 'CLIENTE_INACTIVO')
  @ApiOperation({
    summary:
      'La cita queda Reprogramada y se crea otra Agendada enlazada, que se devuelve con las superposiciones (sin bloquear) y la confirmación si se pide, como el alta (CA-4.2 a CA-4.4)',
  })
  reprogramar(
    @Param('id', id) citaId: string,
    @Body({ schema: reprogramacion }) datos: z.infer<typeof reprogramacion>,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.citas.reprogramar(citaId, datos, actor(u), contexto);
  }
}
