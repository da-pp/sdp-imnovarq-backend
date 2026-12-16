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
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import {
  type FiltroObservaciones,
  filtroObservaciones,
  type NuevoMarcador,
  nuevoMarcador,
  type NuevoMensaje,
  nuevoMensaje,
  type TransicionObservacion,
  transicionObservacion,
} from '../esquemas.js';
import * as r from '../respuestas.js';
import { ObservacionesDiseno } from './observaciones.service.js';

const id = new IdPipe();

@ApiTags('diseno')
@Controller()
export class ObservacionesController {
  constructor(private readonly observaciones: ObservacionesDiseno) {}

  @Get('diseno/versiones/:vid/marcadores')
  @Requiere('diseno', 'LEER')
  @Devuelve(r.marcadores)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({
    summary:
      'Marcadores de la versión con su hilo; el cliente no ve los internos',
  })
  deVersion(@Param('vid', id) vid: string, @Actual() u: UsuarioActual) {
    return this.observaciones.deVersion(u, vid);
  }

  @Get('obras/:id/diseno/observaciones')
  @Requiere('diseno', 'LEER')
  @Devuelve(r.marcadores)
  @Errores('NO_ENCONTRADO', 'VALIDACION')
  @ApiOperation({
    summary: 'Observaciones de la obra, por ambiente y estado (RF-4)',
  })
  deObra(
    @Param('id', id) obraId: string,
    @Query({ schema: filtroObservaciones }) f: FiltroObservaciones,
    @Actual() u: UsuarioActual,
  ) {
    return this.observaciones.deObra(u, obraId, f);
  }

  @Post('diseno/versiones/:vid/marcadores')
  @HttpCode(201)
  @Requiere('diseno', 'APROBAR')
  @Devuelve(r.marcadorDiseno, [201])
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'AMBIENTE_CERRADO',
    'TRANSICION_INVALIDA',
    'CONFLICTO',
  )
  @ApiOperation({
    summary:
      'Marca un punto de la versión con un comentario y, si quiere, una foto de referencia (CA-3.1 a 3.3)',
  })
  marcar(
    @Param('vid', id) vid: string,
    @Body({ schema: nuevoMarcador }) cuerpo: NuevoMarcador,
    @Actual() u: UsuarioActual,
  ) {
    return this.observaciones.marcar(u, vid, cuerpo);
  }

  @Post('diseno/marcadores/:mid/mensajes')
  @HttpCode(201)
  // Comparten Dis (E), Arq y el cliente (A): el servicio pide la acción de cada uno.
  @Requiere('diseno', 'LEER')
  @Devuelve(r.mensajeMarcador, [201])
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'AMBIENTE_CERRADO',
    'TRANSICION_INVALIDA',
    'CONFLICTO',
  )
  @ApiOperation({ summary: 'Responde en el hilo de un marcador (CA-4.2)' })
  responder(
    @Param('mid', id) mid: string,
    @Body({ schema: nuevoMensaje }) cuerpo: NuevoMensaje,
    @Actual() u: UsuarioActual,
  ) {
    return this.observaciones.responder(u, mid, cuerpo);
  }

  @Post('diseno/marcadores/:mid/transiciones')
  @HttpCode(200)
  @Requiere('diseno', 'LEER')
  @Devuelve(r.marcadorDiseno)
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'DISENO_MODIFICADO',
    'AMBIENTE_CERRADO',
    'TRANSICION_INVALIDA',
  )
  @ApiOperation({
    summary:
      'El Diseñador revisa o corrige; el cliente (la Arquitecta en un interno) aprueba o devuelve con comentario (CA-4.1, CA-4.3)',
  })
  transicion(
    @Param('mid', id) mid: string,
    @Body({ schema: transicionObservacion }) cuerpo: TransicionObservacion,
    @Actual() u: UsuarioActual,
  ) {
    return this.observaciones.transicion(u, mid, cuerpo);
  }
}
