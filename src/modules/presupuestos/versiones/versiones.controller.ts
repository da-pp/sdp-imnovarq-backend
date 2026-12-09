import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import * as respuestas from '../respuestas.js';
import { VersionesService } from './versiones.service.js';

const id = new IdPipe();
const COSTOS = 'presupuesto-costos';
const duplicado = z.strictObject({ clienteId: z.uuid().optional() });

@ApiTags('presupuestos')
@Controller('presupuestos')
export class VersionesController {
  constructor(private readonly versiones: VersionesService) {}

  @Post(':id/duplicar')
  @Requiere(COSTOS, 'EDITAR')
  @Devuelve(respuestas.presupuesto)
  @Errores('NO_ENCONTRADO', 'CLIENTE_INACTIVO')
  @ApiOperation({
    summary:
      'Copia a un borrador nuevo con otro número, opcionalmente para otro cliente (CA-11.1)',
  })
  duplicar(
    @Param('id', id) presupuestoId: string,
    @Body({ schema: duplicado }) d: z.output<typeof duplicado>,
    @Actual() u: UsuarioActual,
  ) {
    return this.versiones.duplicar(presupuestoId, d.clienteId, u);
  }

  @Post(':id/nueva-version')
  @Requiere(COSTOS, 'EDITAR')
  @Devuelve(respuestas.presupuesto)
  @Errores('NO_ENCONTRADO', 'TRANSICION_INVALIDA')
  @ApiOperation({
    summary:
      'Versión nueva en Borrador con el mismo número, desde Enviado, Visto o Cambios solicitados (CA-16.3)',
  })
  nuevaVersion(
    @Param('id', id) presupuestoId: string,
    @Actual() u: UsuarioActual,
  ) {
    return this.versiones.nuevaVersion(presupuestoId, u);
  }

  @Get(':id/versiones')
  @Requiere(COSTOS, 'LEER')
  @Devuelve(respuestas.resumenes)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({ summary: 'Historial de versiones del presupuesto (CA-16.4)' })
  historial(@Param('id', id) presupuestoId: string) {
    return this.versiones.versiones(presupuestoId);
  }

  @Get(':id/comparar/:otroId')
  @Requiere(COSTOS, 'LEER')
  @Devuelve(respuestas.comparacion)
  @Errores('NO_ENCONTRADO', 'NO_SON_VERSIONES')
  @ApiOperation({
    summary:
      'Diferencias entre dos versiones: ítems y partidas agregados, quitados y modificados, y el total (CA-11.2)',
  })
  comparar(
    @Param('id', id) presupuestoId: string,
    @Param('otroId', id) otroId: string,
  ) {
    return this.versiones.comparar(presupuestoId, otroId);
  }
}
