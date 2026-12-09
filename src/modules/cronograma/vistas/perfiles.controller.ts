import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import {
  agendaContratista,
  lineaDeTiempo,
  semanaObras,
} from '../respuestas.js';
import { VistasPorPerfil } from './perfiles.service.js';

const id = new IdPipe();
const dia = z.iso.date();
const filtroSemana = z.strictObject({ desde: dia });
const rango = z.strictObject({ desde: dia, hasta: dia });

@ApiTags('cronograma')
@Controller()
export class VistasPorPerfilController {
  constructor(private readonly vistas: VistasPorPerfil) {}

  @Get('obras/:id/cronograma/linea-de-tiempo')
  @Requiere('cronograma-etapas-hitos', 'LEER')
  @Devuelve(lineaDeTiempo)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({
    summary:
      'Línea de tiempo por etapas con avance, hitos y fin estimado, sin tareas ni costos (CA-8.3); el diseñador, sin hitos',
  })
  lineaDeTiempo(@Param('id', id) obraId: string, @Actual() u: UsuarioActual) {
    return this.vistas.lineaDeTiempo(u, obraId);
  }

  @Get('cronograma/semana')
  @Requiere('cronograma-gantt', 'LEER')
  @Devuelve(semanaObras)
  @ApiOperation({
    summary: 'Turnos de todas las obras y entregas de la semana (CA-6.5)',
  })
  semana(
    @Query({ schema: filtroSemana }) q: z.infer<typeof filtroSemana>,
    @Actual() u: UsuarioActual,
  ) {
    return this.vistas.semana(u, q.desde);
  }

  @Get('mi-agenda')
  @Devuelve(agendaContratista)
  @Errores('SIN_PERMISO', 'VALIDACION')
  @ApiOperation({
    summary:
      'Agenda del contratista por día (CA-10.1): con la tarea aceptada, turno, dirección y horarios; si no, obra y fecha',
  })
  miAgenda(
    @Query({ schema: rango }) q: z.infer<typeof rango>,
    @Actual() u: UsuarioActual,
  ) {
    return this.vistas.miAgenda(u, q.desde, q.hasta);
  }
}
